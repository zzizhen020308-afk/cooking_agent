import type { RecipeStep } from './catalog.ts';

/**
 * Turns one-line-per-step HowToCook operations into cookable steps.
 *
 * Source recipes list every small action on its own line ("倒入清水", "放入青椒"), and many of
 * those lines name no pot or heat. Read one by one they look like off-stove work, which lets the
 * scheduler slip another dish into a pan that is still cooking. This module follows the pan from
 * line to line, then merges consecutive lines that happen at the same place into one step.
 */

/** A planned step that remembers which source lines (0-based) it was built from. */
export type PlannedSourceStep = RecipeStep & { sources?: number[] };
export type SourceLine = { text: string; section?: string };

/** Merged step text is the source lines in order, one per line, so it can be checked against the source. */
export const joinSourceSteps = (texts: string[]) => texts.join('\n');

/** Lines that leave the pan empty or off. Lifting out aromatics ("捞出葱姜") does not count. */
const END_OF_POT = /关火|出锅|起锅|盛出|盛盘|装盘|捞出.{0,6}(?:沥干|备用|装盘|放入.{0,4}碗)/;
const RESUME_POT = /重新开火|再开火|重新起锅/;
const ADDS_TO_POT =
  /倒入|放入|加入|下入|淋入|撒入|烹入|调味|加盐|翻匀|拌匀|炒匀|兜炒|收汁|焖|煮|搅拌|翻身|翻面|盖上|转[大中小]火|开[大中小]火/;
const PREP_ONLY = /切|剁|洗净|拍碎|打散|去皮|去蒂/;
/** Lines that are advice or optional extras, not actions that take time. */
const ASIDE =
  /^(?:注意|提示|小贴士)[:：]|^可选[:：]|^(?:可以|可)考虑|^可以额外|^依据口味可|^(?:如果|若)|^这一步(?:针对|适用|是)/;
const MAX_LINES_PER_STEP = 8;

/** First short clause of a line, e.g. "炒糖色：锅里倒入底油…" → "炒糖色". */
const shortTitle = (text: string) =>
  text
    .replace(/^(?:\d+[.、]\s*)/, '')
    .split(/[：:，,。；;（(、\n]/)[0]
    .trim()
    .slice(0, 10);

function titleFor(texts: string[], section?: string, wholeSection?: boolean) {
  if (section && wholeSection) return section.slice(0, 20);
  const parts = texts
    .filter((t) => !ASIDE.test(t))
    .map(shortTitle)
    .filter(Boolean);
  const shown = parts.slice(0, 3).join('、');
  return parts.length > 3 ? `${shown}等` : shown || shortTitle(texts[0]);
}

/**
 * Follows the pan across lines: a line that only adds something ("倒入清水") while a pan is on the
 * heat stays on that pan, until the pan is emptied or switched off.
 */
export function followPan(lines: SourceLine[], planned: RecipeStep[]): RecipeStep[] {
  let pan: RecipeStep['equipment'] | null = null;
  return planned.map((step, i) => {
    const text = lines[i].text;
    let s = step;
    if (!s.burner && !s.passive && pan) {
      const prepOnly = PREP_ONLY.test(text) && !/锅/.test(text);
      if (!prepOnly && (ADDS_TO_POT.test(text) || ASIDE.test(text)))
        s = { ...s, burner: true, equipment: pan };
    }
    if (s.passive && !s.burner) pan = null;
    else if (s.burner) pan = s.equipment ?? pan;
    if (END_OF_POT.test(text) && !RESUME_POT.test(text)) pan = null;
    return s;
  });
}

/**
 * Merges consecutive lines in the same section that happen at the same place (all off the stove,
 * or all in the same pan). Waiting steps (simmer, steam, soak, marinate) and lines with a stated
 * duration of 3+ minutes stay on their own so they get a timer; emptying the pan ends a step;
 * asides join the step before them and add no time.
 */
export function mergeSourceSteps(lines: SourceLine[], planned: RecipeStep[]): PlannedSourceStep[] {
  type Group = {
    steps: RecipeStep[];
    texts: string[];
    sources: number[];
    section?: string;
    closed: boolean;
  };
  const groups: Group[] = [];
  planned.forEach((step, i) => {
    const line = lines[i],
      last = groups.at(-1),
      lastStep = last?.steps.at(-1);
    const samePlace =
      lastStep &&
      ((!lastStep.burner && !step.burner) ||
        (lastStep.burner && step.burner && lastStep.equipment === step.equipment));
    const aside = ASIDE.test(line.text);
    const timedOnItsOwn = step.timingBasis === 'source' && step.minutes >= 3;
    const joinable =
      last &&
      !step.passive &&
      !lastStep!.passive &&
      last.section === line.section &&
      last.steps.length < MAX_LINES_PER_STEP &&
      (aside || (!last.closed && samePlace && !timedOnItsOwn));
    const group: Group = joinable
      ? last!
      : { steps: [], texts: [], sources: [], section: line.section, closed: false };
    group.steps.push(
      aside && joinable
        ? { ...step, burner: lastStep!.burner, equipment: lastStep!.equipment }
        : step,
    );
    group.texts.push(line.text);
    group.sources.push(i);
    if (step.burner && END_OF_POT.test(line.text) && !RESUME_POT.test(line.text))
      group.closed = true;
    else if (timedOnItsOwn) group.closed = true;
    if (!joinable) groups.push(group);
  });
  return groups.map((g) => {
    if (g.steps.length === 1) return { ...g.steps[0], sources: g.sources };
    const first = g.steps[0];
    const wholeSection =
      g.section !== undefined &&
      lines.filter((l) => l.section === g.section).length === g.steps.length;
    const minutes = Math.max(
      1,
      Math.ceil(
        g.steps.reduce(
          (sum, s, k) =>
            sum + (s.timingBasis !== 'source' && ASIDE.test(g.texts[k]) ? 0 : s.minutes),
          0,
        ),
      ),
    );
    const step: PlannedSourceStep = {
      title: titleFor(g.texts, g.section, wholeSection),
      detail: joinSourceSteps(g.texts),
      minutes,
      // Asides take no time, so they do not turn a step's source timing into an estimate.
      timingBasis: g.steps.every((s, k) => s.timingBasis === 'source' || ASIDE.test(g.texts[k]))
        ? 'source'
        : 'estimated',
      sources: g.sources,
    };
    if (first.burner) {
      step.burner = true;
      step.equipment = first.equipment;
    }
    return step;
  });
}

/**
 * True when the planned steps cover every source line exactly once, in order, with unchanged text.
 * Steps without `sources` are treated as one source line each.
 */
export function plannedStepsMatchSource(sourceSteps: string[], planned: PlannedSourceStep[]) {
  let next = 0;
  for (const [i, step] of planned.entries()) {
    const sources = step.sources ?? [i];
    if (!sources.length || sources.some((s, k) => s !== next + k)) return false;
    if (step.detail !== joinSourceSteps(sources.map((s) => sourceSteps[s]))) return false;
    next += sources.length;
  }
  return next === sourceSteps.length;
}
