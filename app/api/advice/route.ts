import { env } from 'cloudflare:workers';
import { json, recipeApiInput } from '@/lib/kitchen/search-api';
import { buildMessages, parseAdviceRequest } from '@/lib/advice/prompt';
import { createSseParser, encodeEvent, type AdviceStreamEvent } from '@/lib/advice/stream';
import { quotaMessage } from '@/lib/advice/limits';

export const dynamic = 'force-dynamic';
const MAX_ANSWER_CHARS = 4000;

async function ipKey(request: Request) {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode('zhangshao-advice:' + ip),
  );
  return [...new Uint8Array(digest).slice(0, 12)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * AI cooking advice, streamed as newline-delimited JSON events. Used when the built-in rules
 * cannot answer, or when the user asks the AI after a rule answer. Rate-limited globally.
 */
export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin)
    return json({ message: '请从掌勺页面发起提问。' }, 403);
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return json({ message: '请发送 JSON。' }, 415);
  if (Number(request.headers.get('content-length') || 0) > 16384)
    return json({ message: '提问内容过长。' }, 413);
  if (!env.DEEPSEEK_API_KEY || !env.ADVICE_QUOTA)
    return json({ message: 'AI 答疑尚未开启。', code: 'not-configured' }, 503);

  let body: unknown;
  try {
    body = await recipeApiInput(request, 16384);
  } catch {
    return json({ message: '提问格式有误。' }, 400);
  }
  const advice = parseAdviceRequest(body);
  if (!advice) return json({ message: '提问格式有误。' }, 400);

  const quota = await env.ADVICE_QUOTA.get(env.ADVICE_QUOTA.idFromName('global')).take(
    await ipKey(request),
  );
  if (!quota.ok)
    return json({ message: quotaMessage(quota.reason), code: 'rate-limited' }, 429, {
      'Retry-After': String(quota.retryAfter),
    });

  let upstream: Response;
  try {
    upstream = await fetch(
      `${env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
        },
        body: JSON.stringify({
          model: env.DEEPSEEK_MODEL || 'deepseek-chat',
          messages: buildMessages(advice),
          max_tokens: 600,
          temperature: 0.3,
          stream: true,
        }),
        signal: AbortSignal.timeout(45_000),
      },
    );
  } catch (e) {
    console.error('deepseek request failed', (e as Error).name);
    return json(
      {
        message:
          (e as Error).name === 'TimeoutError'
            ? 'AI 回答超时，请稍后再试。'
            : 'AI 暂时没有回应，请稍后再试。',
        code: 'upstream',
      },
      502,
    );
  }
  if (!upstream.ok || !upstream.body) {
    console.error('deepseek error', upstream.status, (await upstream.text()).slice(0, 300));
    return json({ message: 'AI 暂时没有回应，请稍后再试。', code: 'upstream' }, 502);
  }

  // Re-emit the model's server-sent events as newline-delimited JSON the page can render as they arrive.
  const upstreamBody = upstream.body;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder(),
        decoder = new TextDecoder(),
        parser = createSseParser(),
        reader = upstreamBody.getReader(),
        send = (e: AdviceStreamEvent) => controller.enqueue(encoder.encode(encodeEvent(e)));
      let sent = 0,
        done = false;
      try {
        while (!done) {
          const { value, done: ended } = await reader.read();
          if (ended) break;
          const parsed = parser.push(decoder.decode(value, { stream: true }));
          for (const text of parsed.deltas) {
            const room = MAX_ANSWER_CHARS - sent;
            if (room <= 0) break;
            send({ type: 'delta', text: text.slice(0, room) });
            sent += Math.min(text.length, room);
          }
          done = parsed.done || sent >= MAX_ANSWER_CHARS;
        }
        if (done || sent > 0) send({ type: 'done', remainingToday: quota.remainingToday });
        else send({ type: 'error', message: 'AI 暂时没有回应，请稍后再试。' });
      } catch (e) {
        console.error('deepseek stream failed', (e as Error).name);
        send({
          type: 'error',
          message: (e as Error).name === 'TimeoutError' ? 'AI 回答超时。' : 'AI 回答中断了。',
        });
      } finally {
        reader.cancel().catch(() => {});
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
