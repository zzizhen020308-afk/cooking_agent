import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PANTRY, RECIPES, equipmentFor, findRecipes } from '../lib/kitchen/catalog.ts';
import {
  availableTasks,
  createPlan,
  parseRequest,
  remainingSeconds,
  type Plan,
  type TaskProgress,
} from '../lib/kitchen/engine.ts';
import { answerCookingQuestion } from '../lib/kitchen/advisor.ts';
import { RECIPE_SOURCES } from '../lib/kitchen/sources.ts';

const fixed = 1800000000000;
const input = { servings: 2, budget: 20000, pantry: DEFAULT_PANTRY };
const NEW_DISHES: Record<string, string> = {
  'twice-cooked-pork': '回锅肉',
  'potato-ribs': '土豆炖排骨',
  'yellow-braised-chicken': '黄焖鸡',
  'boiled-pork-slices': '水煮肉片',
  'braised-fish': '红烧鱼',
  'braised-prawns': '油焖大虾',
  'fish-fragrant-eggplant': '鱼香茄子',
  'garlic-water-spinach': '蒜蓉空心菜',
  'steamed-egg': '蒸水蛋',
  'enoki-salad': '凉拌金针菇',
  'tomato-egg-noodles': '西红柿鸡蛋挂面',
  'century-egg-congee': '皮蛋瘦肉粥',
};

/** Plays a plan to the end the way a cook would, checking burners and pots are never double-booked. */
function cookToEnd(p: Plan, burners: 1 | 2) {
  const progress: TaskProgress = {};
  let now = fixed,
    guard = 0;
  while (
    Object.values(progress).filter((x) => x.status === 'done').length < p.tasks.length &&
    guard++ < 300
  ) {
    const running = p.tasks.filter((t) => progress[t.id]?.status === 'running');
    assert.ok(running.filter((t) => t.burner).length <= burners);
    for (const eq of equipmentFor(p.recipes))
      assert.ok(running.filter((t) => t.equipment === eq).length <= 1, eq);
    const hands = running.find((t) => t.hands),
      due = running.find((t) => t.passive && remainingSeconds(t, progress, now) === 0);
    if (hands) {
      now += hands.minutes * 60000;
      progress[hands.id] = { ...progress[hands.id], status: 'done', finishedAt: now };
    } else if (due) progress[due.id] = { ...progress[due.id], status: 'done', finishedAt: now };
    else {
      const next = availableTasks(p.tasks, progress, now, burners);
      if (next.length) progress[next[0].id] = { status: 'running', startedAt: now };
      else now += Math.min(...running.map((t) => remainingSeconds(t, progress, now))) * 1000;
    }
  }
  assert.ok(guard < 300, 'plan finishes');
  return progress;
}

test('the 12 dishes added on 2026-12-02 parse by name and carry their HowToCook source', () => {
  for (const [id, name] of Object.entries(NEW_DISHES)) {
    assert.deepEqual(parseRequest(name), [id], name);
    const source = RECIPE_SOURCES[id];
    assert.equal(source.checkedAt, '2026-12-02');
    assert.match(source.references[0].url!, /HowToCook\/blob\/308cc8b7/);
  }
  assert.deepEqual(parseRequest('鸡蛋羹、番茄鸡蛋面、排骨炖土豆'), [
    'steamed-egg',
    'tomato-egg-noodles',
    'potato-ribs',
  ]);
  assert.ok(findRecipes('金针菇').some((r) => r.id === 'enoki-salad'));
  assert.ok(findRecipes('', '主食').some((r) => r.id === 'century-egg-congee'));
});

test('every new dish cooks to completion on one or two burners alongside other dishes', () => {
  const ids = Object.keys(NEW_DISHES);
  for (let i = 0; i < ids.length; i += 3) {
    const request = ids
      .slice(i, i + 3)
      .map((id) => NEW_DISHES[id])
      .join('、');
    for (const burners of [1, 2] as const) {
      const p = createPlan({ ...input, request, burners }, fixed);
      const progress = cookToEnd(p, burners);
      assert.equal(
        Object.values(progress).filter((x) => x.status === 'done').length,
        p.tasks.length,
        `${request} on ${burners} burner(s)`,
      );
    }
  }
});

test('new recipes keep the safety adaptations made to their sources', () => {
  const recipe = (id: string) => RECIPES.find((r) => r.id === id)!;
  assert.match(recipe('enoki-salad').steps[0].detail, /再次沸腾后继续煮 3–4 分钟/);
  const egg = recipe('steamed-egg').steps.find((s) => s.waitKind === '蒸制')!;
  assert.equal(egg.equipment, '蒸锅');
  assert.ok(egg.minutes >= 10);
  assert.match(recipe('yellow-braised-chicken').steps.at(-1)!.detail, /74°C/);
  assert.ok(!recipe('boiled-pork-slices').steps.some((s) => /泼/.test(s.detail)));
  const oil = recipe('boiled-pork-slices').ingredients.find((i) => i.id === 'oil')!;
  assert.ok(oil.amount <= 60);
});

test('doneness and still-hard answers cover the new fish and the new stew', () => {
  const fish = createPlan({ ...input, request: '红烧鱼' }, fixed);
  const done = answerCookingQuestion('鱼熟了吗', { plan: fish, progress: {}, now: fixed });
  assert.match(done.paragraphs.join(''), /63°C/);

  const ribs = createPlan({ ...input, request: '土豆炖排骨' }, fixed);
  const stew = ribs.tasks.find((t) => t.recipeId === 'potato-ribs' && t.passive && t.burner)!;
  const startedAt = fixed;
  const now = startedAt + (stew.minutes - 2) * 60000;
  const hard = answerCookingQuestion('排骨还硬怎么办', {
    plan: ribs,
    progress: { [stew.id]: { status: 'running', startedAt } },
    now,
  });
  assert.equal(hard.action?.kind, 'extend-timer');
});

test('new ingredients merge and scale, including the porridge and noodle water', () => {
  const p = createPlan({ ...input, servings: 4, request: '皮蛋瘦肉粥、西红柿鸡蛋挂面' }, fixed);
  assert.equal(p.requirements.find((i) => i.id === 'rice')?.amount, 240);
  assert.equal(p.requirements.find((i) => i.id === 'egg')?.amount, 6);
  assert.ok(p.shopping.lines.every((l) => l.purchased >= l.required));
  assert.ok(
    p.tasks
      .filter((t) => t.recipeId === 'century-egg-congee' || t.recipeId === 'tomato-egg-noodles')
      .some((t) => t.detail.includes('2000–2600ml')),
  );
});
