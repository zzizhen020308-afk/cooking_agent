import { searchOpenRecipes } from './open-recipes.ts';
import { searchWikibooksRecipes } from './wikibooks-recipes.ts';
import { searchEnglishRecipes } from './english-recipes.ts';
import type { SourceRecipeCandidate } from './source-draft.ts';

export type RecipeCoverage = { source: string; indexedEntries: number; unit: string; note: string };
export async function searchCompleteRecipes(query: string) {
  const settled = await Promise.allSettled([
    searchOpenRecipes(query),
    searchWikibooksRecipes(query),
    Promise.resolve(searchEnglishRecipes(query)),
  ]);
  const [hoc, wiki, en] = settled.map((r) => (r.status === 'fulfilled' ? r.value : null));
  const candidates = settled.flatMap<SourceRecipeCandidate>((r) =>
    r.status === 'fulfilled' ? r.value.candidates : [],
  );
  const rank = (candidate: SourceRecipeCandidate) =>
    candidate.matchType === 'exact' ? 0 : candidate.matchType === 'similar' ? 2 : 1;
  candidates.sort((a, b) => rank(a) - rank(b));
  const coverages: RecipeCoverage[] = [];
  if (hoc && 'indexStats' in hoc && hoc.indexStats)
    coverages.push({
      source: 'HowToCook',
      indexedEntries: hoc.indexStats.nonTemplateRecipeFiles,
      unit: '份配方',
      note: '含主食、饮品、酱料等；不是全部都可直接生成计划。',
    });
  if (wiki && 'coverage' in wiki && wiki.coverage) coverages.push(wiki.coverage);
  if (en && 'coverage' in en && en.coverage) coverages.push(en.coverage);
  const unique = [...new Map(candidates.map((c) => [c.url, c])).values()].slice(0, 6);
  const failureNotes = settled.flatMap((r, i) =>
    r.status === 'rejected' ||
    (r.status === 'fulfilled' &&
      r.value.status !== 'ok' &&
      r.value.candidates.length === 0 &&
      /暂时|超时|失败|不可用/.test(r.value.message))
      ? [['HowToCook', '中文维基教科书', '英文中文译本'][i] + '暂未返回可用结果']
      : [],
  );
  return {
    status: unique.length ? ('ok' as const) : ('unavailable' as const),
    candidates: unique,
    searchUrl: 'https://zh.wikibooks.org/wiki/食譜',
    coverages,
    message:
      (unique.length
        ? '已检索多个完整菜谱来源；每份做法保留原页、版本、许可和用量审核。'
        : '当前来源没有返回可用的匹配做法；可以尝试别名或选择其他来源。') +
      (failureNotes.length ? '（' + failureNotes.join('；') + '）' : ''),
  };
}
