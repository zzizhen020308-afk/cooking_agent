import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PANTRY } from '../lib/kitchen/catalog.ts';
import { createPlan, type TaskProgress } from '../lib/kitchen/engine.ts';
import { emptyQuota, quotaDay, takeQuota } from '../lib/advice/limits.ts';
import {
  answerParagraphs,
  buildMealContext,
  buildMessages,
  parseAdviceRequest,
} from '../lib/advice/prompt.ts';

const limits = { perIpPerMinute: 2, perIpPerDay: 3, globalPerDay: 4 };
const noon = Date.UTC(2026, 10, 25, 4, 0, 0); // 12:00 in China

test('per-minute, per-IP daily and global daily limits are enforced in that order of recovery', () => {
  const s = emptyQuota(noon);
  assert.equal(takeQuota(s, 'a', noon, limits).ok, true);
  assert.equal(takeQuota(s, 'a', noon + 1000, limits).ok, true);
  const burst = takeQuota(s, 'a', noon + 2000, limits);
  assert.deepEqual(burst, { ok: false, reason: 'minute', retryAfter: 58 });
  assert.equal(takeQuota(s, 'a', noon + 61_000, limits).ok, true);
  const day = takeQuota(s, 'a', noon + 200_000, limits);
  assert.equal(day.ok, false);
  assert.equal(!day.ok && day.reason, 'ip-day');
  assert.equal(!day.ok && day.retryAfter, 12 * 3600 - 200);
  assert.equal(takeQuota(s, 'b', noon + 200_000, limits).ok, true);
  const global = takeQuota(s, 'c', noon + 200_000, limits);
  assert.equal(!global.ok && global.reason, 'global-day');
  assert.equal(s.total, 4, 'denied requests are not counted');
});

test('daily counts reset at midnight China time', () => {
  const s = emptyQuota(noon);
  for (let i = 0; i < 3; i++) takeQuota(s, 'a', noon + i * 61_000, limits);
  assert.equal(takeQuota(s, 'a', noon + 400_000, limits).ok, false);
  const nextDay = noon + 12 * 3600_000;
  assert.notEqual(quotaDay(nextDay), quotaDay(noon));
  assert.equal(takeQuota(s, 'a', nextDay, limits).ok, true);
  assert.equal(s.total, 1);
});

const plan = createPlan(
  { request: '红烧肉、番茄炒蛋', servings: 3, budget: 10000, pantry: DEFAULT_PANTRY },
  1800000000000,
);

test('meal context carries scaled amounts and live timer state, and survives validation', () => {
  const simmer = plan.tasks.find((t) => t.passive)!;
  const progress: TaskProgress = {
    prep: { status: 'done', startedAt: 1800000000000, finishedAt: 1800000600000 },
    [simmer.id]: { status: 'running', startedAt: 1800000600000 },
  };
  const meal = buildMealContext(plan, progress, 1800000600000 + 5 * 60_000);
  assert.equal(meal.servings, 3);
  assert.ok(
    meal.dishes[0].ingredients.some((x) => x.startsWith('五花肉 600')),
    meal.dishes[0].ingredients.join(),
  );
  assert.ok(meal.progress.running[0].includes(`还剩约 ${simmer.minutes - 5} 分钟`));
  const parsed = parseAdviceRequest(
    JSON.parse(
      JSON.stringify({
        question: '可乐鸡翅能用零度可乐吗？',
        meal,
        history: [{ question: 'a', answer: 'b' }],
      }),
    ),
  );
  assert.ok(parsed);
  const messages = buildMessages(parsed);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /五花肉 600g/);
  assert.deepEqual(
    messages.slice(1).map((m) => m.role),
    ['user', 'assistant', 'user'],
  );
  assert.ok(
    JSON.stringify({ question: 'x', meal }).length < 8000,
    'request stays well under the 16 KB server limit',
  );
});

test('malformed or oversized advice requests are rejected', () => {
  const meal = buildMealContext(plan, {}, 0);
  assert.equal(parseAdviceRequest({ question: '', meal }), null);
  assert.equal(parseAdviceRequest({ question: 'x'.repeat(241), meal }), null);
  assert.equal(parseAdviceRequest({ question: 'ok', meal: { ...meal, burners: 3 } }), null);
  assert.equal(parseAdviceRequest({ question: 'ok', meal: { ...meal, dishes: [] } }), null);
  assert.equal(
    parseAdviceRequest({
      question: 'ok',
      meal,
      history: Array(4).fill({ question: 'a', answer: 'b' }),
    }),
    null,
  );
  assert.equal(
    parseAdviceRequest({
      question: 'ok',
      meal: { ...meal, dishes: [{ ...meal.dishes[0], steps: ['x'.repeat(201)] }] },
    }),
    null,
  );
  assert.ok(parseAdviceRequest({ question: 'ok', meal }));
});

test('markdown in model output is stripped into plain paragraphs', () => {
  assert.deepEqual(answerParagraphs('## 可以\n\n**零度可乐**含代糖，\n- 收汁时多煮 3 分钟'), [
    '可以',
    '零度可乐含代糖，',
    '- 收汁时多煮 3 分钟',
  ]);
});

test('the DeepSeek SSE parser handles split chunks, keep-alives and the end marker', async () => {
  const { createSseParser } = await import('../lib/advice/stream.ts');
  const p = createSseParser();
  const a = p.push('data: {"choices":[{"delta":{"content":"冰糖"}}]}\n\nda');
  assert.deepEqual(a, { deltas: ['冰糖'], done: false });
  const b = p.push('ta: {"choices":[{"delta":{"content":"可以"}}]}\n: keep-alive\n\n');
  assert.deepEqual(b, { deltas: ['可以'], done: false });
  const c = p.push('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  assert.deepEqual(c, { deltas: [], done: true });
});

test('the browser event reader rebuilds events split across chunks', async () => {
  const { createEventReader, encodeEvent } = await import('../lib/advice/stream.ts');
  const read = createEventReader();
  const wire =
    encodeEvent({ type: 'delta', text: '先' }) +
    encodeEvent({ type: 'delta', text: '小火' }) +
    encodeEvent({ type: 'done', remainingToday: 12 });
  const events = [read(wire.slice(0, 10)), read(wire.slice(10, 40)), read(wire.slice(40))].flat();
  assert.deepEqual(events, [
    { type: 'delta', text: '先' },
    { type: 'delta', text: '小火' },
    { type: 'done', remainingToday: 12 },
  ]);
});

test('follow-up requests tell the model the rules already answered', () => {
  const meal = buildMealContext(plan, {}, 0);
  assert.equal(parseAdviceRequest({ question: 'ok', meal, followUp: 'yes' }), null);
  const follow = parseAdviceRequest({ question: '还能怎么做？', meal, followUp: true })!;
  assert.equal(follow.followUp, true);
  assert.match(buildMessages(follow).at(-1)!.content, /内置规则刚才已经回答过/);
  const plain = parseAdviceRequest({ question: '还能怎么做？', meal })!;
  assert.equal(buildMessages(plain).at(-1)!.content, '还能怎么做？');
});
