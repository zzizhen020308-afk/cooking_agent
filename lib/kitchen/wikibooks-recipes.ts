import type { RecipeStep, RecipeCategory } from './catalog.ts';
import { wikibooksSourceIdentity } from './sources.ts';
import { decodeRecipeText, type RawRecipeFields } from './online-parser.ts';
import { parseIngredientQuantity } from './import-recipe.ts';
import { matchOpenRecipeNames, planOpenRecipeStep } from './open-recipes.ts';

/** Official MediaWiki API only. Bodies are read at an immutable revision, never from search snippets.
 * https://www.mediawiki.org/wiki/API:Allpages
 * https://www.mediawiki.org/wiki/API:Revisions
 * https://www.mediawiki.org/wiki/API:Parsing_wikitext */
export type WikibooksRecipeOptions = { fetcher?: typeof fetch; cache?: boolean; now?: number };
export type WikibooksRecipeCandidate = RawRecipeFields & {
  id: string;
  sourceTitle: string;
  url: string;
  retrievedAt: string;
  retrieval: 'direct';
  category: RecipeCategory;
  platform: '维基教科书';
  sourceLanguage: 'zh';
  sourceRevision: string;
  license: 'CC BY-SA 4.0';
  contentState: 'complete' | 'partial' | 'link-only';
  baseServings?: number;
  plannedSteps: RecipeStep[];
  warnings: string[];
  blockingIssues: string[];
  notes: string[];
  matchType?: 'exact' | 'partial' | 'similar';
  matchNote?: string;
};
export type WikibooksCoverage = {
  source: '维基教科书';
  indexedEntries: number;
  unit: '个食谱子页面';
  note: string;
  indexedAt: string;
};
export type WikibooksRecipeResult = {
  status: 'ok' | 'unavailable';
  candidates: WikibooksRecipeCandidate[];
  searchUrl: string;
  message: string;
  coverage?: WikibooksCoverage;
};
type IndexRow = { pageid: number; title: string };
type Cache = {
  index?: { rows: IndexRow[]; at: number; expires: number };
  texts: Map<string, { html: string; at: number }>;
};
const cacheByFetcher = new WeakMap<typeof fetch, Cache>();
const API = 'https://zh.wikibooks.org/w/api.php',
  TIMEOUT = 10000,
  INDEX_BYTES = 1000000,
  RECIPE_BYTES = 300000;
const safeTitle = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= 220 &&
  /^食[谱譜]\/[^#<>|\x00-\x1f]+$/.test(value) &&
  value.split('/').every((p) => p && p !== '.' && p !== '..');
const validRevision = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const sourceUrl = (title: string, revision: string) =>
  `https://zh.wikibooks.org/w/index.php?title=${encodeURIComponent(title)}&oldid=${revision}`;
function cacheFor(fetcher: typeof fetch) {
  let cache = cacheByFetcher.get(fetcher);
  if (!cache) {
    cache = { texts: new Map() };
    cacheByFetcher.set(fetcher, cache);
  }
  return cache;
}
function apiUrl(params: Record<string, string>) {
  const url = new URL(API);
  for (const [name, value] of Object.entries({
    format: 'json',
    formatversion: '2',
    maxlag: '5',
    ...params,
  }))
    url.searchParams.set(name, value);
  return url.href;
}
async function readApi(
  params: Record<string, string>,
  fetcher: typeof fetch,
  limit = RECIPE_BYTES,
): Promise<Record<string, unknown>> {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetcher(apiUrl(params), {
      signal: controller.signal,
      redirect: 'manual',
      headers: { Accept: 'application/json', 'User-Agent': 'Zhangshao-Recipe-Reader/1.0' },
    });
    if (
      !response.ok ||
      Number(response.headers.get('content-length') || 0) > limit ||
      !response.body
    )
      throw new Error('维基教科书读取受限。');
    const reader = response.body.getReader(),
      decoder = new TextDecoder();
    let bytes = 0,
      body = '';
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > limit) {
          await reader.cancel();
          throw new Error('维基教科书响应过长。');
        }
        body += decoder.decode(part.value, { stream: true });
      }
      body += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    const value: unknown = JSON.parse(body);
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      (value as { error?: unknown }).error
    )
      throw new Error('维基教科书 API 返回错误。');
    return value as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}
function queryOf(value: Record<string, unknown>): Record<string, unknown> {
  const query = value.query;
  if (!query || typeof query !== 'object' || Array.isArray(query))
    throw new Error('维基教科书索引格式有误。');
  return query as Record<string, unknown>;
}
function pagesOf(value: Record<string, unknown>): Record<string, unknown>[] {
  const pages = queryOf(value).pages;
  if (!pages || typeof pages !== 'object') throw new Error('维基教科书修订索引格式有误。');
  const rows = Array.isArray(pages) ? pages : Object.values(pages);
  if (rows.length > 20) throw new Error('维基教科书修订索引过长。');
  return rows.filter((r): r is Record<string, unknown> =>
    Boolean(r && typeof r === 'object' && !Array.isArray(r)),
  );
}
async function loadPrefix(prefix: '食谱/' | '食譜/', fetcher: typeof fetch): Promise<IndexRow[]> {
  const rows: IndexRow[] = [],
    seen = new Set<string>();
  let continuation: Record<string, string> = {};
  for (let page = 0; page < 20; page++) {
    const data = await readApi(
        {
          action: 'query',
          list: 'allpages',
          apprefix: prefix,
          apnamespace: '0',
          apfilterredir: 'nonredirects',
          aplimit: '500',
          ...continuation,
        },
        fetcher,
        INDEX_BYTES,
      ),
      items = queryOf(data).allpages;
    if (!Array.isArray(items) || items.length > 500) throw new Error('维基教科书索引不完整。');
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') throw new Error('维基教科书索引格式有误。');
      const r = raw as Record<string, unknown>;
      if (
        r.ns !== 0 ||
        !safeTitle(r.title) ||
        !r.title.startsWith(prefix) ||
        !validRevision(r.pageid)
      )
        throw new Error('维基教科书索引条目有误。');
      rows.push({ pageid: r.pageid as number, title: r.title });
    }
    if (data.continue === undefined) return rows;
    const next = data.continue as Record<string, unknown>;
    if (
      !next ||
      typeof next !== 'object' ||
      Array.isArray(next) ||
      typeof next.apcontinue !== 'string' ||
      next.apcontinue.length > 250 ||
      seen.has(next.apcontinue)
    )
      throw new Error('维基教科书分页索引不完整。');
    seen.add(next.apcontinue);
    continuation = { apcontinue: next.apcontinue };
    if (typeof next.continue === 'string' && next.continue.length < 100)
      continuation.continue = next.continue;
  }
  throw new Error('维基教科书索引仍有未读取分页。');
}
async function loadIndex(options: WikibooksRecipeOptions) {
  const fetcher = options.fetcher ?? fetch,
    cache = cacheFor(fetcher),
    now = options.now ?? Date.now();
  if (options.cache !== false && cache.index && cache.index.expires > now) return cache.index;
  const prefixes = await Promise.all([loadPrefix('食谱/', fetcher), loadPrefix('食譜/', fetcher)]),
    rows = [...new Map(prefixes.flat().map((row) => [row.title, row])).values()];
  if (!rows.length || rows.length > 10000) throw new Error('维基教科书索引为空或过长。');
  const index = { rows, at: now, expires: now + 3600000 };
  if (options.cache !== false) cache.index = index;
  return index;
}
function coverageFor(index: { rows: IndexRow[]; at: number }): WikibooksCoverage {
  return {
    source: '维基教科书',
    indexedEntries: index.rows.length,
    unit: '个食谱子页面',
    note: '含目录、菜系和不完整条目；子页面数量不代表全部是可生成计划的完整菜谱。',
    indexedAt: new Date(index.at).toISOString(),
  };
}
// Only matching/planning metadata is normalized. The displayed source title and instructions remain original.
const variants: Record<string, string> = Object.fromEntries(
  [
    '雞鸡',
    '樂乐',
    '紅红',
    '燒烧',
    '蝦虾',
    '魚鱼',
    '豬猪',
    '蔥葱',
    '薑姜',
    '湯汤',
    '飯饭',
    '麵面',
    '馬马',
    '鈴铃',
    '燉炖',
    '醬酱',
    '鹽盐',
    '鍋锅',
    '鮮鲜',
    '熱热',
    '燜焖',
    '鐘钟',
    '時时',
    '蓋盖',
    '醃腌',
    '製制',
    '將将',
    '淨净',
    '瀝沥',
    '攪搅',
    '乾干',
    '軟软',
    '鹹咸',
    '澱淀',
    '薯薯',
    '鴨鸭',
    '鯉鲤',
    '鱸鲈',
    '蘿萝',
    '蔔卜',
    '筍笋',
    '葉叶',
    '餃饺',
    '餅饼',
    '腸肠',
    '塊块',
    '顆颗',
    '朵朵',
    '氣气',
    '溫温',
    '開开',
    '後后',
    '頭头',
    '殼壳',
    '煉炼',
    '濃浓',
    '萬万',
    '義义',
    '絲丝',
    '麥麦',
    '豆豆',
    '凍冻',
    '彈弹',
    '餡馅',
    '蟹蟹',
    '綠绿',
    '黃黄',
    '鬆松',
    '蘆芦',
    '萵莴',
    '藍蓝',
    '鵝鹅',
    '燙烫',
    '壓压',
  ].map((pair) => [pair[0], pair[1]]),
);
function simplified(value: string) {
  return [...value]
    .map((c) => variants[c] || c)
    .join('')
    .replace(/青花菜/g, '西兰花')
    .replace(/腌渍/g, '腌制');
}
const plain = (html: string) =>
  decodeRecipeText(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' '))
    .replace(/[\t \u00a0]+/g, ' ')
    .trim();
// A later bare comma clause must name a known ingredient; short prose is not an ingredient.
const bareIngredientNames = new Set([
  '盐',
  '糖',
  '酱油',
  '油',
  '食用油',
  '米醋',
  '醋',
  '葱',
  '姜',
  '蒜',
  '大蒜',
  '料酒',
  '味醂',
  '胡椒',
  '胡椒粉',
  '花椒',
  '香油',
  '麻油',
  '蚝油',
  '蠔油',
  '淀粉',
  '水',
  '清水',
  '鸡蛋',
  '辣椒',
  '蒜末',
  '姜末',
]);
function ingredientParts(text: string): RawRecipeFields['ingredients'] {
  const value = text
    .replace(/^\s*(?:\d+[.、．)）]|[（(]\d+[)）])\s*/, '')
    .replace(/^(?:主食材|主料|配料|調味料|调味料)\s*[:：]\s*/, '')
    .trim();
  if (
    !value ||
    /^[.。…⋯·\s]+$/.test(value) ||
    /^(?:主食材|主料|配料|調味料|调味料)[：:]?$/.test(value)
  )
    return [];
  const parts = value.split(/[，,；;]/),
    result: RawRecipeFields['ingredients'] = [];
  for (const [index, raw] of parts.entries()) {
    const part = raw.trim();
    if (!part) continue;
    const quantified = part.match(
      /^(.+?)\s*((?:\d+(?:\.\d+)?(?:\/\d+)?|[一二兩两三四五六七八九十半數数幾几]+)(?:\s*(?:[-~～–—到至])\s*\d+(?:\.\d+)?)?\s*(?:小段|小塊|小块|公斤|千克|公克|毫升|毫公升|公升|克|斤|兩|两|個|个|隻|只|根|顆|颗|朵|片|瓣|支|勺|匙|杯|碗|塊|块|條|条|把|kg|ml|g|l))(?:[。\s（(].*|.*)$/i,
    );
    if (quantified) {
      result.push({ name: quantified[1].trim(), quantityText: quantified[2].replace(/\s+/g, '') });
      continue;
    }
    const vague = part.match(
      /^(.+?)\s*(適量|适量|少許|少许|些許|些许|若干|數支|数支|數顆|数颗)(?:[。\s（(].*)?$/,
    );
    if (vague) result.push({ name: vague[1].trim().replace(/\s*皆$/, ''), quantityText: vague[2] });
    else if (
      part.length <= 60 &&
      !/[。！？!?]/.test(part) &&
      (index === 0 || bareIngredientNames.has(simplified(part)))
    )
      result.push({ name: part, quantityText: '' });
  }
  return result.filter((i) => i.name.length > 0 && i.name.length <= 60);
}
function servingsFrom(text: string): { baseServings?: number; servingsText?: string } {
  const normalized = simplified(text),
    match =
      normalized.match(
        /(?:食用人数|适用人数|适合|适用|可供|份量|分量|人数|人數)[：:\s]*(\d+)\s*人(?:份)?/,
      ) || normalized.match(/(?:^|\n|\s)(\d+)\s*人份(?:[：:\s]|$)/);
  if (match) {
    const n = Number(match[1]);
    return n >= 1 && n <= 12 ? { baseServings: n, servingsText: match[0].trim() } : {};
  }
  const chinese = normalized.match(/(?:^|\n|\s)([一二兩两三四五六七八九十])人份(?:[：:\s]|$)/);
  if (chinese) {
    const n = (
      {
        一: 1,
        二: 2,
        兩: 2,
        两: 2,
        三: 3,
        四: 4,
        五: 5,
        六: 6,
        七: 7,
        八: 8,
        九: 9,
        十: 10,
      } as Record<string, number>
    )[chinese[1]];
    return { baseServings: n, servingsText: chinese[0].trim() };
  }
  return {};
}
function categoryFor(title: string, ingredients: RawRecipeFields['ingredients']): RecipeCategory {
  const name = simplified(title);
  if (/汤|羹|煲/.test(name)) return '汤羹';
  if (/饭|面|粥|粉|饼|馒|包/.test(name)) return '主食';
  if (/凉|拌|沙拉/.test(name)) return '凉菜';
  if (/虾|鱼|蟹|贝|鱿|魷/.test(name)) return '水产';
  if (/蛋|豆腐/.test(name)) return '蛋豆';
  if (/肉|鸡|鸭|排骨|牛|猪|羊|翅|肠|兔|鹅/.test(name)) return '荤菜';
  if (/豆芽|青花菜|西兰花|蔬|菜|萝卜|瓜|茄|笋|菇|木耳|椒|菌|土豆|马铃薯/.test(name)) return '蔬菜';
  return /肉|鸡|鸭|牛|猪|羊|排骨/.test(simplified(ingredients.map((i) => i.name).join(' ')))
    ? '荤菜'
    : '蔬菜';
}
/** Parse inert public HTML into source facts; no scripts, DOM execution or third-party assets. */
export function parseWikibooksRecipeHtml(
  html: string,
  sourceTitle: string,
  sourceRevision: string,
  now = Date.now(),
): WikibooksRecipeCandidate | null {
  const identity = wikibooksSourceIdentity(sourceUrl(sourceTitle, sourceRevision));
  if (
    !identity ||
    !safeTitle(sourceTitle) ||
    typeof html !== 'string' ||
    html.length > RECIPE_BYTES
  )
    return null;
  const stripped = html
    .replace(/<!--[^]*?-->/g, '')
    .replace(/<(script|style|noscript)\b[^]*?<\/\1>/gi, '')
    .replace(/<(sup)\b[^]*?<\/\1>/gi, '');
  const ingredients: RawRecipeFields['ingredients'] = [],
    steps: string[] = [],
    notes: string[] = [];
  let mode: 'none' | 'ingredients' | 'steps' | 'notes' = 'none',
    modeLevel = 7;
  for (const token of stripped.matchAll(
    /<h([1-6])\b[^>]*>([^]*?)<\/h\1>|<(p|li|tr)\b[^>]*>([^]*?)<\/\3>/gi,
  )) {
    if (token[1]) {
      const heading = simplified(plain(token[2])).replace(/[\s：:]/g, ''),
        level = Number(token[1]);
      if (/原料|食材|用料|材料|配料|调味料|佐料|主料|辅料/.test(heading)) {
        mode = 'ingredients';
        modeLevel = level;
      } else if (/做法|作法|步骤|方法|制作|前期|处理|炒制|过程|烹调|烹饪/.test(heading)) {
        mode = 'steps';
        modeLevel = level;
      } else if (/贴士|注意|提示|备注|注释|参考|图示|营养|历史|器具|工具|锅具|外部/.test(heading)) {
        mode = 'notes';
        modeLevel = level;
      } else if (level <= modeLevel) {
        mode = 'none';
        modeLevel = level;
      }
      continue;
    }
    const block = token[4],
      value = plain(block);
    if (!value) continue;
    const inline = simplified(value).replace(/[\s：:]/g, '');
    if (/^(?:食材|原料|材料|用料)$/.test(inline)) {
      mode = 'ingredients';
      modeLevel = 6;
      continue;
    }
    if (/^(?:做法|作法|制作方法|操作步骤)$/.test(inline)) {
      mode = 'steps';
      modeLevel = 6;
      continue;
    }
    if (mode === 'ingredients') {
      if (/^\s*(?:[一二兩两三四五六七八九十\d]+)\s*人份[：:\s]*$/.test(simplified(value))) continue;
      const cells =
        token[3].toLowerCase() === 'tr'
          ? [...block.matchAll(/<t[dh]\b[^>]*>([^]*?)<\/t[dh]>/gi)].map((m) => plain(m[1]))
          : [];
      if (cells.length === 2) {
        if (!/^(?:名称|名稱|食材|原料|材料|用料)$/.test(cells[0]) && cells[0])
          ingredients.push({ name: cells[0], quantityText: cells[1] });
      } else ingredients.push(...value.split('\n').flatMap(ingredientParts));
    } else if (mode === 'steps') {
      const detail = value.replace(/^\s*(?:\d+[.、．)）]|[（(]\d+[)）])\s*/, '').trim();
      if (detail) steps.push(detail);
    } else if (mode === 'notes' && notes.length < 20) notes.push(value);
  }
  if (ingredients.length > 80 || steps.length > 80) return null;
  const blockingIssues: string[] = [],
    warnings: string[] = [],
    base = servingsFrom(plain(stripped));
  if (!ingredients.length)
    blockingIssues.push('原页未取得明确用料分区，不能从简介或搜索摘录补造食材。');
  if (!steps.length)
    blockingIssues.push('原页未取得完整操作分区，请核对原页，不能从简介补造步骤。');
  if (ingredients.length > 40 || steps.length > 20)
    blockingIssues.push('原谱超过当前支持的 40 项食材或 20 个步骤，需要手动整理。');
  if (!base.baseServings)
    blockingIssues.push('原谱未明确唯一适用人数，请先审核原始用量的基准人数。');
  const unresolved = ingredients.filter(
    (i) => !parseIngredientQuantity(i.name, i.quantityText).amount,
  );
  if (ingredients.some((i) => /各|及|與|与/.test(i.name)))
    blockingIssues.push('原谱有合并记量的复合食材，需要拆分核对每项用量。');
  if (unresolved.length)
    blockingIssues.push(`原谱有 ${unresolved.length} 项用量不明确或单位不能直接换算，请先核对。`);
  const sourceText = simplified(plain(stripped)),
    methodText = simplified(steps.join('\n'));
  if (/烤箱|空气炸锅|微波炉|高压锅|压力锅|快锅|电饭煲|电饭锅|电压力锅/.test(sourceText))
    blockingIssues.push('原谱使用当前炉灶排程不支持的特殊设备，请另选做法或手动审核。');
  if (/(?:鸡|鸭|猪|肉|鱼|虾|翅)[^。；\n]{0,25}[七八九1-9]分熟/.test(methodText))
    blockingIssues.push(
      '原文含肉类未全熟的描述，必须先人工核对并补充明确熟度检查，不能直接照计时出锅。',
    );
  if (
    /排骨|鸡肉|鸭肉|猪肉/.test(sourceText) &&
    /煮沸[^。；\n]{0,30}[123一二三]\s*分钟[^。；\n]{0,15}关火/.test(methodText)
  )
    blockingIssues.push('原文肉类加热时间或关火描述需要另行核实，不能据此保证熟透。');
  let equipment: RecipeStep['equipment'] = /汤|湯/.test(sourceTitle) ? '汤锅' : '炒锅';
  const plannedSteps = steps.map((detail, index) => {
    const normalized = simplified(detail),
      step = planOpenRecipeStep(normalized, index, equipment);
    const prepOnly =
      /(?:切|剁|洗|打散|去皮|去壳)/.test(normalized) &&
      !/(?:热锅|下锅|入锅|倒入锅|翻炒|煸炒|炒至|炒香|焯|煮|蒸|焖|炖|开火|大火|小火|中火|火上|烧|加热|油热|锅中|锅内|锅里|热油)/.test(
        normalized,
      );
    if (prepOnly) {
      delete step.equipment;
      delete step.burner;
      delete step.passive;
      delete step.waitKind;
    }
    if (step.equipment) equipment = step.equipment;
    return {
      ...step,
      title: detail.split(/[，。；（(]/)[0].slice(0, 75) || `原谱第 ${index + 1} 步`,
      detail,
    };
  });
  if (plannedSteps.some((s) => s.minutes > 180) || steps.some((s) => s.length > 1200))
    blockingIssues.push('原谱有超出当前时长或步骤文字上限的操作，需要拆步审核。');
  if (plannedSteps.some((s) => s.timingBasis === 'estimated'))
    warnings.push(
      `${plannedSteps.filter((s) => s.timingBasis === 'estimated').length} 个步骤的分钟数为排程估计，原谱未给明确时长；请核对实际火候和状态。`,
    );
  warnings.push('锅具由原文操作推定，排程不验证实际熟度；请核对原文质量和现场设备。');
  const complete = ingredients.length > 0 && steps.length > 0 && !blockingIssues.length;
  return {
    id: identity.id,
    category: categoryFor(sourceTitle, ingredients),
    title: sourceTitle.replace(/^食[谱譜]\//, ''),
    sourceTitle,
    author: '维基教科书贡献者',
    ingredients,
    steps,
    ...base,
    url: sourceUrl(sourceTitle, sourceRevision),
    retrievedAt: new Date(now).toISOString(),
    retrieval: 'direct',
    platform: '维基教科书',
    sourceLanguage: 'zh',
    sourceRevision,
    license: 'CC BY-SA 4.0',
    contentState: complete
      ? 'complete'
      : ingredients.length || steps.length
        ? 'partial'
        : 'link-only',
    plannedSteps,
    warnings,
    blockingIssues,
    notes,
  };
}
async function loadRevision(
  title: string,
  revision: string,
  options: WikibooksRecipeOptions,
): Promise<WikibooksRecipeCandidate | null> {
  const fetcher = options.fetcher ?? fetch,
    cache = cacheFor(fetcher),
    key = title + '\0' + revision;
  let entry = options.cache === false ? undefined : cache.texts.get(key);
  if (!entry) {
    const data = await readApi({ action: 'parse', oldid: revision, prop: 'text|revid' }, fetcher),
      parsed = data.parse as Record<string, unknown> | undefined;
    if (!parsed || parsed.title !== title || String(parsed.revid) !== revision)
      throw new Error('菜谱标题与固定修订不对应。');
    const html =
      typeof parsed.text === 'string'
        ? parsed.text
        : parsed.text && typeof parsed.text === 'object'
          ? (parsed.text as { '*'?: unknown })['*']
          : undefined;
    if (typeof html !== 'string') throw new Error('维基教科书没有返回完整正文。');
    entry = { html, at: options.now ?? Date.now() };
    if (options.cache !== false) {
      if (cache.texts.size >= 100) cache.texts.delete(cache.texts.keys().next().value!);
      cache.texts.set(key, entry);
    }
  }
  return parseWikibooksRecipeHtml(entry.html, title, revision, entry.at);
}
function titleMatches(rows: IndexRow[], query: string) {
  const byPath = new Map(
    rows.map((r, index) => [
      `dishes/wiki/${index}/${simplified(r.title.replace(/^食[谱譜]\//, ''))}.md`,
      r,
    ]),
  );
  return matchOpenRecipeNames([...byPath.keys()], simplified(query)).map((match) => {
    const row = byPath.get(match.path)!;
    const name = row.title.replace(/^食[谱譜]\//, ''),
      exact = name === query;
    return {
      row,
      matchType: exact
        ? ('exact' as const)
        : match.matchType === 'similar'
          ? ('similar' as const)
          : ('partial' as const),
      matchNote: exact
        ? undefined
        : match.matchNote?.replace(match.name, name) ||
          '按繁简或常用食材别名匹配，原谱名称与用料保持不变。',
    };
  });
}
export async function fetchWikibooksRecipe(
  value: string,
  options: WikibooksRecipeOptions = {},
): Promise<WikibooksRecipeResult> {
  const identity = wikibooksSourceIdentity(value),
    searchUrl = 'https://zh.wikibooks.org/wiki/' + encodeURIComponent('食譜');
  if (!identity || !safeTitle(identity.title) || !value.startsWith('https://zh.wikibooks.org/'))
    return {
      status: 'unavailable',
      candidates: [],
      searchUrl,
      message: '仅支持维基教科书中文食谱的标题与固定修订链接。',
    };
  try {
    const candidate = await loadRevision(identity.title, identity.revision, options);
    if (!candidate) throw new Error('未识别正文');
    return {
      status: 'ok',
      candidates: [candidate],
      searchUrl: candidate.url,
      message:
        candidate.contentState === 'complete'
          ? '已读取维基教科书完整固定修订，用量和操作保留来源；排程估时会单独标明。'
          : '已读取维基教科书固定修订，但人数、用量或操作仍需补充审核，暂不能直接生成完整计划。',
    };
  } catch {
    return {
      status: 'unavailable',
      candidates: [],
      searchUrl,
      message: '维基教科书正文暂时无法读取，或标题与修订不对应；不会使用缺失内容编造菜谱。',
    };
  }
}
export async function searchWikibooksRecipes(
  query: string,
  options: WikibooksRecipeOptions = {},
): Promise<WikibooksRecipeResult> {
  const q = typeof query === 'string' ? query.normalize('NFKC').trim() : '',
    searchUrl = 'https://zh.wikibooks.org/w/index.php?search=' + encodeURIComponent(q);
  if (q.length < 2 || q.length > 40 || /[<>|\x00-\x1f]|https?:\/\//i.test(q))
    return { status: 'unavailable', candidates: [], searchUrl, message: '请输入 2–40 字的菜名。' };
  try {
    const fetcher = options.fetcher ?? fetch;
    const [index, converted] = await Promise.all([
      loadIndex(options),
      readApi(
        {
          action: 'query',
          titles: '食谱/' + q + '|食譜/' + q,
          converttitles: '1',
          prop: 'revisions',
          rvprop: 'ids',
        },
        fetcher,
      )
        .then(pagesOf)
        .catch(() => []),
    ]);
    const coverage = coverageFor(index),
      revisions = new Map<string, string>(),
      exactRows: IndexRow[] = [];
    for (const page of converted) {
      const revision = Array.isArray(page.revisions)
        ? (page.revisions[0] as Record<string, unknown> | undefined)
        : undefined;
      if (
        safeTitle(page.title) &&
        validRevision(page.pageid) &&
        revision &&
        validRevision(revision.revid) &&
        !page.missing &&
        !page.redirect
      ) {
        revisions.set(page.title, String(revision.revid));
        exactRows.push({ title: page.title, pageid: page.pageid as number });
      }
    }
    const matches = [
      ...exactRows.map((row) => ({
        row,
        matchType:
          row.title.replace(/^食[谱譜]\//, '') === q ? ('exact' as const) : ('partial' as const),
        matchNote:
          row.title.replace(/^食[谱譜]\//, '') === q
            ? undefined
            : '由原站繁简标题转换定位，原谱标题与用料保持不变。',
      })),
      ...titleMatches(index.rows, q),
    ]
      .filter((row, i, all) => all.findIndex((x) => x.row.title === row.row.title) === i)
      .slice(0, 3);
    const missing = matches.filter((m) => !revisions.has(m.row.title));
    if (missing.length) {
      const pages = pagesOf(
        await readApi(
          {
            action: 'query',
            titles: missing.map((m) => m.row.title).join('|'),
            prop: 'revisions',
            rvprop: 'ids',
          },
          fetcher,
        ),
      );
      for (const page of pages) {
        const r = Array.isArray(page.revisions)
          ? (page.revisions[0] as Record<string, unknown> | undefined)
          : undefined;
        if (safeTitle(page.title) && r && validRevision(r.revid) && !page.missing && !page.redirect)
          revisions.set(page.title, String(r.revid));
      }
    }
    const settled = await Promise.allSettled(
      matches.map(async (match) => {
        const revision = revisions.get(match.row.title);
        if (!revision) return null;
        const candidate = await loadRevision(match.row.title, revision, options);
        return candidate
          ? {
              ...candidate,
              matchType: match.matchType,
              ...(match.matchNote ? { matchNote: match.matchNote } : {}),
            }
          : null;
      }),
    );
    const candidates = settled.flatMap((r) =>
      r.status === 'fulfilled' && r.value ? [r.value] : [],
    );
    return {
      status: candidates.length ? 'ok' : 'unavailable',
      candidates,
      searchUrl,
      coverage,
      message: candidates.length
        ? '已检索维基教科书食谱子页并读取固定修订正文。缺少人数、精确用量或不支持的设备会明确提示审核，不会静默补造。'
        : '当前维基教科书目录未找到可读取的对应菜谱；目录还包含菜系和不完整页，并非这道菜不存在。',
    };
  } catch {
    return {
      status: 'unavailable',
      candidates: [],
      searchUrl,
      message: '维基教科书完整目录或正文暂时无法读取，请稍后重试；不会把未读完的分页当完整覆盖。',
    };
  }
}
