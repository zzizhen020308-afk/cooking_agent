import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseWikibooksRecipeHtml,
  searchWikibooksRecipes,
  fetchWikibooksRecipe,
} from '../lib/kitchen/wikibooks-recipes.ts';
import { sourceDraftFromCandidate } from '../lib/kitchen/source-draft.ts';
const title = '食譜/炒豆芽',
  rev = '182215';
const url = `https://zh.wikibooks.org/w/index.php?title=${encodeURIComponent(title)}&oldid=${rev}`;
// Minimal factual fixture for heading/table parsing; source descriptions are not generated as a replacement recipe.
const html =
  '<div><h2>做法</h2><h3>原料</h3><p>1. 主食材：有機綠豆芽400公克。選取新鮮豆芽。</p><ul><li>火腿50公克，切成細絲。</li><li>新鮮韭菜50公克，切段。</li><li>初榨橄欖油20毫升。</li><li>鹽3公克。</li></ul><h3>前期處理</h3><p>1. 將豆芽洗淨，瀝乾。</p><p>2. 火腿切成細絲，韭菜切段備用。</p><h3>炒製過程</h3><p>1. 熱鍋，倒入油。</p><p>2. 加入食材翻炒至熟。</p></div>';
const completeHtml =
  '<h2>食材</h2><p>兩人份：</p><table><tr><th>食材</th><th>用量</th></tr><tr><td>豆芽</td><td>400公克</td></tr><tr><td>鹽</td><td>3公克</td></tr></table><h2>作法</h2><ol><li>洗淨豆芽，瀝乾。</li><li>熱鍋加油，放入豆芽翻炒3分鐘，檢查熟度後調味。</li></ol>';
const mock = (impl: (url: URL, init?: RequestInit) => Response | Promise<Response>) =>
  (async (input: RequestInfo | URL, init?: RequestInit) =>
    impl(new URL(String(input)), init)) as typeof fetch;
const pages = (rows: unknown[]) => ({ batchcomplete: true, query: { pages: rows } });
const page = (sourceTitle = title, revid = Number(rev)) => ({
  pageid: 33826,
  ns: 0,
  title: sourceTitle,
  revisions: [{ revid }],
});
function upstream(
  options: { parseHtml?: string; wrongTitle?: boolean; continuation?: boolean } = {},
) {
  return mock((u, init) => {
    assert.equal(u.origin, 'https://zh.wikibooks.org');
    assert.equal(u.pathname, '/w/api.php');
    assert.equal(init?.redirect, 'manual');
    assert.ok(init?.signal);
    assert.equal((init?.headers as Record<string, string>).Accept, 'application/json');
    if (u.searchParams.get('list') === 'allpages') {
      const prefix = u.searchParams.get('apprefix');
      if (prefix === '食谱/')
        return Response.json({
          batchcomplete: true,
          query: { allpages: [{ pageid: 20, ns: 0, title: '食谱/目录' }] },
        });
      if (options.continuation && !u.searchParams.has('apcontinue'))
        return Response.json({
          continue: { continue: '-||', apcontinue: '食譜/炒豆芽' },
          query: { allpages: [{ pageid: 10, ns: 0, title: '食譜/可樂雞翅' }] },
        });
      return Response.json({
        batchcomplete: true,
        query: { allpages: [{ pageid: 33826, ns: 0, title }] },
      });
    }
    if (u.searchParams.get('action') === 'parse') {
      assert.equal(u.searchParams.get('oldid'), rev);
      return Response.json({
        parse: {
          title: options.wrongTitle ? '食譜/其他' : title,
          pageid: 33826,
          revid: Number(rev),
          text: options.parseHtml || html,
        },
      });
    }
    return Response.json(pages([page()]));
  });
}
test('nested wiki source sections retain exact ingredient quantities and full preparation plus cooking operations', () => {
  const c = parseWikibooksRecipeHtml(html, title, rev, 0)!;
  assert.equal(c.title, '炒豆芽');
  assert.equal(c.sourceTitle, title);
  assert.equal(c.category, '蔬菜');
  assert.equal(c.sourceRevision, rev);
  assert.equal(c.sourceLanguage, 'zh');
  assert.equal(c.platform, '维基教科书');
  assert.equal(c.license, 'CC BY-SA 4.0');
  assert.equal(c.author, '维基教科书贡献者');
  assert.equal(c.retrievedAt, '1970-01-01T00:00:00.000Z');
  assert.equal(c.url, url);
  assert.deepEqual(c.ingredients, [
    { name: '有機綠豆芽', quantityText: '400公克' },
    { name: '火腿', quantityText: '50公克' },
    { name: '新鮮韭菜', quantityText: '50公克' },
    { name: '初榨橄欖油', quantityText: '20毫升' },
    { name: '鹽', quantityText: '3公克' },
  ]);
  assert.equal(c.steps.length, 4);
  assert.equal(c.plannedSteps[1].burner, undefined);
  assert.equal(c.plannedSteps[2].burner, true);
  assert.ok(c.plannedSteps.every((s) => s.timingBasis === 'estimated'));
  assert.ok(c.blockingIssues.some((s) => s.includes('人数')));
  assert.equal(c.contentState, 'partial');
});
test('real 炒豆芽 descriptions after quantities do not become pseudo ingredients', () => {
  // Descriptive clauses are from the fixed source revision 182215.
  const source = html.replace(
    '<li>初榨橄欖油20毫升。</li>',
    '<li>初榨橄欖油20毫升，相比普通食用油，橄欖油富含單不飽和脂肪酸，且具有獨特的清香，能提升菜品的風味。</li><li>白胡椒粉1公克，微微提辣，增添風味層次，但不過分突出辣味。</li>',
  );
  const c = parseWikibooksRecipeHtml(source, title, rev)!;
  assert.deepEqual(
    c.ingredients.map((i) => i.name),
    ['有機綠豆芽', '火腿', '新鮮韭菜', '初榨橄欖油', '白胡椒粉', '鹽'],
  );
  assert.ok(
    !c.ingredients.some(
      (i) => i.name.includes('清香') || i.name.includes('提辣') || i.name.includes('風味'),
    ),
  );
  assert.deepEqual(
    c.ingredients.find((i) => i.name === '初榨橄欖油'),
    { name: '初榨橄欖油', quantityText: '20毫升' },
  );
  const named = parseWikibooksRecipeHtml(
    '<h2>材料</h2><p>醬油，鹽皆些許</p><p>食用油20毫升，鹽</p><h2>作法</h2><p>依原文操作。</p>',
    title,
    rev,
  )!;
  assert.deepEqual(named.ingredients, [
    { name: '醬油', quantityText: '' },
    { name: '鹽', quantityText: '些許' },
    { name: '食用油', quantityText: '20毫升' },
    { name: '鹽', quantityText: '' },
  ]);
});
test('traditional source portions and table ingredients can become a complete draft without inventing amounts', () => {
  const c = parseWikibooksRecipeHtml(completeHtml, title, rev)!;
  assert.equal(c.baseServings, 2);
  assert.equal(c.contentState, 'complete');
  assert.equal(c.ingredients.length, 2);
  assert.equal(c.plannedSteps[1].minutes, 3);
  assert.equal(c.plannedSteps[1].timingBasis, 'source');
  assert.equal(c.blockingIssues.length, 0);
  const review = sourceDraftFromCandidate(c);
  assert.equal(review.issues.length, 0);
  assert.equal(review.draft.sourceMode, 'source');
  assert.equal(review.draft.ingredients[0].amount, '400');
  assert.equal(review.draft.steps[1].detail, c.steps[1]);
  const noPortions = parseWikibooksRecipeHtml(
    completeHtml.replace('兩人份：', '2–3人份：'),
    title,
    rev,
  )!;
  assert.equal(noPortions.baseServings, undefined);
  assert.equal(noPortions.contentState, 'partial');
});
test('compound ingredient lists preserve each fact and vague quantities remain review blockers', () => {
  const c = parseWikibooksRecipeHtml(
    '<h2>食材</h2><p>蔥1小段，薑1小塊，蒜2瓣，分別切成絲和片。</p><li>水發香菇3朵，切絲。</li><li>橄欖油 適量</li><li>⋯⋯</li><h2>做法</h2><li>處理食材。</li>',
    title,
    rev,
  )!;
  const compound = parseWikibooksRecipeHtml(
    '<h2>材料</h2><p>醬油，鹽 皆些許</p><h2>作法</h2><p>依原文操作。</p>',
    title,
    rev,
  )!;
  assert.deepEqual(compound.ingredients, [
    { name: '醬油', quantityText: '' },
    { name: '鹽', quantityText: '些許' },
  ]);
  assert.deepEqual(c.ingredients, [
    { name: '蔥', quantityText: '1小段' },
    { name: '薑', quantityText: '1小塊' },
    { name: '蒜', quantityText: '2瓣' },
    { name: '水發香菇', quantityText: '3朵' },
    { name: '橄欖油', quantityText: '適量' },
  ]);
  assert.ok(c.blockingIssues.some((s) => s.includes('用量')));
  assert.equal(c.contentState, 'partial');
});
test('special equipment, undercooked meat and descriptions without full sections never become automatic plans', () => {
  const unsafe = parseWikibooksRecipeHtml(
    completeHtml.replace('檢查熟度後調味', '雞翅九分熟即可起鍋').replace('熱鍋', '高壓鍋'),
    title,
    rev,
  )!;
  assert.ok(unsafe.blockingIssues.some((s) => s.includes('特殊设备')));
  assert.ok(unsafe.blockingIssues.some((s) => s.includes('未全熟')));
  assert.equal(unsafe.contentState, 'partial');
  const link = parseWikibooksRecipeHtml('<p>這是一道好吃的菜。</p>', title, rev)!;
  assert.equal(link.ingredients.length, 0);
  assert.equal(link.steps.length, 0);
  assert.equal(link.contentState, 'link-only');
  const inert = parseWikibooksRecipeHtml(
    completeHtml + '<script><h2>食材</h2><li>fake 500g</li></script><!-- <li>fake2 800g</li> -->',
    title,
    rev,
  )!;
  assert.equal(inert.ingredients.length, 2);
});
test('runtime coverage is counted from both complete allpages prefixes and consumes continuation pages', async () => {
  const calls: URL[] = [],
    real = upstream({ continuation: true }),
    fetcher = mock((u, init) => {
      calls.push(u);
      return real(u, init);
    });
  const result = await searchWikibooksRecipes('炒豆芽', { fetcher, cache: false, now: 0 });
  assert.equal(result.status, 'ok');
  assert.equal(result.coverage?.indexedEntries, 3);
  assert.equal(result.coverage?.source, '维基教科书');
  assert.match(result.coverage?.note || '', /不完整/);
  assert.equal(result.coverage?.indexedAt, '1970-01-01T00:00:00.000Z');
  assert.ok(calls.some((u) => u.searchParams.has('apcontinue')));
  assert.equal(result.candidates[0].sourceRevision, rev);
  assert.equal(result.candidates[0].matchType, 'exact');
  assert.ok(
    calls.some(
      (u) => u.searchParams.get('action') === 'parse' && u.searchParams.get('oldid') === rev,
    ),
  );
});
test('official converttitles resolves simplified requests to a traditional canonical title without changing the source', async () => {
  const sourceTitle = '食譜/可樂雞翅',
    fetcher = mock((u) => {
      if (u.searchParams.get('list') === 'allpages')
        return Response.json({
          batchcomplete: true,
          query: {
            allpages:
              u.searchParams.get('apprefix') === '食譜/'
                ? [{ pageid: 30780, ns: 0, title: sourceTitle }]
                : [],
          },
        });
      if (u.searchParams.get('action') === 'parse')
        return Response.json({ parse: { title: sourceTitle, revid: 138356, text: completeHtml } });
      assert.equal(u.searchParams.get('converttitles'), '1');
      assert.match(u.searchParams.get('titles') || '', /可乐鸡翅/);
      return Response.json(pages([page(sourceTitle, 138356)]));
    });
  const result = await searchWikibooksRecipes('可乐鸡翅', { fetcher, cache: false });
  assert.equal(result.status, 'ok');
  assert.equal(result.candidates[0].title, '可樂雞翅');
  assert.equal(result.candidates[0].sourceTitle, sourceTitle);
  assert.equal(result.candidates[0].matchType, 'partial');
  assert.match(result.candidates[0].matchNote || '', /繁简/);
});
test('immutable recipe bodies keep the original retrieval time across cached reads', async () => {
  let calls = 0;
  const real = upstream({ parseHtml: completeHtml }),
    fetcher = mock((u, init) => {
      calls++;
      return real(u, init);
    });
  const first = await fetchWikibooksRecipe(url, { fetcher, now: 100 }),
    second = await fetchWikibooksRecipe(url, { fetcher, now: 200 });
  assert.equal(first.status, 'ok');
  assert.equal(calls, 1);
  assert.equal(second.candidates[0].retrievedAt, first.candidates[0].retrievedAt);
});
test('fixed revision URL identity is checked against the actual API page and invalid origins make no requests', async () => {
  let calls = 0;
  const fetcher = mock(() => {
    calls++;
    return Response.json({ parse: { title, revid: Number(rev), text: html } });
  });
  for (const bad of [
    url.replace('https:', 'http:'),
    url.replace('zh.wikibooks.org', 'evil.test'),
    url.replace('zh.wikibooks.org', 'zh.wikibooks.org.evil.test'),
    url.replace('https://', 'https://name@'),
    url + '&action=raw',
    url + '#section',
    url.replace('/w/index.php', '/wiki/食譜/炒豆芽'),
    url.replace('zh.wikibooks.org', 'en.wikibooks.org'),
  ])
    assert.equal((await fetchWikibooksRecipe(bad, { fetcher })).status, 'unavailable', bad);
  assert.equal(calls, 0);
  assert.equal(
    (await fetchWikibooksRecipe(url, { fetcher: upstream({ wrongTitle: true }), cache: false }))
      .status,
    'unavailable',
  );
  const wrong = mock(() => Response.json({ parse: { title, revid: 2, text: html } }));
  assert.equal((await fetchWikibooksRecipe(url, { fetcher: wrong })).status, 'unavailable');
});
test('unbounded responses, redirects, malformed JSON and incomplete pagination fail closed', async () => {
  for (const fetcher of [
    mock(
      () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.test' } }),
    ),
    mock(() => new Response('x'.repeat(300001))),
    mock(() => new Response('not json')),
    mock(() => Response.json({ error: { code: 'maxlag' } })),
  ]) {
    const r = await fetchWikibooksRecipe(url, { fetcher, cache: false });
    assert.equal(r.status, 'unavailable');
    assert.equal(r.candidates.length, 0);
  }
  const loop = mock((u) =>
    u.searchParams.get('list') === 'allpages'
      ? Response.json({ continue: { apcontinue: 'same' }, query: { allpages: [] } })
      : Response.json(pages([])),
  );
  const incomplete = await searchWikibooksRecipes('炒豆芽', { fetcher: loop, cache: false });
  assert.equal(incomplete.status, 'unavailable');
  assert.equal(incomplete.coverage, undefined);
  assert.match(incomplete.message, /未读完/);
});
test('search query validation precedes networking and a complete empty match still reports actual coverage', async () => {
  let calls = 0;
  const fetcher = mock((u) => {
    calls++;
    if (u.searchParams.get('list') === 'allpages')
      return Response.json({
        query: {
          allpages:
            u.searchParams.get('apprefix') === '食谱/'
              ? [{ pageid: 12, ns: 0, title: '食谱/目录' }]
              : [],
        },
      });
    return Response.json(pages([]));
  });
  for (const q of ['', 'a', 'x'.repeat(41), 'https://other.test', 'a\nb', 'x|y'])
    assert.equal((await searchWikibooksRecipes(q, { fetcher })).status, 'unavailable');
  assert.equal(calls, 0);
  const r = await searchWikibooksRecipes('炒豆芽', { fetcher, cache: false });
  assert.equal(r.status, 'unavailable');
  assert.equal(r.coverage?.indexedEntries, 1);
  assert.equal(r.candidates.length, 0);
  assert.match(r.message, /并非这道菜不存在/);
});
