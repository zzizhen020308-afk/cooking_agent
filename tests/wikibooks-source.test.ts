import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeWikibooksRecipeUrl,
  wikibooksSourceIdentity,
  wikibooksHistoryUrl,
  WIKIBOOKS_RECIPE_LICENSE_URL,
} from '../lib/kitchen/sources.ts';
import {
  recipeFromDraft,
  recipeSourceUrl,
  parseIngredientQuantity,
  type DraftRecipe,
} from '../lib/kitchen/import-recipe.ts';
import {
  sourceDraftFromCandidate,
  isReusableSourceCandidate,
  type SourceRecipeCandidate,
} from '../lib/kitchen/source-draft.ts';
import { validateRecipeSnapshots } from '../lib/kitchen/snapshots.ts';
import { createPlanWithImports, createPlan, shoppingText } from '../lib/kitchen/engine.ts';

const sourceUrl = (title: string, revision = '182215', language = 'zh') =>
  `https://${language}.wikibooks.org/w/index.php?title=${encodeURIComponent(title)}&oldid=${revision}`;
const candidate = (): SourceRecipeCandidate => ({
  id: 'provider-id',
  title: '炒豆芽',
  sourceTitle: '食譜/炒豆芽',
  url: sourceUrl('食譜/炒豆芽'),
  author: '维基教科书贡献者',
  platform: '维基教科书',
  license: 'CC BY-SA 4.0',
  sourceRevision: '182215',
  sourceLanguage: 'zh',
  retrievedAt: '2026-11-16T00:00:00.000Z',
  retrieval: 'direct',
  category: '蔬菜',
  baseServings: 2,
  ingredients: [
    { name: '豆芽', quantityText: '400公克' },
    { name: '食用油', quantityText: '20毫升' },
    { name: '盐', quantityText: '3公克' },
  ],
  steps: ['洗净切配食材。', '将食材按原谱顺序入锅炒至熟透。'],
  plannedSteps: [
    { title: '准备食材', detail: '洗净切配食材。', minutes: 5, timingBasis: 'estimated' },
    {
      title: '炒熟',
      detail: '将食材按原谱顺序入锅炒至熟透。',
      minutes: 4,
      timingBasis: 'estimated',
      burner: true,
      equipment: '炒锅',
    },
  ],
});
function preparedDraft(): DraftRecipe {
  return { ...sourceDraftFromCandidate(candidate()).draft, confirmed: true };
}

test('Wikibooks identity canonicalizes only pinned recipe revisions in supported languages', () => {
  const raw = 'https://zh.wikibooks.org/w/index.php?oldid=182215&title=食譜/炒豆芽';
  const normalized = sourceUrl('食譜/炒豆芽');
  assert.equal(normalizeWikibooksRecipeUrl(raw), normalized);
  assert.equal(recipeSourceUrl(raw), normalized);
  const identity = wikibooksSourceIdentity(normalized)!;
  assert.equal(identity.title, '食譜/炒豆芽');
  assert.equal(identity.revision, '182215');
  assert.equal(identity.language, 'zh');
  assert.ok(identity.id.startsWith('online-wb-zh-'));
  assert.equal(wikibooksSourceIdentity(sourceUrl('食譜/炒豆芽', '182216'))!.id, identity.id);
  const english = sourceUrl('Cookbook:Potato and Onion Soup', '4715215', 'en');
  assert.equal(normalizeWikibooksRecipeUrl(english), english);
  assert.equal(wikibooksSourceIdentity(english)!.language, 'en');
  assert.ok(wikibooksSourceIdentity(english)!.id.startsWith('online-wb-en-'));
  assert.equal(
    wikibooksHistoryUrl('Cookbook:Potato and Onion Soup', 'en'),
    'https://en.wikibooks.org/w/index.php?title=Cookbook%3APotato%20and%20Onion%20Soup&action=history',
  );
  for (const bad of [
    normalized.replace('https:', 'http:'),
    normalized.replace('zh.wikibooks.org', 'zh.wikibooks.org.evil.test'),
    normalized.replace('https://', 'https://name@'),
    normalized.replace('.org/', '.org:444/'),
    normalized + '&action=raw',
    normalized + '&oldid=1',
    normalized + '#section',
    sourceUrl('User:Example'),
    sourceUrl('食譜/../User:Example'),
    sourceUrl('食谱/'),
    sourceUrl('食譜/%2e%2e/别处'),
    sourceUrl('食譜/炒豆芽', '0'),
    sourceUrl('食譜/炒豆芽', '000123'),
    sourceUrl('Cookbook:Soup', '1', 'zh'),
    sourceUrl('食谱/汤', '1', 'en'),
    sourceUrl('Category:Recipes', '1', 'en'),
    sourceUrl('Cookbook:Template:Example', '1', 'en'),
    'https://zh.wikibooks.org/wiki/食譜/炒豆芽?oldid=182215',
  ])
    assert.equal(normalizeWikibooksRecipeUrl(bad), null, bad);
  assert.equal(wikibooksHistoryUrl('User:Example'), null);
});
test('source drafts bind reuse permission to URL, license, language and exact revision', () => {
  const c = candidate();
  assert.equal(isReusableSourceCandidate(c), true);
  const prepared = sourceDraftFromCandidate(c, '炒豆芽菜');
  assert.deepEqual(prepared.issues, []);
  assert.equal(prepared.draft.title, '炒豆芽');
  assert.equal(prepared.draft.requestedAlias, '炒豆芽菜');
  assert.equal(prepared.draft.category, '蔬菜');
  assert.equal(prepared.draft.steps[0].detail, c.steps[0]);
  assert.equal(prepared.draft.ingredients[0].amount, '400');
  assert.equal(parseIngredientQuantity('盐', '2公克').amount, '2');
  for (const mutate of [
    (x: SourceRecipeCandidate) => (x.license = 'Unlicense'),
    (x: SourceRecipeCandidate) => (x.sourceRevision = '182216'),
    (x: SourceRecipeCandidate) => (x.sourceLanguage = 'en'),
    (x: SourceRecipeCandidate) => (x.url = x.url.replace('zh.wikibooks.org', 'evil.test')),
    (x: SourceRecipeCandidate) => (x.snapshot = 'a'.repeat(40)),
  ]) {
    const bad = candidate();
    mutate(bad);
    assert.equal(isReusableSourceCandidate(bad), false);
    assert.ok(sourceDraftFromCandidate(bad).issues.length);
  }
  const noPortions = candidate();
  delete noPortions.baseServings;
  assert.ok(sourceDraftFromCandidate(noPortions).issues.some((x) => x.includes('适用人数')));
  const unknown = candidate();
  unknown.ingredients[0].quantityText = '适量';
  assert.ok(sourceDraftFromCandidate(unknown).issues.some((x) => x.includes('需要补齐')));
  const unsupported = candidate();
  unsupported.steps[0] = '放入烤箱';
  assert.ok(sourceDraftFromCandidate(unsupported).issues.some((x) => x.includes('特殊加热设备')));
});
test('both original imports and local recipe edits retain CC BY-SA attribution and adaptation notices', () => {
  for (const mode of ['source', 'manual'] as const) {
    const draft = preparedDraft();
    draft.sourceMode = mode;
    draft.author = '自称作者';
    const r = recipeFromDraft(draft);
    assert.equal(r.source.platform, '维基教科书');
    assert.equal(r.source.license, 'CC BY-SA 4.0');
    assert.equal(r.source.author, '维基教科书贡献者');
    assert.equal(r.source.sourceRevision, '182215');
    assert.equal(r.source.sourceLanguage, 'zh');
    assert.equal(r.source.sourceTitle, '食譜/炒豆芽');
    assert.equal(r.source.snapshot, undefined);
    assert.match(r.source.note, /相同方式共享/);
    assert.match(r.source.note, /改编/);
    assert.equal(r.source.references[0].url, sourceUrl('食譜/炒豆芽'));
    assert.equal(r.source.references[1].url, wikibooksHistoryUrl('食譜/炒豆芽'));
    assert.equal(r.source.references[2].url, WIKIBOOKS_RECIPE_LICENSE_URL);
    assert.equal(validateRecipeSnapshots([r])[0].source.license, 'CC BY-SA 4.0');
  }
});
test('Wikibooks import creates a mixed grocery and cooking plan that restores all provenance', () => {
  const recipe = recipeFromDraft({
    ...sourceDraftFromCandidate(candidate(), '炒豆芽菜').draft,
    confirmed: true,
  });
  const plan = createPlanWithImports(
    {
      request: '炒豆芽菜、番茄炒蛋',
      servings: 3,
      budget: 10000,
      pantry: ['salt', 'oil'],
      burners: 2,
      availableMinutes: 120,
    },
    [recipe],
  );
  const beanId = recipe.ingredients.find(
    (i) => recipe.ingredientDefinitions?.[i.id]?.name === '豆芽',
  )!.id;
  assert.equal(plan.requirements.find((i) => i.id === beanId)?.amount, 600);
  assert.ok(plan.shopping.unpricedIngredientIds.includes(beanId));
  assert.equal(plan.recipes[0].name, '炒豆芽');
  const restored = createPlan(plan.input, plan.createdAt, JSON.parse(JSON.stringify(plan.recipes)));
  assert.deepEqual(restored.requirements, plan.requirements);
  assert.deepEqual(restored.tasks, plan.tasks);
  assert.deepEqual(restored.recipes[0].source, recipe.source);
  assert.match(shoppingText(restored), /维基教科书/);
});
test('snapshot restoration rejects mismatched revision, license, title, history and language', () => {
  const recipe = recipeFromDraft(preparedDraft());
  const mutations: ((r: typeof recipe) => void)[] = [
    (r) => delete r.source.sourceRevision,
    (r) => (r.source.sourceRevision = '0'),
    (r) => (r.source.sourceRevision = '182216'),
    (r) => (r.source.license = 'Unlicense'),
    (r) => delete r.source.license,
    (r) => (r.source.platform = 'HowToCook'),
    (r) => (r.source.snapshot = 'a'.repeat(40)),
    (r) => (r.source.author = '错误归属'),
    (r) => (r.source.sourceTitle = '食譜/另一菜'),
    (r) => (r.source.sourceLanguage = 'en'),
    (r) => r.source.references.splice(1, 1),
    (r) => (r.source.references[1].url = wikibooksHistoryUrl('食譜/另一菜')!),
    (r) => (r.source.references[2].url = 'https://creativecommons.org/licenses/by/4.0/'),
    (r) => (r.source.references[0].url = sourceUrl('User:Example')),
    (r) => delete r.source.retrievedAt,
  ];
  for (const change of mutations) {
    const bad = JSON.parse(JSON.stringify(recipe));
    change(bad);
    assert.throws(() => validateRecipeSnapshots([bad]));
  }
});
test('English recipe imports require a Chinese translation note and retain the English original title', () => {
  const c = candidate();
  c.title = '土豆洋葱汤';
  c.sourceTitle = 'Cookbook:Potato and Onion Soup';
  c.url = sourceUrl(c.sourceTitle, '4715215', 'en');
  c.sourceRevision = '4715215';
  c.sourceLanguage = 'en';
  c.translation = '本项目人工逐条核对的中文译本，保留原谱用料和操作，另标排程估计。';
  assert.equal(isReusableSourceCandidate(c), true);
  const prepared = sourceDraftFromCandidate(c, 'Potato and Onion Soup');
  assert.deepEqual(prepared.issues, []);
  assert.equal(prepared.draft.title, '土豆洋葱汤');
  assert.equal(prepared.draft.sourceTitle, c.sourceTitle);
  assert.equal(prepared.draft.requestedAlias, 'Potato and Onion Soup');
  const r = recipeFromDraft({ ...prepared.draft, confirmed: true });
  assert.equal(r.source.sourceTitle, c.sourceTitle);
  assert.equal(r.source.sourceLanguage, 'en');
  assert.equal(r.source.translation, c.translation!.normalize('NFKC'));
  assert.match(r.source.note, /中文翻译说明/);
  assert.match(r.source.references[1].url!, /^https:\/\/en.wikibooks.org/);
  assert.equal(
    validateRecipeSnapshots([r])[0].source.translation,
    c.translation!.normalize('NFKC'),
  );
  const missing = { ...c };
  delete missing.translation;
  assert.equal(isReusableSourceCandidate(missing), false);
  const draft = { ...prepared.draft, confirmed: true };
  delete draft.translation;
  assert.throws(() => recipeFromDraft(draft), /中文翻译说明/);
  const bad = JSON.parse(JSON.stringify(r));
  delete bad.source.translation;
  assert.throws(() => validateRecipeSnapshots([bad]));
});
