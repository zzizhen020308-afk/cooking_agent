import { DEFAULT_VARIANT_NAMES, VARIANT_RECIPES } from './variants.ts';
import { LIBRARY_RECIPES } from './library.ts';
import { WEB_RECIPES } from './web-recipes.ts';
/** Two-person edited recipes. References and adaptation notes are recorded in sources.ts. */
export type Ingredient = {
  id: string;
  name: string;
  unit: 'g' | 'ml' | '个';
  category: '生鲜' | '调味';
  icon: string;
};
export type Requirement = { id: string; amount: number };
export type RecipeStep = {
  title: string;
  detail: string;
  minutes: number;
  timingBasis?: 'source' | 'estimated';
  passive?: boolean;
  waitKind?: '炖煮' | '蒸制' | '泡发' | '腌制';
  burner?: boolean;
  equipment?: '汤锅' | '炖锅' | '炒锅' | '蒸锅';
};
export const RECIPE_CATEGORIES = ['荤菜', '水产', '蔬菜', '蛋豆', '汤羹', '主食', '凉菜'] as const;
export type RecipeCategory = (typeof RECIPE_CATEGORIES)[number];
export type RecipeDefinition = {
  id: string;
  name: string;
  aliases: string[];
  category: RecipeCategory;
  tag: string;
  intro: string;
  image: string;
  color: string;
  ingredients: Requirement[];
  steps: RecipeStep[];
  tips: string[];
};
export const INGREDIENTS: Record<string, Ingredient> = Object.fromEntries(
  [
    ['pork', '五花肉', 'g', '生鲜', '🥩'],
    ['ribs', '排骨', 'g', '生鲜', '🥩'],
    ['yam', '山药', 'g', '生鲜', '🍠'],
    ['tomato', '番茄', 'g', '生鲜', '🍅'],
    ['egg', '鸡蛋', '个', '生鲜', '🥚'],
    ['ginger', '生姜', 'g', '生鲜', '🫚'],
    ['scallion', '小葱', 'g', '生鲜', '🌱'],
    ['garlic', '大蒜', 'g', '生鲜', '🧄'],
    ['broccoli', '西兰花', 'g', '生鲜', '🥦'],
    ['potato', '土豆', 'g', '生鲜', '🥔'],
    ['cucumber', '黄瓜', 'g', '生鲜', '🥒'],
    ['tofu', '嫩豆腐', 'g', '生鲜', '◻'],
    ['mushroom', '香菇', 'g', '生鲜', '🍄'],
    ['chicken', '鸡腿肉', 'g', '生鲜', '🍗'],
    ['salt', '盐', 'g', '调味', '◦'],
    ['oil', '食用油', 'ml', '调味', '◦'],
    ['soy', '生抽', 'ml', '调味', '◦'],
    ['darksoy', '老抽', 'ml', '调味', '◦'],
    ['sugar', '白糖', 'g', '调味', '◦'],
    ['wine', '料酒', 'ml', '调味', '◦'],
    ['vinegar', '米醋', 'ml', '调味', '◦'],
    ['starch', '淀粉', 'g', '调味', '◦'],
    ['wings', '鸡翅中', 'g', '生鲜', '🍗'],
    ['beef', '牛腩', 'g', '生鲜', '🥩'],
    ['lean-pork', '猪瘦肉', 'g', '生鲜', '🥩'],
    ['mince-pork', '猪肉末', 'g', '生鲜', '🥩'],
    ['pepper', '青椒', 'g', '生鲜', '🫑'],
    ['eggplant', '茄子', 'g', '生鲜', '🍆'],
    ['cabbage', '包菜', 'g', '生鲜', '🥬'],
    ['lettuce', '生菜', 'g', '生鲜', '🥬'],
    ['chive', '韭菜', 'g', '生鲜', '🌿'],
    ['spinach', '菠菜', 'g', '生鲜', '🥬'],
    ['pumpkin', '南瓜', 'g', '生鲜', '🎃'],
    ['wood-ear', '干木耳', 'g', '生鲜', '🍄'],
    ['century-egg', '皮蛋', '个', '生鲜', '🥚'],
    ['ready-tofu', '即食豆腐', 'g', '生鲜', '◻'],
    ['shrimp', '带壳鲜虾', 'g', '生鲜', '🦐'],
    ['bass', '整条鲈鱼', 'g', '生鲜', '🐟'],
    ['corn', '鲜玉米', 'g', '生鲜', '🌽'],
    ['carrot', '胡萝卜', 'g', '生鲜', '🥕'],
    ['cooked-rice', '熟米饭', 'g', '生鲜', '🍚'],
    ['noodles', '干面条', 'g', '生鲜', '🍜'],
    ['leek', '大葱', 'g', '生鲜', '🌱'],
    ['peanut', '熟花生', 'g', '生鲜', '🥜'],
    ['dry-chili', '干辣椒', 'g', '调味', '🌶'],
    ['oyster', '蚝油', 'ml', '调味', '◦'],
    ['beanpaste', '郫县豆瓣酱', 'g', '调味', '◦'],
    ['peppercorn', '花椒', 'g', '调味', '◦'],
    ['sesameoil', '香油', 'ml', '调味', '◦'],
    ['seaweed', '干紫菜', 'g', '生鲜', '🌿'],
    ['cola', '可乐', 'ml', '生鲜', '🥤'],
    ['fishsoy', '蒸鱼豉油', 'ml', '调味', '◦'],
    ['zucchini', '西葫芦', 'g', '生鲜', '🥒'],
    ['garlic-scape', '蒜苔', 'g', '生鲜', '🌿'],
    ['garlic-sprout', '蒜苗', 'g', '生鲜', '🌿'],
    ['star-anise', '八角', 'g', '调味', '◦'],
    ['bean-sprout', '绿豆芽', 'g', '生鲜', '🌱'],
    ['crucian', '整条鲫鱼', 'g', '生鲜', '🐟'],
    ['water-spinach', '空心菜', 'g', '生鲜', '🥬'],
    ['enoki', '金针菇', 'g', '生鲜', '🍄'],
    ['rice', '大米', 'g', '生鲜', '🍚'],
  ].map(([id, name, unit, category, icon]) => [id, { id, name, unit, category, icon }]),
) as Record<string, Ingredient>;
export const DEFAULT_PANTRY = [
  'salt',
  'oil',
  'soy',
  'darksoy',
  'sugar',
  'wine',
  'vinegar',
  'starch',
];
export type Recipe = RecipeDefinition & {
  dishId: string;
  variantName: string;
  revision: string;
  ingredientDefinitions?: Record<string, Ingredient>;
};
/** Imported ingredient definitions stay inside the chosen recipe, never in the global catalog. */
export function ingredientsFor(recipes: Recipe[] = []): Record<string, Ingredient> {
  const result: Record<string, Ingredient> = Object.assign(Object.create(null), INGREDIENTS);
  for (const recipe of recipes)
    for (const [id, definition] of Object.entries(recipe.ingredientDefinitions || {})) {
      const previous = result[id];
      if (
        previous &&
        ['name', 'unit'].some(
          (key) => previous[key as keyof Ingredient] !== definition[key as keyof Ingredient],
        )
      )
        throw new Error('同名食材的单位或定义不一致，请重新核对导入菜谱。');
      if (!previous) result[id] = definition;
    }
  return result;
}
export function ingredientFor(id: string, recipes: Recipe[] = []): Ingredient | undefined {
  return ingredientsFor(recipes)[id];
}
export type Dish = {
  id: string;
  name: string;
  aliases: string[];
  category: RecipeCategory;
  defaultRecipeId: string;
};
const BASE_RECIPES: RecipeDefinition[] = [
  {
    id: 'braised-pork',
    category: '荤菜',
    name: '红烧肉',
    aliases: ['红烧肉', '红烧五花肉'],
    tag: '浓油赤酱',
    intro: '小火慢炖，把平常的一餐做得有滋有味。',
    image: 'pork',
    color: '#eee2d3',
    ingredients: [
      { id: 'pork', amount: 400 },
      { id: 'ginger', amount: 10 },
      { id: 'scallion', amount: 10 },
      { id: 'sugar', amount: 15 },
      { id: 'soy', amount: 20 },
      { id: 'darksoy', amount: 8 },
      { id: 'wine', amount: 15 },
      { id: 'oil', amount: 10 },
    ],
    steps: [
      {
        title: '五花肉焯水',
        detail:
          '五花肉切约 3 厘米方块，冷水放入炖锅，加一半姜和料酒。煮沸撇去浮沫，捞出沥干；清洗炖锅。',
        minutes: 7,
        burner: true,
        equipment: '炖锅',
      },
      {
        title: '炒糖色，给肉上色',
        detail:
          '炖锅加油和白糖，小火炒至琥珀色。轻放沥干的肉块，翻炒上色，加入生抽、老抽、葱结和剩余姜。留意热油飞溅。',
        minutes: 6,
        burner: true,
        equipment: '炖锅',
      },
      {
        title: '小火慢炖红烧肉',
        detail:
          '加入没过肉块的热水，煮开后转小火、盖盖慢炖。中途查看水量，必要时补热水。现在可以做其他准备。',
        minutes: 40,
        passive: true,
        burner: true,
        equipment: '炖锅',
      },
      {
        title: '收汁，红烧肉出锅',
        detail:
          '确认肉块软烂、充分熟透后开盖收汁。轻轻翻动，汤汁浓稠即可关火盛出；若还不软烂，先补水续炖。',
        minutes: 8,
        burner: true,
        equipment: '炖锅',
      },
    ],
    tips: ['炒糖色用小火，颜色过深容易发苦。', '炖煮时间是参考，肉块大小和火力会影响时间。'],
  },
  {
    id: 'tomato-eggs',
    category: '蛋豆',
    name: '番茄炒蛋',
    aliases: ['番茄炒蛋', '西红柿炒鸡蛋', '西红柿炒蛋', '番茄炒鸡蛋'],
    tag: '快手家常',
    intro: '酸甜的番茄汁，裹住松软的金黄鸡蛋。',
    image: 'tomato',
    color: '#f3e7d2',
    ingredients: [
      { id: 'tomato', amount: 400 },
      { id: 'egg', amount: 3 },
      { id: 'scallion', amount: 5 },
      { id: 'oil', amount: 15 },
      { id: 'salt', amount: 3 },
      { id: 'sugar', amount: 3 },
    ],
    steps: [
      {
        title: '炒蛋至凝固',
        detail: '鸡蛋打散，加少许盐。炒锅热油，倒入蛋液，轻推至完全凝固，盛出备用。',
        minutes: 3,
        burner: true,
        equipment: '炒锅',
      },
      {
        title: '炒番茄，合炒出锅',
        detail:
          '炒锅放少许油，下番茄块炒出汁，加入剩余盐和白糖。放回鸡蛋翻匀，确认蛋液完全凝固，撒葱花后关火。',
        minutes: 5,
        burner: true,
        equipment: '炒锅',
      },
    ],
    tips: ['喜欢汁多，可以炒番茄时加少量热水。', '安排在炖菜接近完成时炒，端上桌更热乎。'],
  },
  {
    id: 'yam-ribs',
    category: '汤羹',
    name: '山药排骨汤',
    aliases: ['山药排骨汤', '排骨山药汤', '山药炖排骨'],
    tag: '一碗暖汤',
    intro: '排骨慢炖出鲜味，再放山药，汤清味暖。',
    image: 'soup',
    color: '#e7e9d7',
    ingredients: [
      { id: 'ribs', amount: 350 },
      { id: 'yam', amount: 300 },
      { id: 'ginger', amount: 10 },
      { id: 'salt', amount: 4 },
      { id: 'wine', amount: 10 },
    ],
    steps: [
      {
        title: '排骨焯水',
        detail: '排骨冷水放入汤锅，加一半姜和料酒。煮沸撇去浮沫，捞出冲净；清洗汤锅。',
        minutes: 7,
        burner: true,
        equipment: '汤锅',
      },
      {
        title: '先炖排骨',
        detail: '汤锅加排骨、剩余姜和适量热水，煮开转小火，盖盖炖煮。中途查看水量，避免烧干。',
        minutes: 35,
        passive: true,
        burner: true,
        equipment: '汤锅',
      },
      {
        title: '加入山药',
        detail: '戴手套处理山药，去皮切段后加入汤锅。轻轻搅匀，再次煮开。',
        minutes: 3,
        burner: true,
        equipment: '汤锅',
      },
      {
        title: '山药一起慢炖',
        detail: '转小火，继续炖至山药软糯、排骨充分熟透。保留适量汤汁，期间查看锅内状态。',
        minutes: 20,
        passive: true,
        burner: true,
        equipment: '汤锅',
      },
      {
        title: '调味，汤好了',
        detail: '确认排骨熟透、山药软糯后加盐，轻拌尝味。需要时续炖，满意后关火盛汤。',
        minutes: 2,
        burner: true,
        equipment: '汤锅',
      },
    ],
    tips: ['山药晚一些放，口感更完整。', '炖煮时记得查看水量；计时结束后仍需检查食材状态。'],
  },
  {
    id: 'garlic-broccoli',
    category: '蔬菜',
    name: '蒜蓉西兰花',
    aliases: ['蒜蓉西兰花', '清炒西兰花', '西兰花'],
    tag: '清爽时蔬',
    intro: '一点蒜香，衬出西兰花的清甜。',
    image: 'green',
    color: '#e1e7d5',
    ingredients: [
      { id: 'broccoli', amount: 400 },
      { id: 'garlic', amount: 15 },
      { id: 'oil', amount: 12 },
      { id: 'salt', amount: 3 },
    ],
    steps: [
      {
        title: '焯西兰花',
        detail: '西兰花洗净切小朵，炒锅烧开水后放入，焯至颜色变亮，捞出沥干。',
        minutes: 4,
        burner: true,
        equipment: '炒锅',
      },
      {
        title: '蒜蓉翻炒',
        detail: '炒锅热油，蒜末小火炒香，加西兰花与盐翻炒至熟，关火盛出。',
        minutes: 4,
        burner: true,
        equipment: '炒锅',
      },
    ],
    tips: ['切成大小接近的小朵，受热更均匀。'],
  },
  {
    id: 'potato-strips',
    category: '蔬菜',
    name: '酸溜土豆丝',
    aliases: ['酸溜土豆丝', '酸辣土豆丝', '醋溜土豆丝', '土豆丝'],
    tag: '酸香开胃',
    intro: '细细的土豆丝，清脆又开胃。',
    image: 'potato',
    color: '#f1ead5',
    ingredients: [
      { id: 'potato', amount: 400 },
      { id: 'garlic', amount: 10 },
      { id: 'vinegar', amount: 15 },
      { id: 'oil', amount: 15 },
      { id: 'salt', amount: 3 },
    ],
    steps: [
      {
        title: '快炒土豆丝',
        detail:
          '土豆切细丝后用清水冲洗、沥干。热锅放油，下蒜末炒香，再放土豆丝快速翻炒，少量加水至熟。',
        minutes: 7,
        burner: true,
        equipment: '炒锅',
      },
      {
        title: '加醋调味',
        detail: '加入米醋和盐，翻炒均匀。确认土豆丝炒熟后关火盛出。本版为不加辣椒的家常做法。',
        minutes: 2,
        burner: true,
        equipment: '炒锅',
      },
    ],
    tips: ['先冲去表面淀粉，口感更清爽。'],
  },
  {
    id: 'cucumber-salad',
    category: '凉菜',
    name: '拍黄瓜',
    aliases: ['拍黄瓜', '凉拌黄瓜'],
    tag: '清爽凉菜',
    intro: '清脆黄瓜加蒜汁，拌一拌就很香。',
    image: 'green',
    color: '#e1e7d5',
    ingredients: [
      { id: 'cucumber', amount: 400 },
      { id: 'garlic', amount: 15 },
      { id: 'soy', amount: 10 },
      { id: 'vinegar', amount: 15 },
      { id: 'sugar', amount: 3 },
      { id: 'salt', amount: 2 },
    ],
    steps: [
      {
        title: '拌一碟拍黄瓜',
        detail:
          '黄瓜洗净、拍裂切段；使用洁净且未接触生肉的刀和砧板。蒜末、生抽、米醋、盐和白糖拌成汁，拌入黄瓜，装盘即可。',
        minutes: 5,
      },
    ],
    tips: ['与生肉分开处理，拌好后及时食用。'],
  },
  {
    id: 'mushroom-chicken',
    category: '荤菜',
    name: '香菇滑鸡',
    aliases: ['香菇滑鸡', '香菇炖鸡', '香菇鸡'],
    tag: '鲜香下饭',
    intro: '香菇和鸡腿肉，一锅鲜香。',
    image: 'chicken',
    color: '#e8e0cd',
    ingredients: [
      { id: 'chicken', amount: 400 },
      { id: 'mushroom', amount: 200 },
      { id: 'ginger', amount: 10 },
      { id: 'soy', amount: 20 },
      { id: 'wine', amount: 10 },
      { id: 'oil', amount: 15 },
      { id: 'starch', amount: 10 },
      { id: 'salt', amount: 2 },
    ],
    steps: [
      {
        title: '翻炒鸡肉与香菇',
        detail:
          '鸡腿肉切块，用生抽、料酒和淀粉拌匀。炒锅热油，加姜、鸡肉翻炒，再加洗净切块的香菇。',
        minutes: 8,
        burner: true,
        equipment: '炒锅',
      },
      {
        title: '焖熟鸡肉',
        detail: '加适量热水，盖盖小火焖煮，中途查看水量。',
        minutes: 18,
        passive: true,
        burner: true,
        equipment: '炒锅',
      },
      {
        title: '检查鸡肉并收汁',
        detail: '检查最厚处鸡肉充分熟透后，加盐、开盖收汁；未熟则补水继续煮，关火装盘。',
        minutes: 4,
        burner: true,
        equipment: '炒锅',
      },
    ],
    tips: ['鸡肉块尽量切成相近大小。'],
  },
  {
    id: 'tofu',
    category: '蛋豆',
    name: '家常豆腐',
    aliases: ['家常豆腐', '红烧豆腐'],
    tag: '温柔下饭',
    intro: '豆腐吸足酱汁，简单也有好滋味。',
    image: 'tofu',
    color: '#eee4d0',
    ingredients: [
      { id: 'tofu', amount: 400 },
      { id: 'garlic', amount: 10 },
      { id: 'scallion', amount: 5 },
      { id: 'soy', amount: 15 },
      { id: 'darksoy', amount: 5 },
      { id: 'oil', amount: 12 },
      { id: 'salt', amount: 2 },
      { id: 'starch', amount: 5 },
    ],
    steps: [
      {
        title: '煮一锅家常豆腐',
        detail:
          '豆腐切块。炒锅热油，下蒜末炒香，加入豆腐、生抽、老抽与少量热水，小火煮至充分加热。',
        minutes: 8,
        burner: true,
        equipment: '炒锅',
      },
      {
        title: '薄芡收汁',
        detail: '淀粉用少量冷水调匀，缓慢淋入锅内，轻推豆腐。煮开后加盐、撒葱花，关火装盘。',
        minutes: 3,
        burner: true,
        equipment: '炒锅',
      },
    ],
    tips: ['轻推豆腐，尽量保持完整。'],
  },
  ...LIBRARY_RECIPES,
  ...WEB_RECIPES,
];
export const DEFAULT_RECIPES: Recipe[] = BASE_RECIPES.map((r) => ({
  ...r,
  dishId: r.id,
  variantName: DEFAULT_VARIANT_NAMES[r.id] || '家常版',
  revision: '1',
}));
export const DISHES: Dish[] = DEFAULT_RECIPES.map((r) => ({
  id: r.dishId,
  name: r.name,
  aliases: [...r.aliases],
  category: r.category,
  defaultRecipeId: r.id,
}));
export const RECIPES: Recipe[] = [...DEFAULT_RECIPES, ...VARIANT_RECIPES];
export const recipesForDish = (dishId: string) => RECIPES.filter((r) => r.dishId === dishId);
export const recipeLabel = (recipe: Recipe) => `${recipe.name} · ${recipe.variantName}`;
export type ReferencePack = {
  id: string;
  ingredientId: string;
  amount: number;
  referencePrice: number;
};
/** Internal planning assumptions only: no store, stock, delivery or checkout capability. */
const REFERENCE_PACKS: Record<string, [number, number][]> = {
  pork: [
    [400, 2680],
    [700, 4490],
  ],
  ribs: [
    [400, 2490],
    [700, 4190],
  ],
  yam: [
    [350, 890],
    [600, 1390],
  ],
  tomato: [
    [500, 690],
    [1000, 1190],
  ],
  egg: [
    [6, 890],
    [10, 1390],
  ],
  ginger: [[150, 390]],
  scallion: [[100, 250]],
  garlic: [[200, 490]],
  broccoli: [[500, 890]],
  potato: [
    [500, 490],
    [1000, 790],
  ],
  cucumber: [[500, 590]],
  tofu: [[400, 390]],
  mushroom: [[200, 790]],
  chicken: [
    [400, 1890],
    [700, 3190],
  ],
  salt: [[400, 290]],
  oil: [[900, 1290]],
  soy: [[500, 990]],
  darksoy: [[500, 1090]],
  sugar: [[400, 490]],
  wine: [[500, 690]],
  vinegar: [[500, 790]],
  starch: [[250, 490]],
  wings: [[500, 2590]],
  beef: [[400, 3990]],
  'lean-pork': [
    [300, 1690],
    [500, 2590],
  ],
  'mince-pork': [[200, 1190]],
  pepper: [[300, 690]],
  eggplant: [[400, 790]],
  cabbage: [[600, 590]],
  lettuce: [[350, 690]],
  chive: [[250, 590]],
  spinach: [[300, 690]],
  pumpkin: [[500, 690]],
  'wood-ear': [[50, 990]],
  'century-egg': [[4, 990]],
  'ready-tofu': [[350, 590]],
  shrimp: [
    [400, 2990],
    [600, 4190],
  ],
  bass: [
    [600, 3290],
    [900, 4690],
  ],
  corn: [[400, 990]],
  carrot: [[500, 490]],
  'cooked-rice': [
    [250, 350],
    [500, 600],
  ],
  noodles: [[500, 690]],
  leek: [[250, 490]],
  peanut: [[150, 890]],
  'dry-chili': [[50, 590]],
  oyster: [[500, 1290]],
  beanpaste: [[300, 990]],
  peppercorn: [[30, 690]],
  sesameoil: [[200, 1590]],
  seaweed: [[30, 890]],
  cola: [[500, 350]],
  fishsoy: [[450, 1590]],
  zucchini: [[400, 590]],
  'garlic-scape': [[300, 990]],
  'garlic-sprout': [[250, 490]],
  'star-anise': [[30, 490]],
  'bean-sprout': [[300, 290]],
  crucian: [
    [500, 1890],
    [750, 2690],
  ],
  'water-spinach': [[500, 590]],
  enoki: [
    [150, 290],
    [300, 490],
  ],
  rice: [[1000, 790]],
};
export const referencePacks: ReferencePack[] = Object.entries(REFERENCE_PACKS).flatMap(
  ([ingredientId, packs]) =>
    packs.map(([amount, referencePrice], i) => ({
      id: `reference-${ingredientId}-${i}`,
      ingredientId,
      amount,
      referencePrice,
    })),
);
export function findRecipes(query: string, category: RecipeCategory | '全部' = '全部'): Recipe[] {
  const words = query.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean);
  return RECIPES.filter(
    (r) =>
      (category === '全部' || r.category === category) &&
      words.every((word) =>
        [r.name, ...r.aliases, r.tag, ...r.ingredients.map((i) => INGREDIENTS[i.id].name)]
          .join(' ')
          .toLowerCase()
          .includes(word),
      ),
  );
}
export const equipmentFor = (recipes: Recipe[]) => [
  ...new Set(recipes.flatMap((r) => r.steps.flatMap((s) => (s.equipment ? [s.equipment] : [])))),
];

/** Scale only the documented soup-water ranges; temperature, thickness and timers are not ingredient quantities. */
export function stepDetailFor(detail: string, servings: number) {
  return detail
    .replace(
      /(700)–(900)ml|(1000)–(1300)ml/g,
      (_m, a, b, c, d) =>
        `${Math.round((Number(a || c) * servings) / 2)}–${Math.round((Number(b || d) * servings) / 2)}ml`,
    )
    .replace(/按 2 人基准/g, `按 ${servings} 人份`);
}

export function findDishes(query: string, category: RecipeCategory | '全部' = '全部'): Dish[] {
  const matching = new Set(findRecipes(query, category).map((r) => r.dishId));
  return DISHES.filter((d) => matching.has(d.id));
}
/** Built-in dishes have their own illustration; imported recipes fall back to the shared image key. */
export const dishArt = (r: { dishId: string; image: string }) =>
  DISHES.some((d) => d.id === r.dishId) ? `/food/dish/${r.dishId}.svg` : `/food/${r.image}.svg`;
