import test from 'node:test';
import assert from 'node:assert/strict';
import { searchEnglishRecipes, fetchEnglishRecipe } from '../lib/kitchen/english-recipes.ts';
import {
  sourceDraftFromCandidate,
  isReusableSourceCandidate,
} from '../lib/kitchen/source-draft.ts';
import { recipeFromDraft } from '../lib/kitchen/import-recipe.ts';
import { createPlanWithImports, createPlan } from '../lib/kitchen/engine.ts';
import { ingredientsFor } from '../lib/kitchen/catalog.ts';

test('English and Chinese aliases return a Chinese recipe with aligned English evidence and explicit ambiguous units', () => {
  const result = searchEnglishRecipes('Spanish Potato Omelette');
  assert.equal(result.status, 'ok');
  assert.equal(result.coverage.indexedEntries, 4);
  const c = result.candidates[0];
  assert.equal(c.title, '西班牙土豆蛋饼');
  assert.equal(c.sourceTitle, 'Cookbook:Spanish Potato Omelette');
  assert.equal(c.sourceRevision, '4500599');
  assert.equal(c.sourceLanguage, 'en');
  assert.equal(c.steps.length, c.originalSteps.length);
  assert.equal(isReusableSourceCandidate(c), true);
  const prepared = sourceDraftFromCandidate(c, 'Spanish Potato Omelette');
  assert.equal(prepared.draft.title, c.title);
  assert.equal(prepared.draft.ingredients.find((i) => i.name === '土豆')?.amount, '1000');
  assert.equal(prepared.draft.ingredients.find((i) => i.name === '盐')?.amount, '');
  assert.ok(prepared.issues.some((x) => x.includes('盐')));
  assert.match(c.translation!, /未猜测/);
  assert.equal(searchEnglishRecipes('奶油菠菜').candidates[0].sourceRevision, '4524018');
  assert.equal(searchEnglishRecipes('不存在的菜').candidates.length, 0);
});
test('an English import URL must match an actually checked translation revision', () => {
  const c = searchEnglishRecipes('奶油菠菜').candidates[0];
  assert.equal(fetchEnglishRecipe(c.url).status, 'ok');
  assert.equal(fetchEnglishRecipe(c.url.replace('4524018', '4524019')).status, 'unavailable');
  assert.equal(
    fetchEnglishRecipe(c.url.replace('en.wikibooks.org', 'evil.test')).status,
    'unavailable',
  );
  const lentils = sourceDraftFromCandidate(searchEnglishRecipes('红扁豆汤').candidates[0]);
  assert.equal(lentils.draft.ingredients.find((i) => i.name === '干红扁豆')?.amount, '227');
  assert.equal(lentils.draft.ingredients.find((i) => i.name === '水或高汤')?.amount, '');
});
test('reviewed English quantities scale into a mixed meal while preserving the translation and fixed source', () => {
  const candidate = searchEnglishRecipes('奶油菠菜').candidates[0],
    prepared = sourceDraftFromCandidate(candidate, '奶油菠菜');
  // Explicit test reviewer choices, not numbers attributed to the English source.
  const reviewed = {
    ...prepared.draft,
    ingredients: prepared.draft.ingredients.map((i) =>
      i.name === '盐'
        ? { ...i, amount: '2', unit: 'g' as const }
        : i.name === '黑胡椒'
          ? { ...i, amount: '0.5', unit: 'g' as const }
          : i,
    ),
    confirmed: true,
  };
  const recipe = recipeFromDraft(reviewed);
  const plan = createPlanWithImports(
    { request: '奶油菠菜、番茄炒蛋', servings: 3, budget: 10000, pantry: [], burners: 2 },
    [recipe],
  );
  const definitions = ingredientsFor(plan.recipes),
    spinach = plan.requirements.find((i) => definitions[i.id].name === '鲜菠菜');
  assert.equal(spinach?.amount, 375);
  assert.equal(plan.recipes[0].name, '奶油菠菜（整叶版）'.normalize('NFKC'));
  const restored = createPlan(plan.input, plan.createdAt, JSON.parse(JSON.stringify(plan.recipes)));
  assert.deepEqual(restored.requirements, plan.requirements);
  assert.equal(restored.recipes[0].source.translation, recipe.source.translation);
  assert.equal(restored.recipes[0].source.sourceRevision, '4524018');
  assert.ok(restored.recipes[0].source.references.some((r) => r.url?.includes('action=history')));
});
