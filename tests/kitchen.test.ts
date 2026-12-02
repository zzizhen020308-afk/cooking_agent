import test from 'node:test';
import assert from 'node:assert/strict';
import { RECIPES, DEFAULT_PANTRY, INGREDIENTS } from '../lib/kitchen/catalog.ts';
import {
  createPlan,
  parseRequest,
  requirementsFor,
  choosePacks,
  shoppingAdvice,
  schedule,
  availableTasks,
  canStart,
  changeBurners,
  extendTimer,
  remainingSeconds,
  shoppingText,
} from '../lib/kitchen/engine.ts';
import type { TaskProgress } from '../lib/kitchen/engine.ts';
const input = {
    request: '我今天想做红烧肉、番茄炒蛋、山药排骨汤',
    servings: 2,
    budget: 10000,
    pantry: DEFAULT_PANTRY,
  },
  fixed = 1800000000000;
test('meal parsing preserves the requested menu and handles aliases and negation', () => {
  assert.deepEqual(parseRequest(input.request), ['braised-pork', 'tomato-eggs', 'yam-ribs']);
  assert.deepEqual(parseRequest('不要红烧肉，做西红柿炒鸡蛋'), ['tomato-eggs']);
  assert.deepEqual(parseRequest('番茄炒鸡蛋、番茄炒蛋，预算¥80，2人份'), ['tomato-eggs']);
});
test('unknown dishes and oversized menus do not silently turn into another meal', () => {
  assert.throws(() => parseRequest('红烧肉、惠灵顿牛排'), /惠灵顿牛排/);
  assert.throws(() => parseRequest(''), /先告诉我/);
  assert.throws(() => parseRequest(RECIPES.map((r) => r.name).join('、')), /最多/);
});
test('invalid people, budget, stove count and available time are rejected', () => {
  for (const servings of [0, 7, 1.5, NaN]) assert.throws(() => createPlan({ ...input, servings }));
  for (const budget of [0, NaN, 1000.2]) assert.throws(() => createPlan({ ...input, budget }));
  assert.throws(() => createPlan({ ...input, burners: 3 as 1 }));
  assert.throws(() => createPlan({ ...input, availableMinutes: NaN }));
});
test('shared ingredients are merged and one-person egg quantities round upwards', () => {
  const p = createPlan(input, fixed);
  assert.equal(p.requirements.find((r) => r.id === 'ginger')?.amount, 20);
  assert.equal(p.requirements.find((r) => r.id === 'scallion')?.amount, 15);
  assert.equal(p.requirements.find((r) => r.id === 'wine')?.amount, 25);
  assert.equal(requirementsFor(['tomato-eggs'], 1).find((r) => r.id === 'egg')?.amount, 2);
});
test('package advice covers requirements and can mix package sizes to lower reference cost', () => {
  const pack = (id: string, amount: number, referencePrice: number) => ({
    id,
    ingredientId: 'pork',
    amount,
    referencePrice,
  });
  const line = choosePacks(1000, [pack('small', 400, 1000), pack('large', 700, 1400)]);
  assert.equal(line?.referenceCost, 2400);
  assert.equal(line?.purchased, 1100);
  assert.equal(line?.packs.length, 2);
  assert.equal(choosePacks(0, []), null);
});
test('cost ranges are labeled internal assumptions and sufficient pantry stock removes purchases', () => {
  const p = createPlan(input, fixed);
  assert.equal(p.shopping.basis, 'internal-reference');
  assert.equal(p.shopping.includesFees, false);
  assert.equal(p.shopping.low, 6624);
  assert.equal(p.shopping.high, 9936);
  for (const line of p.shopping.lines) {
    assert.ok(line.purchased >= line.required);
    assert.ok(line.high >= line.low);
    assert.ok(!input.pantry.includes(line.ingredientId));
  }
  const full = shoppingAdvice(
    p.requirements,
    p.requirements.map((r) => r.id),
  );
  assert.equal(full.lines.length, 0);
  assert.equal(full.high, 0);
  assert.ok(!('quotes' in p));
});
test('all three-dish combinations respect dependencies, one cook, burner count and pans', () => {
  for (const burners of [1, 2] as const)
    for (let a = 0; a < RECIPES.length; a++)
      for (let b = a + 1; b < RECIPES.length; b++)
        for (let c = b + 1; c < RECIPES.length; c++) {
          if (new Set([RECIPES[a].dishId, RECIPES[b].dishId, RECIPES[c].dishId]).size !== 3)
            continue;
          const tasks = schedule([RECIPES[a].id, RECIPES[b].id, RECIPES[c].id], burners);
          for (const t of tasks)
            for (const dep of t.dependsOn)
              assert.ok(tasks.find((x) => x.id === dep)!.end <= t.start);
          for (let minute = 0; minute < Math.max(...tasks.map((t) => t.end)); minute++) {
            const at = tasks.filter((t) => t.start <= minute && t.end > minute);
            assert.ok(at.filter((t) => t.hands).length <= 1);
            assert.ok(at.filter((t) => t.burner).length <= burners);
            for (const eq of ['汤锅', '炖锅', '炒锅', '蒸锅'])
              assert.ok(at.filter((t) => t.equipment === eq).length <= 1);
          }
        }
});
test('the entire live meal can finish on one or two burners without a scheduling deadlock', () => {
  for (const burners of [1, 2] as const) {
    const p = createPlan({ ...input, burners }, fixed),
      progress: TaskProgress = {};
    let now = fixed,
      steps = 0;
    while (
      Object.values(progress).filter((x) => x.status === 'done').length < p.tasks.length &&
      steps++ < 120
    ) {
      const running = p.tasks.filter((t) => progress[t.id]?.status === 'running');
      assert.ok(running.filter((t) => t.burner).length <= burners);
      const hands = running.find((t) => t.hands),
        due = running.find((t) => t.passive && remainingSeconds(t, progress, now) === 0);
      if (hands) {
        now += hands.minutes * 60000;
        progress[hands.id] = { ...progress[hands.id], status: 'done', finishedAt: now };
      } else if (due) progress[due.id] = { ...progress[due.id], status: 'done', finishedAt: now };
      else {
        const available = availableTasks(p.tasks, progress, now, burners);
        if (available.length) progress[available[0].id] = { status: 'running', startedAt: now };
        else {
          assert.ok(running.length > 0);
          now += Math.min(...running.map((t) => remainingSeconds(t, progress, now))) * 1000;
        }
      }
    }
    assert.ok(steps < 120);
    assert.equal(Object.values(progress).filter((x) => x.status === 'done').length, p.tasks.length);
  }
});
test('fast hot dishes wait until long cooks are nearly finished', () => {
  const p = createPlan(input, fixed),
    progress: TaskProgress = {};
  for (const t of p.tasks)
    if (t.recipeId !== 'tomato-eggs') progress[t.id] = { status: 'done', startedAt: fixed };
  progress['braised-pork-2'] = { status: 'running', startedAt: fixed };
  delete progress['braised-pork-3'];
  assert.ok(!availableTasks(p.tasks, progress, fixed).some((t) => t.recipeId === 'tomato-eggs'));
  assert.ok(
    availableTasks(p.tasks, progress, fixed + 39 * 60000).some((t) => t.recipeId === 'tomato-eggs'),
  );
});
test('timer extensions only affect the matching live passive step and preserve real start time', () => {
  const p = createPlan(input, fixed),
    progress: TaskProgress = {
      'braised-pork-2': { status: 'running', startedAt: fixed },
      'yam-ribs-1': { status: 'running', startedAt: fixed },
    };
  const next = extendTimer(p.tasks, progress, 'braised-pork-2', 10, {
    expectedStartedAt: fixed,
    now: fixed,
  });
  assert.equal(next['braised-pork-2'].startedAt, fixed);
  assert.equal(next['braised-pork-2'].extraMinutes, 10);
  assert.equal(progress['braised-pork-2'].extraMinutes, undefined);
  assert.equal(next['yam-ribs-1'], progress['yam-ribs-1']);
  assert.equal(
    remainingSeconds(
      p.tasks.find((t) => t.id === 'braised-pork-2')!,
      next,
      fixed + 40 * 60000,
    ),
    600,
  );
  assert.throws(
    () =>
      extendTimer(p.tasks, next, 'braised-pork-2', 10, {
        expectedStartedAt: fixed + 1,
        now: fixed,
      }),
    /改变/,
  );
  assert.throws(
    () =>
      extendTimer(
        p.tasks,
        { 'braised-pork-2': { status: 'done', startedAt: fixed } },
        'braised-pork-2',
        10,
      ),
    /改变/,
  );
  assert.throws(() => extendTimer(p.tasks, next, 'braised-pork-2', 31));
});
test('switching to one burner retains plan identity and refuses two already-running heat steps', () => {
  const p = createPlan(input, fixed),
    progress: TaskProgress = { prep: { status: 'done', startedAt: fixed } };
  const next = changeBurners(p, progress, 1);
  assert.equal(next.createdAt, p.createdAt);
  assert.ok(next.minutes > p.minutes);
  assert.equal(progress.prep.status, 'done');
  const two: TaskProgress = {
    'braised-pork-2': { status: 'running', startedAt: fixed },
    'yam-ribs-1': { status: 'running', startedAt: fixed },
  };
  assert.throws(() => changeBurners(p, two, 1), /两锅/);
  assert.equal(p.input.burners, 2);
});
test('exported advice contains amounts and its estimate limits, without a checkout or platform claim', () => {
  const text = shoppingText(createPlan(input, fixed));
  assert.match(text, /参考购买/);
  assert.match(text, /非商家商品或实时报价/);
  assert.match(text, /未含配送/);
  assert.doesNotMatch(text, /叮咚|盒马|模拟订单|支付成功/);
});
test('legacy meal inputs normalize to two burners and still refer to known ingredients', () => {
  const p = createPlan(input, fixed);
  assert.equal(p.input.burners, 2);
  assert.equal(p.input.availableMinutes, 120);
  for (const r of RECIPES) for (const i of r.ingredients) assert.ok(INGREDIENTS[i.id]);
});

test('an overdue timer gets the full added interval from confirmation, and old extension suggestions expire', () => {
  const p = createPlan(input, fixed),
    progress: TaskProgress = { 'braised-pork-2': { status: 'running', startedAt: fixed } };
  const now = fixed + 45 * 60000,
    next = extendTimer(p.tasks, progress, 'braised-pork-2', 10, { now, expectedExtraMinutes: 0 });
  assert.equal(
    remainingSeconds(
      p.tasks.find((t) => t.id === 'braised-pork-2')!,
      next,
      now,
    ),
    600,
  );
  assert.equal(next['braised-pork-2'].startedAt, fixed);
  assert.throws(
    () => extendTimer(p.tasks, next, 'braised-pork-2', 10, { now, expectedExtraMinutes: 0 }),
    /改变/,
  );
});
