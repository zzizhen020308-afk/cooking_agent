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
