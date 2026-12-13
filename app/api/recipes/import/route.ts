import { fetchXiachufangRecipe } from '@/lib/kitchen/online-search';
import { recipeApiGate, recipeApiInput, json } from '@/lib/kitchen/search-api';
import { fetchOpenRecipe } from '@/lib/kitchen/open-recipes';
import { normalizeHowToCookRecipeUrl, wikibooksSourceIdentity } from '@/lib/kitchen/sources';
import { fetchWikibooksRecipe } from '@/lib/kitchen/wikibooks-recipes';
import { fetchEnglishRecipe } from '@/lib/kitchen/english-recipes';

export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  const denied = recipeApiGate(request);
  if (denied) return denied;
  try {
    const { url } = await recipeApiInput(request);
    if (typeof url !== 'string' || url.length > 1000)
      return json({ message: '请填写支持的菜谱原页地址。' }, 400);
    const wiki = wikibooksSourceIdentity(url);
    return json(
      normalizeHowToCookRecipeUrl(url)
        ? await fetchOpenRecipe(url)
        : wiki?.language === 'en'
          ? fetchEnglishRecipe(url)
          : wiki
            ? await fetchWikibooksRecipe(url)
            : await fetchXiachufangRecipe(url),
    );
  } catch {
    return json({ message: '原页暂时无法读取，可以打开原文后手动整理。' }, 400);
  }
}
