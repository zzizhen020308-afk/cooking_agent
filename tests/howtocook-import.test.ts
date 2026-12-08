import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOpenRecipeMarkdown } from '../lib/kitchen/open-recipes.ts';
import { sourceDraftFromCandidate } from '../lib/kitchen/source-draft.ts';
import { recipeFromDraft } from '../lib/kitchen/import-recipe.ts';
import { plannedStepsMatchSource } from '../lib/kitchen/step-merge.ts';
import { DEFAULT_PANTRY } from '../lib/kitchen/catalog.ts';
import {
  availableTasks,
  createPlanWithImports,
  remainingSeconds,
  type TaskProgress,
} from '../lib/kitchen/engine.ts';

// Real recipes from the pinned HowToCook snapshot (see tests/fixtures/howtocook/README.md).
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/howtocook/${name}`, import.meta.url), 'utf8');
const parse = (name: string, path: string) => parseOpenRecipeMarkdown(fixture(name), path, 0)!;
const chicken = parse('huangmen-chicken.md', 'dishes/meat_dish/黄焖鸡.md');
const wings = parse('cola-wings.md', 'dishes/meat_dish/可乐鸡翅.md');
const tomato = parse('tomato-eggs.md', 'dishes/vegetable_dish/西红柿炒鸡蛋.md');

test('黄焖鸡: lines that only add to the pan stay in the pan, and the covered simmer can be left alone', () => {
  assert.equal(chicken.steps.length, 14);
  const steps = chicken.plannedSteps;
  assert.equal(steps.length, 4);
  assert.deepEqual(
    steps.map((s) => s.sources),
    [[0, 1, 2, 3], [4, 5, 6, 7, 8, 9, 10], [11], [12, 13]],
  );
  // The source's own section heading names the prep step.
  assert.equal(steps[0].title, '备菜阶段');
  assert.ok(!steps[0].burner);
  // "倒入香菇水或清水" (line 10) and "将生姜片和干辣椒倒入" (line 8) are in the wok with the chicken.
  assert.ok(steps[1].detail.includes('倒入香菇水或清水'));
  assert.equal(steps[1].equipment, '炒锅');
  // "翻炒均匀后，盖上锅盖焖煮…15——20分钟": a quick stir, then an unattended simmer.
  assert.equal(steps[2].passive, true);
  assert.equal(steps[2].waitKind, '炖煮');
  assert.equal(steps[2].minutes, 20);
  assert.equal(steps[2].timingBasis, 'source');
  assert.equal(steps[2].title, '盖上锅盖焖煮');
  // "放入青椒" after the simmer is still in the same wok.
  assert.equal(steps[3].equipment, '炒锅');
  const total = steps.reduce((sum, s) => sum + s.minutes, 0);
  assert.ok(total >= 35 && total <= 45, `about 40 minutes as the source says, got ${total}`);
  assert.ok(plannedStepsMatchSource(chicken.steps, steps));
});

test('可乐鸡翅: an aside joins the step before it, and lifting out aromatics does not end the pan', () => {
  const steps = wings.plannedSteps;
  assert.equal(steps.length, 3);
  assert.deepEqual(steps[0].sources, [0, 1]);
  assert.equal(
    steps[0].timingBasis,
    'source',
    'the aside does not turn source timing into an estimate',
  );
  assert.equal(steps[1].waitKind, '腌制');
  assert.ok(!steps[1].burner);
  assert.deepEqual(steps[2].sources, [3, 4, 5, 6, 7]);
  assert.ok(steps[2].detail.includes('和姜片一起捞出'));
  assert.ok(plannedStepsMatchSource(wings.steps, steps));
});

test('西红柿炒鸡蛋: sixteen one-line actions become three steps; per-portion quantities convert', () => {
  const steps = tomato.plannedSteps;
  assert.equal(tomato.steps.length, 16);
  assert.equal(steps.length, 3);
  // "盛盘，重新开火" keeps the same wok going.
  assert.deepEqual(steps[1].sources, [6, 7, 8, 9, 10, 11, 12, 13]);
  assert.ok(steps.reduce((sum, s) => sum + s.minutes, 0) <= 20);
  const { draft, issues, warnings } = sourceDraftFromCandidate(tomato);
  const amount = (name: string) => draft.ingredients.find((i) => i.name === name)?.amount;
  assert.equal(amount('西红柿'), '1');
  assert.equal(amount('鸡蛋'), '2');
  // "4ml * 鸡蛋/个" depends on another ingredient: left for the cook rather than guessed.
  assert.equal(amount('食用油'), '');
  assert.deepEqual(issues, ['“食用油”的原文用量“4ml * 鸡蛋/个”需要补齐，不能自动换算。']);
  assert.ok(warnings.some((w) => w.includes('按上限')));
});

test('黄焖鸡 quantities written as "两只", "5 朵" and "5,6 个" convert; slices still need the cook', () => {
  const { draft, issues, warnings } = sourceDraftFromCandidate(chicken);
  const byName = Object.fromEntries(draft.ingredients.map((i) => [i.name, i]));
  assert.deepEqual([byName['鸡腿'].amount, byName['鸡腿'].unit], ['2', '个']);
  assert.equal(byName['干辣椒'].amount, '6');
  assert.equal(byName['土豆'].amount, '1');
  assert.equal(byName['生姜片'].amount, '');
  assert.ok(issues.some((i) => i.includes('生姜片')));
  assert.ok(warnings.some((w) => w.includes('土豆') && w.includes('可选')));
});

test('a merged imported recipe still cooks to the end without sharing a busy wok', () => {
  const { draft } = sourceDraftFromCandidate(chicken);
  const fixed = 1800000000000;
  const filled = {
    ...draft,
    baseServings: '2',
    servingsBasis: 'user' as const,
    ingredients: draft.ingredients.map((i) =>
      i.amount ? i : { ...i, amount: '10', unit: 'g' as const },
    ),
    confirmed: true,
  };
  const recipe = recipeFromDraft(filled, new Date(fixed));
  for (const burners of [1, 2] as const) {
    const plan = createPlanWithImports(
      {
        request: `${recipe.name}、番茄炒蛋`,
        servings: 2,
        budget: 20000,
        pantry: DEFAULT_PANTRY,
        burners,
      },
      [recipe],
      fixed,
    );
    const progress: TaskProgress = {};
    let now = fixed,
      guard = 0;
    while (
      Object.values(progress).filter((x) => x.status === 'done').length < plan.tasks.length &&
      guard++ < 200
    ) {
      const running = plan.tasks.filter((t) => progress[t.id]?.status === 'running');
      assert.ok(running.filter((t) => t.equipment === '炒锅').length <= 1, 'one wok at a time');
      const hands = running.find((t) => t.hands),
        due = running.find((t) => t.passive && remainingSeconds(t, progress, now) === 0);
      if (hands) {
        now += hands.minutes * 60000;
        progress[hands.id] = { ...progress[hands.id], status: 'done', finishedAt: now };
      } else if (due) progress[due.id] = { ...progress[due.id], status: 'done', finishedAt: now };
      else {
        const next = availableTasks(plan.tasks, progress, now, burners);
        if (next.length) progress[next[0].id] = { status: 'running', startedAt: now };
        else now += Math.min(...running.map((t) => remainingSeconds(t, progress, now))) * 1000;
      }
    }
    assert.ok(guard < 200);
  }
});

test('changing or dropping any source line in a merged step is caught', () => {
  const steps = structuredClone(chicken.plannedSteps);
  steps[1].detail = steps[1].detail.replace('倒入香菇水或清水', '倒入高汤');
  assert.equal(plannedStepsMatchSource(chicken.steps, steps), false);
  const dropped = structuredClone(chicken.plannedSteps);
  dropped[3].sources = [12];
  assert.equal(plannedStepsMatchSource(chicken.steps, dropped), false);
  const { issues } = sourceDraftFromCandidate({ ...chicken, plannedSteps: steps });
  assert.ok(issues.some((i) => i.includes('内容或数量不一致')));
});
