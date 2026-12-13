/** Real endpoint reads followed by explicit test-review choices; never fixture recipes. */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { DISHES, ingredientsFor } from '../lib/kitchen/catalog.ts';
import {
  sourceDraftFromCandidate,
  type SourceRecipeCandidate,
} from '../lib/kitchen/source-draft.ts';
import { recipeFromDraft } from '../lib/kitchen/import-recipe.ts';
import {
  createPlanWithImports,
  createPlan,
  availableTasks,
  remainingSeconds,
  shoppingText,
  type TaskProgress,
} from '../lib/kitchen/engine.ts';

const origin = process.argv[2] || 'http://127.0.0.1:5173';
async function search(query: string, source: string) {
  const response = await fetch(new URL('/api/recipes/search', origin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: new URL(origin).origin },
    body: JSON.stringify({ query, source }),
  });
  assert.equal(response.status, 200);
  const result = (await response.json()) as {
    status: string;
    message: string;
    candidates: SourceRecipeCandidate[];
  };
  assert.equal(result.status, 'ok', result.message);
  assert.ok(result.candidates.length);
  return result.candidates[0];
}
const runs = [];
for (const scenario of [
  { query: '炒豆芽', source: 'wikibooks' },
  { query: '奶油菠菜', source: 'english' },
]) {
  assert.ok(!DISHES.some((d) => d.aliases.includes(scenario.query)));
  const candidate = await search(scenario.query, scenario.source),
    prepared = sourceDraftFromCandidate(candidate, scenario.query);
  assert.equal(candidate.platform, '维基教科书');
  assert.ok(candidate.steps.length >= 4);
  assert.ok(prepared.issues.length, 'Ambiguities must still require review.');
  const reviewChoices: Record<string, number> =
    scenario.source === 'wikibooks'
      ? { 水發香菇: 30, 蔥: 5, 薑: 5, 蒜: 6 }
      : { 盐: 2, 黑胡椒: 0.5 };
  const draft = {
    ...prepared.draft,
    ...(scenario.source === 'wikibooks'
      ? { baseServings: '2', servingsBasis: 'user' as const }
      : {}),
    ingredients: prepared.draft.ingredients.map((i) =>
      i.amount ? i : { ...i, amount: String(reviewChoices[i.name] || ''), unit: 'g' as const },
    ),
    confirmed: true,
  };
  assert.ok(
    draft.ingredients.every((i) => Number(i.amount) > 0),
    'Any newly unresolved ingredient needs an explicit review choice: ' +
      JSON.stringify(draft.ingredients.filter((i) => !Number(i.amount))),
  );
  const recipe = recipeFromDraft(draft),
    menus = [];
  for (const burners of [1, 2] as const) {
    const plan = createPlanWithImports(
        {
          request: scenario.query + '、番茄炒蛋、拍黄瓜',
          servings: 3,
          budget: 10000,
          pantry: [],
          burners,
          availableMinutes: 180,
        },
        [recipe],
      ),
      progress: TaskProgress = {};
    let now = plan.createdAt,
      guard = 0;
    while (
      Object.values(progress).filter((x) => x.status === 'done').length < plan.tasks.length &&
      guard++ < 250
    ) {
      const running = plan.tasks.filter((t) => progress[t.id]?.status === 'running');
      assert.ok(running.filter((t) => t.burner).length <= burners);
      assert.ok(running.filter((t) => t.hands).length <= 1);
      const pots = running.flatMap((t) => (t.equipment ? [t.equipment] : []));
      assert.equal(new Set(pots).size, pots.length);
      const hands = running.find((t) => t.hands),
        due = running.find((t) => t.passive && remainingSeconds(t, progress, now) === 0);
      if (hands) {
        now += hands.minutes * 60000;
        progress[hands.id] = { ...progress[hands.id], status: 'done', finishedAt: now };
      } else if (due) progress[due.id] = { ...progress[due.id], status: 'done', finishedAt: now };
      else {
        const available = availableTasks(plan.tasks, progress, now, burners);
        if (available.length) progress[available[0].id] = { status: 'running', startedAt: now };
        else {
          assert.ok(running.length, 'Scheduling deadlock');
          now += Math.min(...running.map((t) => remainingSeconds(t, progress, now))) * 1000;
        }
      }
    }
    assert.ok(guard < 250);
    assert.equal(
      Object.values(progress).filter((t) => t.status === 'done').length,
      plan.tasks.length,
    );
    const restored = createPlan(
      plan.input,
      plan.createdAt,
      JSON.parse(JSON.stringify(plan.recipes)),
    );
    assert.deepEqual(restored.requirements, plan.requirements);
    assert.deepEqual(restored.tasks, plan.tasks);
    assert.deepEqual(restored.recipes[0].source, recipe.source);
    assert.match(shoppingText(plan), /CC BY-SA 4.0/);
    const definitions = ingredientsFor(plan.recipes);
    menus.push({
      burners,
      servings: 3,
      minutes: plan.minutes,
      completedTasks: plan.tasks.length,
      requirements: plan.requirements.map((i) => ({
        ...i,
        name: definitions[i.id].name,
        unit: definitions[i.id].unit,
      })),
      source: recipe.source,
    });
  }
  runs.push({
    query: scenario.query,
    liveRead: true,
    url: candidate.url,
    sourceTitle: candidate.sourceTitle,
    originalIssues: prepared.issues,
    reviewChoices: {
      ...(scenario.source === 'wikibooks' ? { baseServings: 2 } : {}),
      ...reviewChoices,
    },
    reviewDisclaimer: '这些是本次测试明确输入的审核值，未冒充原文的重量或人数。',
    sourceIngredientCount: candidate.ingredients.length,
    sourceStepCount: candidate.steps.length,
    menus,
  });
}
mkdirSync('outputs', { recursive: true });
writeFileSync(
  'outputs/multi-source-live-check.json',
  JSON.stringify({ checkedAt: new Date().toISOString(), origin, runs }, null, 2),
);
console.log(
  JSON.stringify(
    {
      passed: true,
      runs: runs.map((r) => ({
        query: r.query,
        ingredients: r.sourceIngredientCount,
        steps: r.sourceStepCount,
        menus: r.menus.map((m) => ({
          burners: m.burners,
          completedTasks: m.completedTasks,
          minutes: m.minutes,
        })),
      })),
      report: 'outputs/multi-source-live-check.json',
    },
    null,
    2,
  ),
);
