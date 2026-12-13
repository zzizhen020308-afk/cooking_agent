import type { RecipeCategory } from './catalog.ts';

/** Individually checked translations, not an English-wide search index.
 * Sources: the fixed en.wikibooks.org revisions below, read through its official API.
 * Original text and these translations are CC BY-SA 4.0; retain attribution,
 * revision links, the license link, and the translation/change notices downstream.
 * https://creativecommons.org/licenses/by-sa/4.0/
 */
export type EnglishRecipeData = {
  title: string;
  aliases: string[];
  sourceTitle: string;
  revision: string;
  retrievedAt: string;
  baseServings?: number;
  ingredients: { name: string; quantityText: string }[];
  steps: string[];
  notes: string[];
  originalIngredients: string[];
  originalSteps: string[];
  category: RecipeCategory;
  translation: string;
};
const retrievedAt = '2026-11-16T14:04:56Z';
export const ENGLISH_RECIPES: EnglishRecipeData[] = [
  {
    title: '西班牙土豆蛋饼',
    aliases: [
      '西班牙土豆煎蛋',
      '西班牙煎蛋饼',
      '西班牙蛋饼',
      'Spanish Potato Omelette',
      'Tortilla de patatas',
      'Tortilla española',
    ],
    sourceTitle: 'Cookbook:Spanish Potato Omelette',
    revision: '4500599',
    retrievedAt,
    baseServings: 4,
    category: '蛋豆',
    translation:
      '掌勺中文译本；按英文固定修订逐步翻译。1 kg 土豆换算为 1000g，其余保持原量；原谱 500ml 橄榄油完整保留，步骤另取的 3 汤匙可使用前面沥出的油，不另算一份。1 pinch 盐译为 1 撮，未猜测克数。原谱的时间和人数属于原文说明，不是掌勺实测。',
    ingredients: [
      { name: '鸡蛋', quantityText: '8个' },
      { name: '土豆', quantityText: '1000g' },
      { name: '洋葱', quantityText: '1个' },
      { name: '橄榄油', quantityText: '500ml' },
      { name: '盐', quantityText: '1撮' },
    ],
    steps: [
      '土豆去皮、洗净，用布擦干。切成约 1cm 的小块，或约 2mm 的薄片，再次洗净擦干，按口味加少量盐拌匀。',
      '将油加热，油热后放入土豆炸熟，但不要炸至褐色。完成后沥出油，把土豆留用。',
      '洋葱切丁或切片，炒至半透明。',
      '把 8 个鸡蛋打入碗中，加少量盐打匀，再拌入土豆和洋葱。',
      '在空锅中加热 3 汤匙橄榄油；可以使用前面的锅，但先倒出大部分油。',
      '锅热后，倒入拌有洋葱和土豆的蛋液。',
      '约 7–8 分钟后，底部应已凝固。把一个比锅大的盘子盖在锅上，小心将锅翻过来，让尚未熟的一面落到盘子上。随后把锅放回炉火上，将蛋饼慢慢滑回锅里，煎另一面。',
      '再煎约两分钟，完成后即可上桌。',
    ],
    notes: [
      '原谱注明 4 人份，页面总时间为 20 分钟；翻译没有把该总时间分摊成每一步的时长。',
      '原文说明可以不放洋葱；当前这份食材表保留含洋葱的版本。',
      '需一口平底锅、一个比锅大的盘子和一个碗。原文提示用盘子翻面是最难的一步。',
      '原谱未说明沥出油的回收比例，清单保留备料所需的全部 500ml，不将它误当成全部吃下的油量。',
    ],
    originalIngredients: ['8 eggs', '1 kg potatoes', '1 onion', '500 ml olive oil', '1 pinch salt'],
    originalSteps: [
      'Peel the potatoes, wash them, and dry them with a cloth. Cut them into 1 cm cubes or 2 mm slices. Wash and dry them again. Add some salt to your taste and mix them.',
      "Heat the oil; when hot, fry the potatoes, but do not let them get brown. Once they're done, drain the oil and store the potatoes.",
      'Dice or slice the onion; fry it until it is translucent.',
      'Beat the 8 eggs in a bowl with a small amount of salt until the mix is homogenous. Then, mix in the potatoes and the onion.',
      'Heat 3 tablespoons of olive oil in an empty pan – you can use the previous pan after removing most of the oil.',
      'Once the pan is hot, add the egg with the onion and the potatoes.',
      'After 7–8 minutes, the bottom part should be done. Put the dish over the pan and carefully turn it around so that the undone part rests on the dish. This is the most difficult step of the recipe. After that, put the pan on the fire again and slowly slide the mix into the pan to cook the other side.',
      'After a couple of additional minutes, it should be done and ready to serve.',
    ],
  },
  {
    title: '日式金平胡萝卜',
    aliases: ['金平胡萝卜', '日式胡萝卜丝', 'Kinpira Carrots', 'Carrots Cooked Kinpira Style'],
    sourceTitle: 'Cookbook:Carrots Cooked Kinpira Style',
    revision: '4629803',
    retrievedAt,
    category: '蔬菜',
    translation:
      '掌勺中文译本；按英文固定修订逐步翻译。保留原文给出的 250g 胡萝卜（原文同时约注 ½ lb），未把 1 汤匙油、加至食材一半高度的水、按口味添加的日式酱油换算为猜测的克数或毫升数。原谱没有注明基准人数或每步分钟数，需在生成本餐计划前确认。',
    ingredients: [
      { name: '胡萝卜', quantityText: '250g' },
      { name: '植物油（优先用芝麻油）', quantityText: '1汤匙' },
      { name: '水', quantityText: '适量，加至胡萝卜一半高度' },
      { name: '日式酱油（tamari 或 shoyu）', quantityText: '按口味' },
    ],
    steps: [
      '把胡萝卜切成细火柴棍状的丝，即日式千切或法式 julienne 切法。',
      '在煮锅中倒入少量油，把胡萝卜丝短暂炒一下。',
      '加水，水量只需达到胡萝卜丝约一半的高度。',
      '盖上锅盖，用中小火短暂煨煮胡萝卜。',
      '加入少量 tamari 或 shoyu 日式酱油提味，然后上桌。',
    ],
    notes: [
      '原文把金平解释为先炒再煨煮：用少量水烹调胡萝卜等根茎蔬菜。',
      '原谱没有给出可唯一确定的人数、油的毫升数、酱油用量及煨煮分钟数；它们在本餐中需要人工核对。',
    ],
    originalIngredients: [
      '250 g (½ lb) carrots, julienned',
      '1 Tbsp vegetable oil, preferably sesame oil',
      'Water',
      'Tamari or shoyu soy sauce, to taste',
    ],
    originalSteps: [
      'Cut the carrots into thin matchstick pieces (sen-giri, or julienned)',
      'Pour a small amount of oil into a saucepan and sauté the carrot pieces briefly',
      'Add just enough water to half-cover the carrot pieces',
      'Place the lid on the pot and let the carrots simmer briefly on medium-low heat',
      'Add a little tamari or shoyu to enhance flavour. Serve.',
    ],
  },
  {
    title: '红扁豆蔬菜汤',
    aliases: ['红扁豆汤', 'Red Lentil Soup', 'Lentil soup'],
    sourceTitle: 'Cookbook:Red Lentil Soup',
    revision: '4518501',
    retrievedAt,
    baseServings: 4,
    category: '汤羹',
    translation:
      '掌勺中文译本；按英文固定修订逐步翻译。½ lb 干红扁豆按 1 lb = 453.59237g 换算并四舍五入为约 227g；保留英文原量供对照。原文 6 cups 水或高汤保留为 6 杯，因未注明杯型，不推定毫升数；油的 1–2 汤匙范围保持原样，未猜未定量项。',
    ingredients: [
      { name: '橄榄油', quantityText: '1–2汤匙' },
      { name: '洋葱', quantityText: '1个' },
      { name: '胡萝卜', quantityText: '2根' },
      { name: '大蒜', quantityText: '2瓣' },
      { name: '干红扁豆', quantityText: '227g' },
      { name: '水或高汤', quantityText: '6杯，杯型待核对' },
      { name: '月桂叶', quantityText: '1片' },
    ],
    steps: [
      '如有需要，挑拣红扁豆，去除杂物，再充分冲洗。',
      '在大锅中用中火加热橄榄油。油热后加入切丁的洋葱和胡萝卜，炒几分钟，待蔬菜开始变软时加入蒜末。',
      '把红扁豆、月桂叶和水加入锅中，用小火至中火之间的火力煨煮 20–30 分钟，直到红扁豆变软。',
      '趁热上桌。',
    ],
    notes: [
      '原谱注明 4 人份。食材表允许用水或高汤；步骤正文写的是加水，本译本保留该原文选项。',
      '原注允许炒蔬菜时加入孜然、百里香、牛至或红椒碎等香草、香料；这些可选项未混入基准食材清单。',
      '原注允许按口味加辣酱，也可临上桌前加入鲜榨柠檬汁；它们未混入基准清单。',
      '原文步骤旁配图展示了额外土豆、欧芹和莳萝；这些属于图片示例，未当成本配方必需食材。',
    ],
    originalIngredients: [
      '1–2 tablespoons olive oil',
      '1 onion, diced',
      '2 carrots, diced',
      '2 cloves garlic, minced',
      '½ lb dry red lentils',
      '6 cups water or stock',
      '1 bay leaf',
    ],
    originalSteps: [
      'Pick over the lentils to remove any debris if needed. Rinse well.',
      'Heat the olive oil in a large pan over medium heat. Once oil is hot, add the onion and carrots. Sauté for a few minutes, until the vegetables have started to soften, then add the garlic.',
      'Add the lentils, bay leaf, and water to the pot. Simmer over low-medium heat for 20–30 minutes until lentils are softened.',
      'Serve hot.',
    ],
  },
  {
    title: '奶油菠菜（整叶版）',
    aliases: ['奶油菠菜', '整叶奶油菠菜', 'Creamed Spinach', 'Creamed spinach whole leaves'],
    sourceTitle: 'Cookbook:Creamed Spinach',
    revision: '4524018',
    retrievedAt,
    baseServings: 4,
    category: '蔬菜',
    translation:
      '掌勺中文译本；选择固定英文修订中的 Variation I（整叶菠菜），不与 Variation II（切碎菠菜）的材料和步骤混合。本版选用原文的鲜菠菜和奶油选项；2 dl 水换算为 200ml，½ dl 奶油换算为 50ml。原文的 ½ 茶匙盐与未定量胡椒保留原量，不猜克数；黄油是原文替代选项，未重复加入清单。',
    ingredients: [
      { name: '鲜菠菜', quantityText: '500g' },
      { name: '水', quantityText: '200ml' },
      { name: '稀奶油', quantityText: '50ml' },
      { name: '盐', quantityText: '1/2茶匙' },
      { name: '黑胡椒', quantityText: '未定量，按口味' },
    ],
    steps: [
      '把鲜菠菜叶和盐放入水中煮约 5 分钟。如果改用原文允许的冷冻整叶菠菜，则按包装说明处理。',
      '沥去水，让菠菜稍干约 1 分钟。',
      '把菠菜放回锅中，加入奶油，再小火煨煮几分钟。',
      '按口味调整盐和胡椒后上桌。',
    ],
    notes: [
      '原谱注明 4 人份、页面总时间 10 分钟；未把总时间当作每步都已实测。',
      '本译本只采用 Variation I 的整叶菠菜做法；原文另有加入面粉和牛奶的切碎菠菜版本，未并入本清单。',
      '原文允许把奶油换成 1 汤匙黄油，当前清单选择 50ml 奶油；原文也允许冷冻整叶菠菜，当前清单选择鲜菠菜。',
      '原注说明可以少量加入大蒜或肉豆蔻，也可按口味改变牛奶、奶油与菠菜的比例；可选变化不自动计入当前份量。',
      '原文另有关于菠菜亚硝酸盐与盐量的营养推论，本译本不采用该推论作为烹饪或营养依据。',
    ],
    originalIngredients: [
      '500 g fresh spinach (or whole frozen spinach leaves)',
      '2 dl water',
      '½ dl cream or 1 tbsp butter',
      '½ tsp salt',
      'Black pepper',
    ],
    originalSteps: [
      'Boil the fresh spinach leaves and the salt in the water for about 5 minutes. If you use frozen spinach, follow the instructions on the box.',
      'Drain away the water, and let the spinach dry for a minute or so.',
      'Put the spinach back into the pan and add the cream. Simmer for a few more minutes.',
      'Add salt and pepper to taste.',
    ],
  },
];
