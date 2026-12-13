import { RECIPE_CATEGORIES, type RecipeStep, type RecipeCategory } from './catalog.ts';
import {
  parseIngredientQuantity,
  recipeSourceUrl,
  type DraftRecipe,
  type DraftStep,
} from './import-recipe.ts';
import { plannedStepsMatchSource, type PlannedSourceStep } from './step-merge.ts';
import {
  howToCookSourceIdentity,
  wikibooksSourceIdentity,
  type RecipePlatform,
  type RecipeLicense,
} from './sources.ts';

export type SourceRecipeCandidate = {
  id: string;
  title: string;
  url: string;
  author?: string;
  ingredients: { name: string; quantityText: string }[];
  steps: string[];
  retrievedAt: string;
  servingsText?: string;
  retrieval: 'direct' | 'search-index' | 'pasted';
  contentState?: 'link-only' | 'partial' | 'complete';
  platform?: RecipePlatform;
  license?: RecipeLicense;
  snapshot?: string;
  sourceRevision?: string;
  sourceLanguage?: 'zh' | 'en';
  translation?: string;
  sourceTitle?: string;
  category?: RecipeCategory;
  baseServings?: number;
  plannedSteps?: PlannedSourceStep[];
  warnings?: string[];
  blockingIssues?: string[];
  notes?: string[];
  matchType?: 'exact' | 'partial' | 'similar';
  matchNote?: string;
};

function categoryFor(candidate: SourceRecipeCandidate): RecipeCategory {
  if (candidate.category && RECIPE_CATEGORIES.includes(candidate.category))
    return candidate.category;
  const path = decodeURIComponent(candidate.url);
  if (path.includes('/soup/')) return '汤羹';
  if (path.includes('/staple/')) return '主食';
  if (path.includes('/aquatic/')) return '水产';
  if (path.includes('/vegetable_dish/')) return '蔬菜';
  if (path.includes('/salad/')) return '凉菜';
  return /蛋|豆腐/.test(candidate.title) ? '蛋豆' : '荤菜';
}
/** Reuse is granted by a known source identity and its bound license, not a free-form license claim. */
export function isReusableSourceCandidate(candidate: SourceRecipeCandidate): boolean {
  if (
    candidate.sourceLanguage === 'en' &&
    (!candidate.translation?.trim() || candidate.translation.length > 1000)
  )
    return false;
  if (candidate.platform === 'HowToCook') {
    const identity = howToCookSourceIdentity(candidate.url);
    return (
      candidate.license === 'Unlicense' &&
      Boolean(identity && identity.snapshot === candidate.snapshot)
    );
  }
  if (candidate.platform === '维基教科书') {
    const identity = wikibooksSourceIdentity(candidate.url);
    return (
      candidate.license === 'CC BY-SA 4.0' &&
      candidate.snapshot === undefined &&
      Boolean(
        identity &&
        identity.revision === candidate.sourceRevision &&
        identity.language === candidate.sourceLanguage &&
        (identity.language !== 'en' || candidate.translation?.trim()),
      )
    );
  }
  return false;
}
function draftStep(step: RecipeStep, index: number): DraftStep {
  return {
    title: step.title || `第 ${index + 1} 步`,
    detail: step.detail,
    minutes: String(step.minutes),
    equipment: step.burner ? step.equipment || 'none' : 'none',
    mode: step.passive ? step.waitKind || '炖煮' : 'active',
    timingBasis: step.timingBasis,
  };
}
/** Keep factual source quantities and text; estimates are explicit planning metadata. */
export function sourceDraftFromCandidate(
  candidate: SourceRecipeCandidate,
  requestedTitle?: string,
): { draft: DraftRecipe; issues: string[]; warnings: string[] } {
  const permitted = isReusableSourceCandidate(candidate);
  const issues = [...(candidate.blockingIssues || [])],
    warnings = [
      ...(candidate.warnings || []).filter((w) => !/排程估计|原谱.*人数|未注明.*人数/.test(w)),
    ];
  const sourceServings =
    typeof candidate.baseServings === 'number' && candidate.baseServings >= 1
      ? candidate.baseServings
      : 2;
  const ingredients = candidate.ingredients.map((i) =>
    parseIngredientQuantity(i.name, i.quantityText, sourceServings),
  );
  const optionalItems = ingredients
    .filter((i) => i.amount && /可选/.test(i.originalQuantity || ''))
    .map((i) => i.name);
  if (optionalItems.length)
    warnings.push(`${optionalItems.join('、')}在原文中标为可选，已计入清单；不需要可以删掉。`);
  const ranged = ingredients.filter((i) => i.fromRange).map((i) => i.name);
  if (ranged.length)
    warnings.push(
      `${ranged.join('、')}的原文用量是范围，已按上限计入清单；可在“修改用量与步骤”中调整。`,
    );
  if (!ingredients.length) issues.push('没有取得完整用料，不能直接使用。');
  if (ingredients.length > 40) issues.push('食材超过当前支持的 40 项。');
  for (const item of ingredients)
    if (!item.amount)
      issues.push(
        `“${item.name}”的原文用量“${item.originalQuantity || '未注明'}”需要补齐，不能自动换算。`,
      );
  const planned = candidate.plannedSteps || [];
  if (!permitted) issues.push('此来源需要手动整理和核对步骤，不能直接保留全文生成计划。');
  if (!candidate.steps.length || (permitted ? planned.length : candidate.steps.length) > 20)
    issues.push('缺少操作步骤，或步骤超过当前支持的 20 个。');
  // Steps may merge several source lines, but together they must reproduce every line, in order.
  if (permitted && !plannedStepsMatchSource(candidate.steps, planned))
    issues.push('原谱步骤与排程步骤内容或数量不一致，需要核对。');
  if (
    /烤箱|微波炉|空气炸锅|高压锅|电压力锅|压力锅|电饭煲|\b(?:oven|microwave|air fryer|pressure cooker|rice cooker)\b/i.test(
      candidate.steps.join(' '),
    )
  )
    issues.push('当前排程暂不支持这份做法使用的特殊加热设备，请另选做法。');
  if (
    planned.some(
      (s) =>
        !Number.isInteger(s.minutes) ||
        s.minutes < 1 ||
        s.minutes > 180 ||
        !['source', 'estimated'].includes(s.timingBasis || '') ||
        (s.burner && !s.equipment),
    )
  )
    issues.push('有步骤的参考时间或锅具尚未确定。');
  const knownServings =
    typeof candidate.baseServings === 'number' &&
    Number.isInteger(candidate.baseServings) &&
    candidate.baseServings >= 1 &&
    candidate.baseServings <= 12;
  const servings = knownServings ? candidate.baseServings! : 2;
  if (!knownServings)
    warnings.push(
      '原谱人数未注明，先按 2 人基准估算，可在“修改用量与步骤”中调整；这不是原谱声明的人数。',
    );
  if (!knownServings && candidate.platform === '维基教科书')
    issues.push('这份来源没有明确适用人数，请核对人数后再生成计划。');
  const estimated = planned.filter((s) => s.timingBasis === 'estimated').length;
  if (estimated)
    warnings.push(
      `${estimated} 步的耗时为排程估计，原谱没有明确分钟数；计时结束仍需按实际状态检查。`,
    );
  if (
    candidate.steps.some((s) => /可选|可撒|可加入|可根据/.test(s)) ||
    candidate.notes?.some((s) => /可选|可撒|可加入/.test(s))
  )
    warnings.push('可选配料未计入定量清单；想添加时请修改用量补齐。');
  const similar = candidate.matchType === 'similar',
    keepSourceName = similar || candidate.platform === '维基教科书',
    requested = requestedTitle?.trim();
  const alias =
    keepSourceName && requested && requested !== candidate.title
      ? requested.slice(0, 60)
      : undefined;
  const matchNote =
    candidate.matchNote ||
    (candidate.platform === '维基教科书' && alias
      ? `所搜名称“${alias}”对应本次选择的“${candidate.title}”，正式菜名保留来源或已核对的中文译名。`
      : undefined);
  const draft: DraftRecipe = {
    title: (keepSourceName ? candidate.title : requested || candidate.title).slice(0, 60),
    ...(alias ? { requestedAlias: alias } : {}),
    ...(keepSourceName && matchNote ? { matchNote } : {}),
    url: recipeSourceUrl(candidate.url) || '',
    author: candidate.author || '',
    sourceTitle: candidate.sourceTitle || candidate.title,
    retrievedAt: candidate.retrievedAt,
    retrieval: candidate.retrieval,
    ...(candidate.sourceLanguage ? { sourceLanguage: candidate.sourceLanguage } : {}),
    ...(candidate.translation ? { translation: candidate.translation } : {}),
    baseServings: String(servings),
    servingsBasis: knownServings ? 'source' : 'assumed',
    category: categoryFor(candidate),
    ingredients,
    steps: permitted
      ? planned.map(draftStep)
      : candidate.steps.map((_, i) => ({
          title: `第 ${i + 1} 步`,
          detail: '',
          minutes: '',
          equipment: 'none',
          mode: 'active',
        })),
    sourceMode: permitted ? 'source' : 'manual',
    confirmed: false,
  };
  return { draft, issues: [...new Set(issues)], warnings: [...new Set(warnings)] };
}
