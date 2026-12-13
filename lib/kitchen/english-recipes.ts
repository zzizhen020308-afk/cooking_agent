import { ENGLISH_RECIPES } from './english-recipe-data.ts';
import { planOpenRecipeStep } from './open-recipes.ts';
import { wikibooksSourceIdentity } from './sources.ts';
import type { SourceRecipeCandidate } from './source-draft.ts';

export type TranslatedRecipeCandidate = SourceRecipeCandidate & {
  originalIngredients: string[];
  originalSteps: string[];
};
const normal = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s、，,。.!！?？:：;；()（）\-_/]/g, '');
const sourceUrl = (row: (typeof ENGLISH_RECIPES)[number]) =>
  `https://en.wikibooks.org/w/index.php?title=${encodeURIComponent(row.sourceTitle)}&oldid=${row.revision}`;
function candidate(row: (typeof ENGLISH_RECIPES)[number]): TranslatedRecipeCandidate {
  const url = sourceUrl(row),
    identity = wikibooksSourceIdentity(url)!;
  const plannedSteps = row.steps.map((detail, index) => planOpenRecipeStep(detail, index)),
    blockingIssues: string[] = [];
  if (!row.baseServings) blockingIssues.push('原文未明确唯一适用人数，请先确认基准人数。');
  if (/烤箱|微波炉|空气炸锅|高压锅|电压力锅|压力锅|电饭煲|搅拌机/.test(row.steps.join(' ')))
    blockingIssues.push('原谱使用当前排程不支持的设备，请另选炉灶做法。');
  return {
    id: identity.id,
    title: row.title,
    sourceTitle: row.sourceTitle,
    url,
    author: 'Wikibooks contributors（英文维基教科书贡献者）',
    platform: '维基教科书',
    license: 'CC BY-SA 4.0',
    sourceRevision: row.revision,
    sourceLanguage: 'en',
    translation: row.translation,
    retrievedAt: row.retrievedAt,
    retrieval: 'direct',
    contentState: 'complete',
    ingredients: row.ingredients,
    steps: row.steps,
    baseServings: row.baseServings,
    category: row.category,
    plannedSteps,
    blockingIssues,
    warnings: [
      '这是掌勺按固定英文修订制作的中文译本；英文原文可展开对照。人数、单位和未定量项仍需逐项核对。',
    ],
    notes: row.notes,
    originalIngredients: row.originalIngredients,
    originalSteps: row.originalSteps,
  };
}
export function searchEnglishRecipes(query: string) {
  const q = normal(typeof query === 'string' ? query : '');
  const matches = ENGLISH_RECIPES.map((row) => ({
    row,
    rank:
      normal(row.title) === q
        ? 0
        : row.aliases.some((alias) => normal(alias) === q)
          ? 1
          : [row.title, ...row.aliases].some((alias) => normal(alias).includes(q))
            ? 2
            : 99,
  }))
    .filter((r) => q.length >= 2 && r.rank < 99)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 3);
  const candidates = matches.map(({ row, rank }) => ({
    ...candidate(row),
    matchType: rank === 0 ? ('exact' as const) : ('partial' as const),
    ...(rank ? { matchNote: '按已核对的中英文别名匹配；保留这份做法的中文名称和英文原题。' } : {}),
  }));
  return {
    status: candidates.length ? ('ok' as const) : ('unavailable' as const),
    candidates,
    searchUrl: 'https://en.wikibooks.org/wiki/Cookbook:Recipes',
    message: candidates.length
      ? '已找到完整中文译本；保留固定英文原文、署名、许可和翻译说明。'
      : '本批已核对的英文中文译本中没有匹配菜谱；不会把未经翻译的英文步骤用于中文排程。',
    coverage: {
      source: '英文维基教科书 · 中文译本',
      indexedEntries: ENGLISH_RECIPES.length,
      unit: '份已核对译本',
      note: '仅检索当前已翻译批次，不代表英文维基教科书的全部菜谱。',
    },
  };
}
export function fetchEnglishRecipe(url: string) {
  const identity = wikibooksSourceIdentity(url),
    row =
      identity?.language === 'en'
        ? ENGLISH_RECIPES.find(
            (r) => r.sourceTitle === identity.title && r.revision === identity.revision,
          )
        : undefined;
  return row
    ? { ...searchEnglishRecipes(row.title), candidates: [candidate(row)] }
    : {
        status: 'unavailable' as const,
        candidates: [],
        searchUrl: 'https://en.wikibooks.org/wiki/Cookbook:Recipes',
        message: '这份英文修订尚无经过核对的中文译本，请选择已翻译的做法或中文来源。',
      };
}
