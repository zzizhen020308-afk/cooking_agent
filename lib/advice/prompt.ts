import {
  remainingSeconds,
  scaledIngredientAmount,
  type Plan,
  type TaskProgress,
} from '../kitchen/engine.ts';
import { ingredientsFor } from '../kitchen/catalog.ts';

/** What the model is told about the current meal. Built in the browser, re-validated on the server. */
export type AdviceMealContext = {
  servings: number;
  burners: number;
  dishes: { name: string; variant: string; ingredients: string[]; steps: string[] }[];
  progress: { done: string[]; running: string[]; next: string[] };
};
export type AdviceHistoryItem = { question: string; answer: string };
export type AdviceRequest = {
  question: string;
  meal: AdviceMealContext;
  history: AdviceHistoryItem[];
  /** The built-in rules already answered this question and the user asked the AI as well. */
  followUp?: boolean;
};

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);

export function buildMealContext(
  plan: Plan,
  progress: TaskProgress,
  now: number,
): AdviceMealContext {
  const units = ingredientsFor(plan.recipes);
  const label = (t: { dishName: string; title: string }) => `${t.dishName}：${t.title}`;
  const done = plan.tasks.filter((t) => progress[t.id]?.status === 'done').map(label);
  const running = plan.tasks
    .filter((t) => progress[t.id]?.status === 'running')
    .map((t) => {
      const left = t.passive ? remainingSeconds(t, progress, now) : 0;
      return (
        label(t) +
        (t.passive
          ? left > 0
            ? `（还剩约 ${Math.ceil(left / 60)} 分钟）`
            : '（已到参考时间）'
          : '（进行中）')
      );
    });
  const next = plan.tasks
    .filter((t) => !progress[t.id])
    .slice(0, 3)
    .map(label);
  return {
    servings: plan.input.servings,
    burners: plan.input.burners ?? 2,
    dishes: plan.recipes.map((r) => ({
      name: r.name,
      variant: r.variantName,
      ingredients: r.ingredients.map((i) => {
        const ingredient = units[i.id];
        const amount = scaledIngredientAmount(
          i.amount,
          plan.input.servings,
          ingredient?.unit ?? 'g',
        );
        return `${ingredient?.name ?? i.id} ${amount}${ingredient?.unit ?? ''}`;
      }),
      steps: r.steps.map(
        (s, i) => `${i + 1}. ${s.title}（约 ${s.minutes} 分钟）：${clip(s.detail, 120)}`,
      ),
    })),
    progress: { done, running, next },
  };
}

const MAX = {
  question: 240,
  history: 3,
  historyText: 600,
  dishes: 6,
  lines: 40,
  line: 200,
  progress: 20,
};
const strList = (v: unknown, maxItems: number, maxLen: number): string[] | null =>
  Array.isArray(v) &&
  v.length <= maxItems &&
  v.every((x) => typeof x === 'string' && x.length <= maxLen)
    ? (v as string[])
    : null;

/** Validates an untrusted request body. Returns null when anything is missing, the wrong type or too large. */
export function parseAdviceRequest(body: unknown): AdviceRequest | null {
  if (!body || typeof body !== 'object') return null;
  const { question, meal, history, followUp } = body as Record<string, unknown>;
  if (followUp !== undefined && typeof followUp !== 'boolean') return null;
  if (typeof question !== 'string' || !question.trim() || question.length > MAX.question)
    return null;
  if (!meal || typeof meal !== 'object') return null;
  const m = meal as Record<string, unknown>,
    p = m.progress as Record<string, unknown> | undefined;
  if (
    !Number.isInteger(m.servings) ||
    (m.servings as number) < 1 ||
    (m.servings as number) > 20 ||
    ![1, 2].includes(m.burners as number)
  )
    return null;
  if (!Array.isArray(m.dishes) || !m.dishes.length || m.dishes.length > MAX.dishes) return null;
  const dishes: AdviceMealContext['dishes'] = [];
  for (const d of m.dishes as Record<string, unknown>[]) {
    const ingredients = strList(d?.ingredients, MAX.lines, MAX.line),
      steps = strList(d?.steps, MAX.lines, MAX.line);
    if (
      typeof d?.name !== 'string' ||
      d.name.length > 40 ||
      typeof d.variant !== 'string' ||
      d.variant.length > 40 ||
      !ingredients ||
      !steps
    )
      return null;
    dishes.push({ name: d.name, variant: d.variant, ingredients, steps });
  }
  const done = strList(p?.done, MAX.lines, MAX.line),
    running = strList(p?.running, MAX.progress, MAX.line),
    next = strList(p?.next, MAX.progress, MAX.line);
  if (!done || !running || !next) return null;
  const hist = history === undefined ? [] : history;
  if (!Array.isArray(hist) || hist.length > MAX.history) return null;
  const items: AdviceHistoryItem[] = [];
  for (const h of hist as Record<string, unknown>[]) {
    if (
      typeof h?.question !== 'string' ||
      typeof h.answer !== 'string' ||
      h.question.length > MAX.question ||
      h.answer.length > MAX.historyText
    )
      return null;
    items.push({ question: h.question, answer: h.answer });
  }
  return {
    question: question.trim(),
    meal: {
      servings: m.servings as number,
      burners: m.burners as number,
      dishes,
      progress: { done, running, next },
    },
    history: items,
    ...(followUp ? { followUp: true } : {}),
  };
}

export const SYSTEM_PROMPT = `你是“掌勺”网站的烹饪助手，正在陪用户做下面这一餐。用简体中文回答。

规则：
- 只回答与这一餐做饭相关的问题：步骤、火候、替换食材、口味调整、时间安排、厨具用法等。与做饭无关的问题，礼貌说明只能回答做饭相关问题。
- 用量以“本餐信息”里给出的数字为准，不要编造不同的用量；需要估计时明确说是估计。
- 你看不到食物，不能判断是否熟透或是否变质。涉及熟度时，给出可观察的判断方法（例如肉汁颜色、中心温度）并提醒以实际情况为准；禽肉中心温度至少 74°C。
- 不判断过敏、食物中毒、变质或孕妇、婴幼儿等特殊人群能否食用，建议咨询专业人士。遇到起火、烫伤等紧急情况，先让用户确保安全。
- 你不能修改页面上的计划、计时或清单；如果用户想延长计时或改灶台，告诉他可以直接说“延长 10 分钟”“只有一口灶”，内置功能会处理。
- 回答简短：3–6 句，或不超过 5 条要点。用纯文本，不用 Markdown 标题、加粗或表格。`;

export function buildMessages(req: AdviceRequest) {
  const m = req.meal;
  const meal = [
    `人数：${m.servings} 人；灶台：${m.burners} 口`,
    ...m.dishes.map(
      (d) =>
        `【${d.name} · ${d.variant}】\n用量：${d.ingredients.join('、')}\n步骤：\n${d.steps.join('\n')}`,
    ),
    `已完成：${m.progress.done.join('；') || '无'}`,
    `进行中：${m.progress.running.join('；') || '无'}`,
    `接下来：${m.progress.next.join('；') || '无'}`,
  ].join('\n\n');
  return [
    { role: 'system' as const, content: `${SYSTEM_PROMPT}\n\n本餐信息：\n${meal}` },
    ...req.history.flatMap((h) => [
      { role: 'user' as const, content: h.question },
      { role: 'assistant' as const, content: h.answer },
    ]),
    {
      role: 'user' as const,
      content: req.followUp
        ? `${req.question}\n\n（掌勺的内置规则刚才已经回答过这个问题，见上一轮。请在此基础上补充更具体的做法或需要注意的地方，不必重复已经说过的内容；如果内置回答有不妥，直接指出。）`
        : req.question,
    },
  ];
}

/** The model is asked for plain text; strip any Markdown it adds anyway and split into paragraphs. */
export const answerParagraphs = (text: string) =>
  text
    .replace(/\*\*|__|^#+\s*/gm, '')
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
