import { env } from 'cloudflare:workers';
import { json, recipeApiInput } from '@/lib/kitchen/search-api';
import { answerParagraphs, buildMessages, parseAdviceRequest } from '@/lib/advice/prompt';
import { quotaMessage } from '@/lib/advice/limits';

export const dynamic = 'force-dynamic';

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

/** AI cooking advice for questions the built-in rules cannot answer. Rate-limited globally per IP and per day. */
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

  try {
    const res = await fetch(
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
          stream: false,
        }),
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!res.ok) {
      console.error('deepseek error', res.status, (await res.text()).slice(0, 300));
      return json({ message: 'AI 暂时没有回应，请稍后再试。', code: 'upstream' }, 502);
    }
    const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = data.choices?.[0]?.message?.content;
    const paragraphs = typeof content === 'string' ? answerParagraphs(content.slice(0, 4000)) : [];
    if (!paragraphs.length)
      return json({ message: 'AI 暂时没有回应，请稍后再试。', code: 'upstream' }, 502);
    return json({ paragraphs, remainingToday: quota.remainingToday });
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
}
