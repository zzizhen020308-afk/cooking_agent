import { ingredientsFor, DISHES, type Recipe } from './catalog.ts';
import {
  availableTasks,
  remainingSeconds,
  requirementsFor,
  scaledIngredientAmount,
  type Plan,
  type TaskProgress,
  type Task,
} from './engine.ts';
import {
  evidenceFor,
  POULTRY_EVIDENCE,
  SEAFOOD_EVIDENCE,
  FIRE_EVIDENCE,
  type Evidence,
} from './sources.ts';
export type AdviceAction =
  | {
      kind: 'extend-timer';
      taskId: string;
      minutes: number;
      expectedStartedAt: number;
      expectedExtraMinutes: number;
    }
  | { kind: 'set-burners'; burners: 1 | 2 }
  | { kind: 'need-ingredient'; ingredientId: string };
export type AdviceAnswer = {
  id: string;
  topic: string;
  title: string;
  paragraphs: string[];
  recipeId?: string;
  context: string;
  sources: Evidence[];
  action?: AdviceAction;
  actionLabel?: string;
  choices?: { id: string; label: string }[];
  planKey: string;
  kind: 'answer' | 'clarify' | 'unsupported';
};
export type AdviceContext = {
  plan: Plan;
  progress: TaskProgress;
  now: number;
  scopeRecipeId?: string;
  previousRecipeId?: string;
};
export type ConversationEntry = {
  id: string;
  question: string;
  answer: AdviceAnswer;
  actionApplied?: boolean;
  actionResult?: string;
  /** The user already asked the AI about this rule answer. */
  aiAsked?: boolean;
};
export const planKey = (plan: Plan) =>
  JSON.stringify([
    plan.createdAt,
    plan.recipes.map((r) => [r.dishId, r.id, r.revision]),
    plan.input.servings,
    plan.input.burners,
    plan.input.pantry,
  ]);
const MEAT_IDS = ['pork', 'ribs', 'chicken', 'wings', 'beef', 'lean-pork', 'mince-pork'];
const SOFTENING_IDS = [
  'braised-pork',
  'yam-ribs',
  'sweet-sour-ribs',
  'tomato-beef',
  'corn-ribs',
  'potato-ribs',
];
const FISH_IDS = ['bass', 'crucian'];
const duration = (s: number) =>
  s <= 0 ? '已到参考时间，请检查状态' : s < 60 ? `约 ${s} 秒` : `约 ${Math.ceil(s / 60)} 分钟`;
const selectedRecipes = (p: Plan) => p.recipes;
function explicitRecipes(q: string, plan: Plan) {
  return selectedRecipes(plan).filter(
    (r) =>
      r.aliases.some((a) => q.includes(a)) ||
      (r.ingredients.some((i) => i.id === 'ribs') && /排骨/.test(q)) ||
      (r.dishId === 'braised-pork' && /五花肉/.test(q)) ||
      (r.ingredients.some((i) => ['chicken', 'wings'].includes(i.id)) && /鸡肉|滑鸡/.test(q)),
  );
}
function stepFor(id: string, ctx: AdviceContext): Task | undefined {
  return (
    ctx.plan.tasks.find((t) => t.recipeId === id && ctx.progress[t.id]?.status === 'running') ??
    ctx.plan.tasks.find((t) => t.recipeId === id && !ctx.progress[t.id])
  );
}
function resolve(q: string, ctx: AdviceContext, meatOnly = false): Recipe[] {
  const explicit = explicitRecipes(q, ctx.plan);
  if (explicit.length) return explicit;
  if (ctx.scopeRecipeId) {
    const r = selectedRecipes(ctx.plan).find((r) => r.id === ctx.scopeRecipeId);
    return r ? [r] : [];
  }
  if (meatOnly) {
    const meat = selectedRecipes(ctx.plan).filter((r) =>
      r.ingredients.some((i) => MEAT_IDS.includes(i.id)),
    );
    if (meat.length) return meat;
  }
  if (ctx.previousRecipeId && /(还要|再炖|那|它|这个|刚才)/.test(q)) {
    const r = selectedRecipes(ctx.plan).find((r) => r.id === ctx.previousRecipeId);
    if (r) return [r];
  }
  const active = ctx.plan.tasks.find(
    (t) => t.hands && t.recipeId !== 'shared' && ctx.progress[t.id]?.status === 'running',
  );
  if (active) return [ctx.plan.recipes.find((r) => r.id === active.recipeId)!];
  return selectedRecipes(ctx.plan);
}
function answerBase(
  ctx: AdviceContext,
  q: string,
  topic: string,
  title: string,
  paragraphs: string[],
  recipe?: Recipe,
): AdviceAnswer {
  const step = recipe ? stepFor(recipe.id, ctx) : undefined;
  return {
    id: `${ctx.now}-${topic}-${q.length}`,
    topic,
    title,
    paragraphs,
    recipeId: recipe?.id,
    context: `${recipe ? recipe.name + ' · ' + recipe.variantName : '本餐'} · ${ctx.plan.input.servings} 人份${step ? ` · ${ctx.progress[step.id]?.status === 'running' ? '进行中' : '待进行'}：${step.title}` : ''}`,
    sources: evidenceFor(recipe?.id, ctx.plan.recipes.find((r) => r.id === recipe?.id)?.source),
    kind: 'answer',
    planKey: planKey(ctx.plan),
  };
}
function clarify(ctx: AdviceContext, q: string, topic: string, recipes: Recipe[]): AdviceAnswer {
  const a = answerBase(ctx, q, topic, '先确认一下，你问的是哪道菜？', [
    '这餐有几道菜可能对应这个问题。选一道，我再按它的用量和当前步骤回答。',
  ]);
  a.kind = 'clarify';
  a.choices = recipes.map((r) => ({ id: r.id, label: r.name }));
  return a;
}
/** Finite local rules, always grounded in the current plan. No external model or executable text. */
export function answerCookingQuestion(question: string, ctx: AdviceContext): AdviceAnswer {
  const q = question.normalize('NFKC').trim();
  if (!q || q.length > 240)
    return {
      ...answerBase(ctx, q, 'input', '把问题说具体一点', [
        '支持 1–240 字，例如“红烧肉还硬怎么办”或“现在先做什么”。',
      ]),
      kind: 'unsupported',
    };
  const recipes = selectedRecipes(ctx.plan),
    ingredients = ingredientsFor(recipes),
    amount = (n: number, id: string) =>
      `${scaledIngredientAmount(n, 2, ingredients[id].unit)}${ingredients[id].unit}`,
    running = ctx.plan.tasks.filter((t) => ctx.progress[t.id]?.status === 'running');
  if (/付款|支付|下单|代购|帮我买|执行.{0,8}购买|转账/.test(q))
    return {
      ...answerBase(ctx, q, 'purchase-scope', '当前提供菜谱与备菜建议', [
        '可以复制备菜清单自行选购。本版没有买菜账号、订单或支付操作。',
      ]),
      kind: 'unsupported',
    };
  const named = [
    ...DISHES,
    ...recipes
      .filter((r) => !DISHES.some((d) => d.id === r.dishId))
      .map((r) => ({ ...r, id: r.dishId })),
  ].filter((r) => r.aliases.some((a) => q.includes(a)));
  if (named.length && named.every((r) => !ctx.plan.dishIds.includes(r.id)))
    return {
      ...answerBase(ctx, q, 'menu-scope', '你问的菜还没有选进这一餐', [
        '请回到“选好菜单”选择这道菜，生成对应的份量与步骤后再询问。',
      ]),
      kind: 'unsupported',
    };
  const dishQuestion = q.match(
    /^(?:请问|请|帮我|我想知道)?([^，,。?？]{2,16}?)(?:怎么做|如何做|的做法)/,
  );
  if (dishQuestion && !named.length && !/这|当前|现在|这步|下一步|肉|菜/.test(dishQuestion[1]))
    return {
      ...answerBase(ctx, q, 'unknown-dish', '这道菜暂未收录', [
        `当前覆盖 ${DISHES.length} 道菜，无法给未收录的菜编造做法。可以打开菜谱库搜索，或把问题具体到这餐的某一道菜。`,
      ]),
      kind: 'unsupported',
    };
  if (/着火|起火|火势/.test(q) && !/(没有|没|未).{0,3}(起火|着火)/.test(q))
    return {
      ...answerBase(ctx, q, 'urgent', '先处理现场安全，暂停做饭问答', [
        '不要继续跟着页面操作。先远离危险，在确保自身安全时关闭热源；油锅起火不要泼水。无法安全控制时立即撤离并拨打 119。',
      ]),
      sources: [FIRE_EVIDENCE],
    };
  if (/过敏|中毒|变质|发霉|异味|拉肚子|腹泻|孕妇|婴儿|宝宝/.test(q))
    return {
      ...answerBase(ctx, q, 'out-of-scope', '这个问题需要另行核实', [
        '内置菜谱答疑不能判断过敏、变质或特殊人群的食用适宜性。不要依据本页替换过敏原或食用可疑食材；出现不适时及时寻求专业帮助。',
      ]),
      kind: 'unsupported',
    };
  if (/来源|出处|参考|谁写|依据/.test(q)) {
    const rs = resolve(q, ctx);
    if (rs.length !== 1)
      return {
        ...answerBase(ctx, q, 'sources', '每道菜都能查看来源', [
          '这餐采用掌勺整理版用量与步骤。选一道菜查看技法参考、版本日期和改编说明。',
        ]),
        kind: 'clarify',
        choices: recipes.map((r) => ({ id: r.id, label: r.name })),
      };
    return answerBase(
      ctx,
      q,
      'sources',
      '这道菜的配方与参考来源',
      [
        '菜谱详情中记录了参考链接和改编之处。问答的份量、步骤与计时来自你这一次的计划；常见问题由列明的内置规则回答。',
      ],
      rs[0],
    );
  }
  if (/一[只口个]锅|只有.*锅|没.{0,3}(汤锅|炖锅|炒锅)/.test(q))
    return answerBase(ctx, q, 'pots', '先区分“只有一口灶”和“只有一只锅”', [
      '单灶模式可以让加热步骤依次进行，但这餐仍需要各道菜对应的锅具。只有一只锅时，还涉及盛出、清洗和保温，当前不能自动保证整餐衔接。',
      '如果你是只有一口灶，可以问“改为一口灶”；如果确实只有一只锅，建议先选一道适合这只锅的菜，再安排其他菜。',
    ]);
  if (/一[口个]灶|单灶|1[口个]?灶|两个灶|两口灶|2[口个]?灶|双灶/.test(q)) {
    if (/不要|不想|别改|不改/.test(q))
      return answerBase(ctx, q, 'burners', '保留当前灶台设置', [
        `目前仍按 ${ctx.plan.input.burners} 口灶安排，没有作出调整。`,
      ]);
    const burners: 1 | 2 = /两|双|2/.test(q) ? 2 : 1;
    const a = answerBase(
      ctx,
      q,
      'burners',
      burners === 1 ? '可以按一口灶重新排顺序' : '可以按两口灶协调安排',
      [
        `目前设置为 ${ctx.plan.input.burners} 口灶。调整后会重新计算时间，并限制同时加热的步骤数量；已完成步骤和正在运行的计时会保留。`,
        '这会调整页面的安排，不会控制炉灶。',
      ],
    );
    if (ctx.plan.input.burners !== burners) {
      a.action = { kind: 'set-burners', burners };
      a.actionLabel = `改为${burners === 1 ? '一' : '两'}口灶并重排`;
    } else a.paragraphs = [`当前已经是 ${burners} 口灶模式，下一步推荐会遵守这个限制。`];
    return a;
  }
  if (
    /现在.*(?:做|干)|接下来|下一步|先做|顺序|同时做|闲着|等的时候/.test(q) &&
    !/火|水|硬|熟|咸|多少/.test(q)
  ) {
    const next = availableTasks(ctx.plan.tasks, ctx.progress, ctx.now, ctx.plan.input.burners ?? 2),
      active = running.find((t) => t.hands);
    if (active)
      return answerBase(ctx, q, 'next', `先完成：${active.title}`, [
        active.detail,
        ...(running.some((t) => t.passive && t.burner)
          ? ['同时留意正在加热锅具的水量与火候。完成手头这一步后，再按推荐启动下一项。']
          : []),
      ]);
    if (next.length)
      return answerBase(ctx, q, 'next', `下一步建议：${next[0].title}`, [
        `${next[0].dishName}，参考 ${next[0].minutes} 分钟。${next[0].detail}`,
        Object.keys(ctx.progress).length
          ? '点击对应步骤卡开始，页面才会记录这一步的进度或计时。'
          : '食材备齐后，点击“食材已备齐，开始做饭”进入共同备菜步骤。',
      ]);
    if (running.length)
      return answerBase(ctx, q, 'next', '先检查等待步骤，快手菜留到临出锅', [
        ...running.map(
          (t) => `${t.dishName}：${duration(remainingSeconds(t, ctx.progress, ctx.now))}。`,
        ),
        '到点后按该步骤检查状态，再完成对应步骤；暂不自动判定熟度。',
      ]);
    if (ctx.plan.tasks.every((t) => ctx.progress[t.id]?.status === 'done'))
      return answerBase(ctx, q, 'next', '这一餐的步骤已经完成', ['确认炉灶已关火，再盛盘享用。']);
    return answerBase(ctx, q, 'next', '先核对食材，再一起开始', [
      '确认采购清单中的食材与锅具已经备齐，点击“食材已备齐，开始做饭”。',
    ]);
  }
  if (/还要多久|剩多久|剩余|倒计时|几分钟|多久|多长时间/.test(q) && !/硬|没有|缺|水/.test(q)) {
    const explicit = explicitRecipes(q, ctx.plan),
      scope = explicit[0]?.id || ctx.scopeRecipeId || ctx.previousRecipeId;
    const timers = running.filter((t) => t.passive && (!scope || t.recipeId === scope));
    if (timers.length)
      return answerBase(
        ctx,
        q,
        'time',
        '按当前计时来看',
        timers.map(
          (t) =>
            `${t.dishName} · ${t.title}：${duration(remainingSeconds(t, ctx.progress, ctx.now))}${ctx.progress[t.id].extraMinutes ? `（已包含延长的 ${ctx.progress[t.id].extraMinutes} 分钟）` : ''}。`,
        ),
        scope ? recipes.find((r) => r.id === scope) : undefined,
      );
    const rs = resolve(q, ctx);
    if (rs.length === 1) {
      const pending = ctx.plan.tasks.filter(
        (t) => t.recipeId === rs[0].id && ctx.progress[t.id]?.status !== 'done',
      );
      return answerBase(
        ctx,
        q,
        'time',
        pending.length ? '这道菜还没有运行中的等待计时' : '这道菜已标记完成',
        [
          pending.length
            ? `剩余未完成步骤合计参考 ${pending.reduce((n, t) => n + t.minutes, 0)} 分钟，实际还受灶台占用和操作速度影响。`
            : '页面记录不能单独证明熟度，仍需检查实际状态。',
        ],
        rs[0],
      );
    }
    return answerBase(ctx, q, 'time', '目前没有运行中的等待计时', [
      `这一餐计划约 ${ctx.plan.minutes} 分钟，按 ${ctx.plan.input.burners} 口灶估算。开始做饭后，我可以按实际计时回答。`,
    ]);
  }
  if (/预算|买什么|买多少|购买|采购|食材清单/.test(q)) {
    const names = ctx.plan.shopping.lines.map(
      (l) => `${ingredients[l.ingredientId].name} ${amount(l.required, l.ingredientId)}`,
    );
    return answerBase(ctx, q, 'shopping', '按这一餐合并后的用量备菜', [
      names.length
        ? `尚需准备：${names.join('、')}。`
        : '你已经把本餐需要的食材标记为备足，无需重复采购。',
      `已知食材参考费用为 ¥${Math.floor(ctx.plan.shopping.low / 100)}–¥${Math.ceil(ctx.plan.shopping.high / 100)}，来自内部参考值，不是商家报价，也未包含配送等费用。${ctx.plan.shopping.unpricedIngredientIds.length ? `另有 ${ctx.plan.shopping.unpricedIngredientIds.map((id) => ingredients[id].name).join('、')} 尚未估价，当前区间不是整餐总价，不能据此判断预算足够。` : ''}`,
    ]);
  }
  const isHard = /还硬|不软|炖不烂|咬不动|硬怎么办/.test(q),
    rs = resolve(q, ctx, isHard);
  const needsRecipe =
    isHard ||
    /火候|火开|大火|小火|中火|多少.*水|水.{0,6}(?:多少|加|够|量)|加水|水量|烧干|没水|水干|锅干|熟了|熟没|熟透|咸|酸|焦|苦|没有|没带|缺|替代|怎么切|切多大|技巧|注意|怎么做/.test(
      q,
    );
  if (needsRecipe && rs.length !== 1)
    return clarify(ctx, q, isHard ? 'hard' : 'scope', rs.length ? rs : recipes);
  const recipe = rs.length === 1 ? rs[0] : undefined,
    task = recipe ? stepFor(recipe.id, ctx) : undefined;
  const imported = Boolean(recipe && !DISHES.some((d) => d.id === recipe.dishId));
  if (
    imported &&
    recipe &&
    (isHard ||
      /火候|火开|大火|小火|中火|多少.*水|水.{0,6}(?:多少|加|够|量)|加水|水量|烧干|没水|水干|锅干|熟了|熟没|熟透|能吃|粉色|咸|酸|焦|苦|怎么切|切多大|刀工/.test(
        q,
      ))
  )
    return answerBase(
      ctx,
      q,
      'imported-guidance',
      `${recipe.name}：按已核对的这份做法`,
      [
        task?.detail || recipe.steps[0].detail,
        '这份外部菜谱尚无专门验证的答疑规则。请结合原页与实际状态核对，不把其他菜的火候、加水量或补救办法直接套用；计时不能单独证明熟度。',
      ],
      recipe,
    );
  if (isHard && recipe && recipe.steps.some((s) => s.equipment === '蒸锅')) {
    const a = answerBase(
      ctx,
      q,
      'hard',
      `${recipe.name}这份是清蒸做法`,
      [
        '先按本版蒸制步骤检查，不套用慢炖补水和收汁的方法。蒸锅需有足够底水与蒸汽，食物盘内不要照炖菜方式加水。',
        '鸡肉发硬不能保证靠多蒸变嫩。请测最厚处至少约 74°C；未达到继续加热并复测。',
      ],
      recipe,
    );
    a.sources.push(POULTRY_EVIDENCE);
    return a;
  }
  if (isHard && recipe) {
    if (!recipe.ingredients.some((i) => MEAT_IDS.includes(i.id)))
      return answerBase(
        ctx,
        q,
        'hard',
        '这道菜不含需要慢炖的肉类',
        ['请切换到红烧肉或排骨汤，再说说肉块大小、已炖多久和锅里是否还有汤汁。'],
        recipe,
      );
    const timer = ctx.plan.tasks.find(
      (t) =>
        t.recipeId === recipe.id &&
        t.passive &&
        t.burner &&
        (t.waitKind ?? '炖煮') === '炖煮' &&
        ctx.progress[t.id]?.status === 'running',
    );
    const a = answerBase(
      ctx,
      q,
      'hard',
      `${recipe.name}还硬，先别急着收汁`,
      [
        '先检查肉块大小、火力和锅里是否还有足够汤汁。保持小火微沸；汤汁不足且锅没有烧焦时，少量补热水，让肉继续在汤汁中炖。',
        !SOFTENING_IDS.includes(recipe.dishId)
          ? '快炒肉或鸡肉发硬还可能与部位、切块和过度加热有关，不能承诺多炖就会变嫩。先确认最厚处是否熟透，再判断是否需要继续加热。'
          : '可以先增加 10 分钟观察，再检查软烂程度；这只是一次检查间隔，不保证到点就一定软烂。',
      ],
      recipe,
    );
    if (timer && remainingSeconds(timer, ctx.progress, ctx.now) > 300) {
      a.title = `${recipe.name}还在慢炖，先按当前计时观察`;
      a.paragraphs = [
        `当前这一步还剩${duration(remainingSeconds(timer, ctx.progress, ctx.now))}，尚未接近参考结束时间。先按现有计时保持小火并检查水量，不急着收汁或额外延长。`,
        ...a.paragraphs.slice(0, 1),
      ];
    } else if (timer && SOFTENING_IDS.includes(recipe.dishId)) {
      a.action = {
        kind: 'extend-timer',
        taskId: timer.id,
        minutes: 10,
        expectedStartedAt: ctx.progress[timer.id].startedAt,
        expectedExtraMinutes: ctx.progress[timer.id].extraMinutes || 0,
      };
      a.actionLabel = `${recipe.name}延长 10 分钟`;
    } else if (!timer)
      a.paragraphs.push('当前没有这道菜的运行中等待计时，所以不会自动改动已完成步骤。');
    return a;
  }
  if (/火候|火开|大火|小火|中火/.test(q) && recipe) {
    const detail = task?.detail || recipe.steps[0].detail;
    return answerBase(
      ctx,
      q,
      'heat',
      task ? `看这一步：${task.title}` : `${recipe.name}的火候`,
      [
        detail,
        task?.waitKind === '蒸制'
          ? '这一步需要保持充足蒸汽，并留意蒸锅底水；不要照搬慢炖时的小火标准。'
          : task?.waitKind === '腌制'
            ? '这一步是冷藏腌制，不需要开火，按步骤保持冷藏并控制等待时长。'
            : task?.passive
              ? '小火的目标是汤面有轻微、持续的冒泡，避免剧烈翻滚和烧干。'
              : '火力以锅内状态为准；炒糖色、爆香蒜末用小火，焯水先煮开。不要把空锅烧到冒烟。',
      ],
      recipe,
    );
  }
  if (/烧干|没水|水干|锅干/.test(q) && recipe)
    return answerBase(
      ctx,
      q,
      'dry',
      '先停下，确认锅内状态',
      [
        '先关火检查。如果已经有焦味或明显冒烟，停止加热并待锅具冷却后再处理，不要直接往滚烫干锅倒水。',
        '如果只是汤汁偏少、锅里仍有液体且没有焦糊，再少量补热水、转小火继续炖。不要直接照着原计时继续收汁。',
      ],
      recipe,
    );
  if (/多少.*水|水.{0,6}(?:多少|加|够|量)|加水|水量/.test(q) && recipe) {
    const scale = ctx.plan.input.servings / 2;
    let text = recipe.steps.some((s) => s.equipment === '蒸锅')
      ? '蒸锅底水按锅具刻度和说明加足，并留出蒸汽空间；不要把蒸锅的水量直接加进食物盘中。'
      : '按当前步骤少量分次加水，避免一次稀释过多。';
    if (recipe.dishId === 'braised-pork')
      text =
        '慢炖阶段加热水至刚没过肉块，具体毫升数取决于锅径和肉块摆放。中途检查，必要时少量补热水。';
    if (['yam-ribs', 'corn-ribs'].includes(recipe.id))
      text = `本整理版 ${ctx.plan.input.servings} 人份，可从约 ${Math.round(1000 * scale)}–${Math.round(1300 * scale)}ml 热水起步，以没过食材并留出锅内防溢空间为准。锅不够大时分批或换大锅，不能硬按倍数灌满。`;
    if (['tomato-egg-soup', 'seaweed-egg-soup'].includes(recipe.id))
      text = `本版 ${ctx.plan.input.servings} 人份，煮汤水约 ${Math.round(700 * scale)}–${Math.round(900 * scale)}ml 起步，先核对锅内防溢空间。`;
    if (recipe.dishId === 'tomato-eggs')
      text = `番茄出汁足够时可以不额外加水。偏干时可少量加热水，本餐可先从约 ${Math.round(20 * scale)}–${Math.round(50 * scale)}ml 调整。`;
    return answerBase(
      ctx,
      q,
      'water',
      `${recipe.name}的加水方式`,
      [text, '这是本整理版的操作建议；请结合实际锅具、水分蒸发和食材状态调整。'],
      recipe,
    );
  }
  if (/熟了|熟没|熟透|能吃|粉色/.test(q) && recipe) {
    const a = answerBase(
      ctx,
      q,
      'doneness',
      '计时结束后，还要检查食材',
      ['我无法看到食物，也不能仅凭计时、颜色或你点击“完成”判定已经熟透。'],
      recipe,
    );
    if (recipe.ingredients.some((i) => ['chicken', 'wings'].includes(i.id))) {
      a.paragraphs.push(
        '鸡肉请用食物温度计检查最厚处，避开骨头，至少达到约 74°C；没达到就继续加热后复测。',
      );
      a.sources.push(POULTRY_EVIDENCE);
    } else if (recipe.ingredients.some((i) => i.id === 'shrimp' || FISH_IDS.includes(i.id))) {
      a.paragraphs.push(
        recipe.ingredients.some((i) => FISH_IDS.includes(i.id))
          ? '鱼最厚处中心温度至少约 63°C，鱼肉不再透明且易分离；未达到就继续加热后复测。'
          : '检查虾肉最厚处呈珠白色、完全不透明，外壳变红或计时结束不能单独证明熟度。',
      );
      a.sources.push(SEAFOOD_EVIDENCE);
    } else if (recipe.ingredients.some((i) => i.id === 'egg'))
      a.paragraphs.push(
        '本版做法要求蛋液完全凝固，合炒后充分加热。若仍有流动蛋液，继续加热，不按计时直接出锅。',
      );
    else
      a.paragraphs.push(
        '按菜谱检查熟度与口感；肉类更可靠的做法是使用食物温度计，并按对应肉类的食品安全指引核对。',
      );
    return a;
  }
  if (/咸|酸|焦|苦/.test(q) && recipe) {
    let text = '先关小火，少量尝味后再调整，暂时不要追加盐或酱油。';
    if (/咸/.test(q))
      text =
        recipe.id === 'yam-ribs'
          ? '先停止加盐，分次加入热水稀释并重新煮开，再尝味；汤量和风味会改变。不要用糖去假装去掉盐。'
          : '先停止加盐或酱油。带汤汁的菜可少量加热水稀释，或搭配另外准备的无盐食材；后续收汁会再次浓缩盐味。';
    if (/酸/.test(q))
      text =
        '先确认酸味是否来自正常的番茄或醋。正常酸味可少量分次加糖平衡口味，不能去除酸，也不能用调味掩盖异味。';
    if (/焦|苦/.test(q))
      text =
        '先关火，停止继续收汁或炒糖色。明显焦苦的糖色不适合继续裹肉；若只是局部粘底，也不要用力刮焦层混回整锅。';
    return answerBase(
      ctx,
      q,
      'taste',
      `${recipe.name}，先小幅调整`,
      [text, '我无法判断现场程度；如果调整后仍不合适，先停止追加调料，描述现在的汤汁量和味道。'],
      recipe,
    );
  }
  let ingredientQuestion = q;
  for (const alias of recipes.flatMap((r) => r.aliases).sort((a, b) => b.length - a.length))
    ingredientQuestion = ingredientQuestion.split(alias).join(' ');
  const ingredientIn = (text: string) =>
    Object.values(ingredients)
      .filter((i) => text.includes(i.name) || (i.id === 'soy' && /酱油/.test(text)))
      .sort((a, b) => b.name.length - a.name.length)[0];
  const mentioned = ingredientIn(ingredientQuestion) || ingredientIn(q);
  if (/没有|没带|缺|替代/.test(q) && recipe) {
    if (!mentioned)
      return {
        ...answerBase(
          ctx,
          q,
          'missing',
          '你缺的是哪种食材？',
          ['请说出具体名称，例如“红烧肉没有料酒”。'],
          recipe,
        ),
        kind: 'clarify',
      };
    const req = recipe.ingredients.find((i) => i.id === mentioned.id);
    if (!req)
      return answerBase(
        ctx,
        q,
        'missing',
        `${recipe.name}本版不需要${mentioned.name}`,
        ['不用额外添加它。可以点开这道菜的详情核对当前版本的食材。'],
        recipe,
      );
    const a = answerBase(
      ctx,
      q,
      'missing',
      `缺少${mentioned.name}，先看它在这道菜中的作用`,
      [],
      recipe,
    );
    if (imported)
      a.paragraphs = [
        `${mentioned.name}是当前导入配方中的用料；内置规则没有核实这份做法的替代或省略方式。请按原页核对，或补齐后再开始。`,
      ];
    else if (mentioned.id === 'wine')
      a.paragraphs = [
        '这道家常版本可以省略料酒，风味会不同；其余预处理与加热仍按当前做法进行，不需要自行加等量酒精饮料代替。',
        '步骤里提到料酒时可以跳过这一项。采购清单仍保留原配方；如果打算补买，可把它标记为待准备。',
      ];
    else if (
      ['scallion', 'sugar'].includes(mentioned.id) &&
      !(mentioned.id === 'sugar' && recipe.id === 'braised-pork')
    )
      a.paragraphs = [
        `${mentioned.name}在本版中主要用于风味，可酌情省略，口味会改变；先不要自动换成另一种调料。`,
      ];
    else
      a.paragraphs = [
        `${mentioned.name}是这道配方中的明确用料，当前内置规则没有验证等价替换。建议补齐或换一道已收录的菜，避免直接按同重量替换。`,
      ];
    if (ctx.plan.input.pantry.includes(mentioned.id)) {
      a.action = { kind: 'need-ingredient', ingredientId: mentioned.id };
      a.actionLabel = `把${mentioned.name}列入待准备`;
    }
    return a;
  }
  if (mentioned && /多少|用量|几|克|毫升|需要|放/.test(q)) {
    const scoped =
        explicitRecipes(q, ctx.plan)[0] || recipes.find((r) => r.id === ctx.scopeRecipeId),
      list = scoped ? [scoped] : recipes;
    const parts = list.flatMap((r) => {
      const i = r.ingredients.find((x) => x.id === mentioned.id);
      return i ? [`${r.name} ${amount((i.amount * ctx.plan.input.servings) / 2, i.id)}`] : [];
    });
    if (!parts.length)
      return answerBase(
        ctx,
        q,
        'amount',
        `本版不需要${mentioned.name}`,
        ['请按当前菜谱用料核对，无需额外添加。'],
        scoped,
      );
    const total =
      requirementsFor(
        list.map((r) => r.id),
        ctx.plan.input.servings,
        list,
      ).find((i) => i.id === mentioned.id)?.amount || 0;
    return answerBase(
      ctx,
      q,
      'amount',
      `${scoped ? scoped.name : '这一餐'}的${mentioned.name}用量`,
      [
        `${ctx.plan.input.servings} 人份共 ${amount(total, mentioned.id)}。${parts.join('；')}。`,
        mentioned.category === '调味'
          ? '这是整道菜的总量，不是每一步各放一次；调味可少量分次加入，留意生抽、老抽也有咸味。'
          : '采购建议已合并共用食材；去皮、去骨损耗与实际包装还需要你核对。',
      ],
      scoped,
    );
  }
  if (/怎么切|切多大|刀工/.test(q) && recipe) {
    const detail =
      recipe.dishId === 'braised-pork'
        ? '五花肉按本版切约 3 厘米方块，尽量大小接近。'
        : recipe.id === 'yam-ribs'
          ? '山药戴手套去皮后切成相近大小的段；排骨按菜谱准备剁块。'
          : recipe.dishId === 'tomato-eggs'
            ? '番茄去蒂后切成便于入口的相近大小块，鸡蛋单独打散。'
            : '先查看本菜谱的备料说明，食材尽量切成相近大小；生肉与即食食材使用分开的或已清洁的工具。';
    return answerBase(ctx, q, 'cut', `${recipe.name}的备料`, [detail], recipe);
  }
  if (/怎么做|步骤|注意|技巧/.test(q) && recipe)
    return answerBase(
      ctx,
      q,
      'steps',
      task ? task.title : recipe.name,
      [task?.detail || '这道菜已标记完成，可在菜谱详情回看步骤。', ...recipe.tips],
      recipe,
    );
  return {
    ...answerBase(ctx, q, 'unsupported', '这个问题暂不在内置答疑范围', [
      '我目前能结合这餐回答：步骤顺序、参考用时、食材用量、火候、加水、缺料和常见口味问题。请补上菜名与具体情况，例如“红烧肉炖了 40 分钟还硬”。',
    ]),
    kind: 'unsupported',
  };
}
