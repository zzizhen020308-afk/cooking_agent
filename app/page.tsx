'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  BellRing,
  BookOpen,
  Check,
  ChefHat,
  ChevronDown,
  ChevronRight,
  Clock,
  CookingPot,
  Copy,
  Download,
  Flame,
  Leaf,
  MessageCircle,
  Minus,
  Plus,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Timer,
  Utensils,
  X,
} from 'lucide-react';
import {
  DEFAULT_PANTRY,
  DISHES,
  RECIPES,
  ingredientsFor,
  equipmentFor,
  stepDetailFor,
  recipesForDish,
  recipeLabel,
  dishArt,
  type Recipe,
} from '@/lib/kitchen/catalog';
import {
  scaledIngredientAmount,
  availableTasks,
  changeBurners,
  createPlan,
  createPlanWithImports,
  parseMealRequest,
  extendTimer,
  switchRecipe,
  remainingSeconds,
  shoppingText,
  type Plan,
  type Task,
  type TaskProgress,
} from '@/lib/kitchen/engine';
import { readRecipeSnapshots, type PlannedRecipe } from '@/lib/kitchen/snapshots';
import { useCookingAlerts } from '@/hooks/use-cooking-alerts';
import { OnlineRecipes } from '@/components/kitchen/online-recipes';
import { planKey, type AdviceAnswer } from '@/lib/kitchen/advisor';
import { BUYING_TIPS, CONTENT_VERSION } from '@/lib/kitchen/sources';
import { SourceNote } from '@/components/kitchen/source-note';
import { RecipeVariants } from '@/components/kitchen/recipe-variants';
import { RecipePicker } from '@/components/kitchen/recipe-picker';
import { CookingHelp } from '@/components/kitchen/cooking-help';
const DEFAULT = {
  request: '我今天想做红烧肉、番茄炒蛋、山药排骨汤',
  servings: 2,
  budget: 10000,
  pantry: DEFAULT_PANTRY,
  burners: 2 as const,
  availableMinutes: 120,
};
const STORAGE_KEY = 'zhangshao.kitchen.v3';
const IMPORTS_KEY = 'zhangshao.imported.v1';
type Screen = 'plan' | 'shop' | 'cook';
type VariantReturn = { dishId: string; returnToMenu?: boolean };
type Modal =
  | { type: 'recipe'; recipe: Recipe; returnToMenu?: boolean; returnToVariants?: VariantReturn }
  | { type: 'variants'; dishId: string; returnToMenu?: boolean }
  | { type: 'online'; query: string; fromMenu?: boolean; pendingRequest?: string }
  | { type: 'menu' }
  | { type: 'reset' }
  | { type: 'sources' }
  | null;
const fmtRange = (low: number, high: number) =>
  low === 0 && high === 0 ? '0' : `${Math.floor(low / 100)}–${Math.ceil(high / 100)}`;
function Dialog({
  title,
  children,
  onClose,
  wide = false,
  library = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  library?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      d?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? 'wide' : ''} ${library ? 'library-dialog' : ''}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-label={title}
    >
      <div className="dialog-title">
        <h2>{title}</h2>
        <button className="icon-button" aria-label="关闭对话框" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function restoreProgress(plan: Plan, raw: unknown): TaskProgress {
  const progress: TaskProgress = {};
  if (!raw || typeof raw !== 'object') return progress;
  for (const t of plan.tasks) {
    const x = (raw as TaskProgress)[t.id];
    if (
      !x ||
      !['running', 'done'].includes(x.status) ||
      !Number.isFinite(x.startedAt) ||
      x.startedAt < 0 ||
      t.dependsOn.some((id) => progress[id]?.status !== 'done')
    )
      continue;
    const extra =
      typeof x.extraMinutes === 'number' &&
      Number.isFinite(x.extraMinutes) &&
      x.extraMinutes >= 0 &&
      x.extraMinutes <= 180
        ? x.extraMinutes
        : 0;
    const running = plan.tasks.filter((z) => progress[z.id]?.status === 'running');
    if (
      x.status === 'running' &&
      ((t.hands && running.some((z) => z.hands)) ||
        (t.burner && running.filter((z) => z.burner).length >= (plan.input.burners ?? 2)) ||
        (t.equipment && running.some((z) => z.equipment === t.equipment)))
    )
      continue;
    progress[t.id] = {
      status: x.status,
      startedAt: x.startedAt,
      extraMinutes: extra,
      ...(Number.isFinite(x.deadlineAt) ? { deadlineAt: x.deadlineAt } : {}),
      ...(Number.isFinite(x.finishedAt) ? { finishedAt: x.finishedAt } : {}),
    };
  }
  return progress;
}
export default function Kitchen() {
  const [request, setRequest] = useState(DEFAULT.request),
    [servings, setServings] = useState(2),
    [budget, setBudget] = useState('100'),
    [pantry, setPantry] = useState<string[]>([...DEFAULT_PANTRY]),
    [burners, setBurners] = useState<1 | 2>(2),
    [timeBudget, setTimeBudget] = useState('120');
  const [plan, setPlan] = useState<Plan | null>(null),
    [screen, setScreen] = useState<Screen>('plan'),
    [modal, setModal] = useState<Modal>(null),
    [selection, setSelection] = useState<string[]>([]),
    [menuChoices, setMenuChoices] = useState<Record<string, string>>({});
  const [imports, setImports] = useState<PlannedRecipe[]>([]);
  const [progress, setProgress] = useState<TaskProgress>({}),
    [cooking, setCooking] = useState(false),
    [offset, setOffset] = useState(0),
    [now, setNow] = useState(0),
    [ready, setReady] = useState(false),
    [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [pantryOpen, setPantryOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(IMPORTS_KEY);
      if (raw && raw.length <= 500000) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          const valid: PlannedRecipe[] = [];
          for (const item of list.slice(0, 20))
            try {
              if (!DISHES.some((d) => d.id === item?.dishId))
                valid.push(...readRecipeSnapshots([item], [item.dishId]));
            } catch {}
          // eslint-disable-next-line react-hooks/set-state-in-effect -- Restore imported recipes once after mount; reading localStorage during render would break hydration.
          setImports((previous) => [
            ...valid.filter((r) => !previous.some((p) => p.dishId === r.dishId)),
            ...previous,
          ]);
        }
      }
    } catch {
      setNotice('本机导入库暂时无法读取，当前菜单仍可使用。');
    }
  }, []);
  useEffect(() => {
    if (ready)
      try {
        localStorage.setItem(IMPORTS_KEY, JSON.stringify(imports.slice(-20)));
      } catch {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- Only sets state when the browser refuses the write, to tell the user.
        setNotice('本机导入库未能保存，请保留当前页面。');
      }
  }, [ready, imports]);
  useEffect(() => {
    let restored = false;
    try {
      const text =
        localStorage.getItem(STORAGE_KEY) ||
        localStorage.getItem('zhangshao.kitchen.v2') ||
        localStorage.getItem('zhangshao.kitchen.v1');
      if (text) {
        const saved = JSON.parse(text);
        if ([1, 2, 3].includes(saved.version) && saved.input) {
          if (saved.version === 3 && !Array.isArray(saved.recipes)) throw new Error('缺少本餐做法');
          const p = createPlan(
            saved.input,
            Number.isFinite(saved.createdAt) ? saved.createdAt : Date.now(),
            saved.version === 3 ? saved.recipes : undefined,
          );
          // eslint-disable-next-line react-hooks/set-state-in-effect -- Restore the saved meal once after mount; reading localStorage during render would break hydration.
          setPlan(p);
          setRequest(p.input.request);
          setServings(p.input.servings);
          setBudget(String(p.input.budget / 100));
          setTimeBudget(String(p.input.availableMinutes));
          setBurners(p.input.burners ?? 2);
          setPantry(p.input.pantry);
          const valid = restoreProgress(p, saved.progress);
          setProgress(valid);
          setCooking(Boolean(saved.cooking) && Object.keys(valid).length > 0);
          setOffset(Number.isFinite(saved.offset) && saved.offset >= 0 ? saved.offset : 0);
          if (saved.cooking && Object.keys(valid).length) setScreen('cook');
          restored = true;
        }
      }
    } catch {
      setNotice('保存的这餐未能恢复，请重新核对菜单和所选做法。');
    }
    if (!restored) setPlan(createPlan(DEFAULT));
    setNow(Date.now());
    setReady(true);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => {
    if (ready && plan)
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            version: 3,
            input: plan.input,
            recipes: plan.recipes,
            createdAt: plan.createdAt,
            progress,
            cooking,
            offset,
          }),
        );
      } catch {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- Only sets state when the browser refuses the write, to tell the user.
        setNotice('本机存储不可用；保持页面打开可以继续使用。');
      }
  }, [ready, plan, progress, cooking, offset]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 4500);
    return () => clearTimeout(t);
  }, [notice]);
  const recipes = plan?.recipes || [],
    doneCount = Object.values(progress).filter((x) => x.status === 'done').length,
    allDone = Boolean(plan && doneCount === plan.tasks.length),
    locked = cooking && !allDone,
    clock = now + offset;
  const alerts = useCookingAlerts({
    active: cooking && !allDone,
    tasks: plan?.tasks ?? [],
    progress,
    clock,
    onDue: (d) => setNotice(d.title),
  });
  const INGREDIENTS = ingredientsFor([
    ...imports,
    ...recipes,
    ...(modal?.type === 'recipe' ? [modal.recipe] : []),
  ]);
  const fmtAmount = (n: number, id: string) =>
    `${scaledIngredientAmount(n, 2, INGREDIENTS[id]?.unit || 'g')}${INGREDIENTS[id]?.unit || ''}`;
  const mealLibrary = () => [
    ...imports.filter((r) => !recipes.some((s) => s.dishId === r.dishId)),
    ...recipes,
  ];
  const dishName = (id: string) =>
    DISHES.find((d) => d.id === id)?.name ||
    imports.find((r) => r.dishId === id)?.name ||
    recipes.find((r) => r.dishId === id)?.name ||
    '';
  const running = plan?.tasks.filter((t) => progress[t.id]?.status === 'running') || [],
    active = running.find((t) => t.hands),
    passive = running.filter((t) => t.passive),
    available = plan ? availableTasks(plan.tasks, progress, clock, plan.input.burners ?? 2) : [];
  /** After a new plan, bring the menu into view if it is below the fold (on phones it sits under the request form). */
  function revealMeal() {
    requestAnimationFrame(() => {
      const el = document.getElementById('meal-result');
      if (el && el.getBoundingClientRect().top > window.innerHeight * 0.6)
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
  function switchScreen(next: Screen) {
    setScreen(next);
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function applyPlan(p: Plan) {
    setPlan(p);
    setRequest(p.input.request);
    setServings(p.input.servings);
    setBudget(String(p.input.budget / 100));
    setPantry(p.input.pantry);
    setBurners(p.input.burners ?? 2);
    setTimeBudget(String(p.input.availableMinutes));
    setProgress({});
    setCooking(false);
    setOffset(0);
    setError('');
  }
  function mealInput(raw = request) {
    const b = raw.match(/(?:预算|不超过|控制在)\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*(?:元|块)?/),
      n = raw.match(/(\d+)\s*人(?:份)?/);
    return {
      request: raw,
      servings: n ? Number(n[1]) : servings,
      budget: Math.round(Number(b ? b[1] : budget) * 100),
      pantry,
      burners,
      availableMinutes: Number(timeBudget),
      recipeChoices: plan?.input.recipeChoices,
    };
  }
  function generate() {
    if (locked) {
      setError('这餐正在做，完成或结束本次烹饪后再安排新菜单。');
      return;
    }
    try {
      const missing = parseMealRequest(request, mealLibrary()).unknown;
      if (missing.length) {
        setError('');
        setModal({ type: 'online', query: missing[0], pendingRequest: request });
        return;
      }
      applyPlan(createPlanWithImports(mealInput(), mealLibrary()));
      setScreen('plan');
      setNotice('菜谱、备菜清单和做饭顺序已更新。');
      revealMeal();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function importRecipe(recipe: PlannedRecipe) {
    if (locked) return;
    const library = [...imports.filter((r) => r.dishId !== recipe.dishId), recipe].slice(-20);
    setImports(library);
    if (modal?.type !== 'online') return;
    if (modal.fromMenu) {
      if (!selection.includes(recipe.dishId) && selection.length >= 4) {
        setNotice('已保存到本机，每餐最多四道，请先移除一道再选。');
        setModal({ type: 'menu' });
        return;
      }
      setSelection((ids) => (ids.includes(recipe.dishId) ? ids : [...ids, recipe.dishId]));
      setMenuChoices((c) => ({ ...c, [recipe.dishId]: recipe.id }));
      setModal({ type: 'menu' });
      return;
    }
    const raw =
      modal.pendingRequest ||
      [...recipes.filter((r) => r.dishId !== recipe.dishId).map((r) => r.name), recipe.name].join(
        '、',
      );
    const collection = [
      ...library,
      ...recipes.filter((r) => !library.some((s) => s.dishId === r.dishId)),
    ];
    try {
      const missing = parseMealRequest(raw, collection).unknown;
      if (missing.length) {
        setModal({ type: 'online', query: missing[0], pendingRequest: raw });
        setNotice('已保存这份，继续选择下一道未收录的菜。');
        return;
      }
      applyPlan(
        createPlanWithImports(
          {
            ...mealInput(raw),
            recipeChoices: { ...plan?.input.recipeChoices, [recipe.dishId]: recipe.id },
          },
          collection,
        ),
      );
      setModal(null);
      setScreen('plan');
      setNotice('已保存来源，并更新食材清单和做饭顺序。');
      revealMeal();
    } catch (e) {
      setModal(null);
      setError((e as Error).message);
      setNotice('菜谱已保存到本机，可从菜谱库重新选择。');
    }
  }
  function openMenu() {
    if (locked) {
      setNotice('先完成或结束本次烹饪，再换菜单。');
      return;
    }
    setSelection(plan?.dishIds || []);
    setMenuChoices({ ...plan?.input.recipeChoices });
    setModal({ type: 'menu' });
  }
  function applyMenu() {
    try {
      applyPlan(
        createPlanWithImports(
          {
            request: selection.map(dishName).join('、'),
            servings,
            budget: Math.round(Number(budget) * 100),
            pantry,
            burners,
            availableMinutes: Number(timeBudget),
            recipeChoices: menuChoices,
          },
          mealLibrary(),
        ),
      );
      setModal(null);
      setScreen('plan');
    } catch (e) {
      setNotice((e as Error).message);
    }
  }
  function togglePantry(id: string) {
    if (!plan || locked) return;
    const next = pantry.includes(id) ? pantry.filter((x) => x !== id) : [...pantry, id];
    applyPlan(createPlan({ ...plan.input, pantry: next }, Date.now(), plan.recipes));
  }
  async function copyList() {
    if (!plan) return;
    try {
      await navigator.clipboard.writeText(shoppingText(plan));
      setNotice('备菜清单已复制，可自行带到买菜 App 或菜市场。');
    } catch {
      downloadList();
      setNotice('已下载备菜清单。');
    }
  }
  function downloadList() {
    if (!plan) return;
    const url = URL.createObjectURL(
      new Blob([shoppingText(plan)], { type: 'text/plain;charset=utf-8' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = '掌勺-备菜清单.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function startCooking() {
    alerts.enable();
    setCooking(true);
    setProgress({ prep: { status: 'running', startedAt: clock } });
    setScreen('cook');
  }
  function startTask(t: Task) {
    if (
      plan &&
      availableTasks(plan.tasks, progress, clock, plan.input.burners ?? 2).some(
        (x) => x.id === t.id,
      )
    )
      setProgress((p) => ({ ...p, [t.id]: { status: 'running', startedAt: clock } }));
  }
  function completeTask(t: Task) {
    if (!progress[t.id] || (t.passive && remainingSeconds(t, progress, clock) > 0)) return;
    setProgress((p) => ({ ...p, [t.id]: { ...p[t.id], status: 'done', finishedAt: clock } }));
  }
  function addMinutes(t: Task, n: number) {
    if (!plan) return;
    try {
      setProgress(extendTimer(plan.tasks, progress, t.id, n, { now: clock }));
    } catch (e) {
      setNotice((e as Error).message);
    }
  }
  function applyAdvice(answer: AdviceAnswer) {
    if (!plan || answer.planKey !== planKey(plan))
      throw new Error('计划已经变化，请重新询问当前情况。');
    const a = answer.action;
    if (!a) throw new Error('这条回答没有可执行的调整。');
    if (a.kind === 'extend-timer') {
      if (!Number.isFinite(a.expectedExtraMinutes))
        throw new Error('这条计时建议需要刷新，请重新询问。');
      setProgress(
        extendTimer(plan.tasks, progress, a.taskId, a.minutes, {
          expectedStartedAt: a.expectedStartedAt,
          expectedExtraMinutes: a.expectedExtraMinutes,
          now: clock,
        }),
      );
      return `已为这一步延长 ${a.minutes} 分钟，其他计时保留。`;
    }
    if (a.kind === 'set-burners') {
      const p = changeBurners(plan, progress, a.burners);
      setPlan(p);
      setBurners(a.burners);
      return `已改为 ${a.burners} 口灶，计划约 ${p.minutes} 分钟，原进度已保留。`;
    }
    if (a.kind === 'need-ingredient') {
      if (!INGREDIENTS[a.ingredientId]) throw new Error('未识别的食材。');
      const next = plan.input.pantry.filter((id) => id !== a.ingredientId);
      setPlan(createPlan({ ...plan.input, pantry: next }, plan.createdAt, plan.recipes));
      setPantry(next);
      return `${INGREDIENTS[a.ingredientId].name}已列入待准备，步骤与计时保留。`;
    }
    throw new Error('这项操作暂不支持。');
  }
  function chooseVariant(recipe: Recipe, returnToMenu = false) {
    if (locked) {
      setNotice('这餐正在做，完成或结束后再换做法。');
      return;
    }
    if (returnToMenu) {
      if (!selection.includes(recipe.dishId) && selection.length >= 4) {
        setNotice('每餐最多选 4 道，先移除一道再选。');
        return;
      }
      setMenuChoices((c) => ({ ...c, [recipe.dishId]: recipe.id }));
      setSelection((ids) => (ids.includes(recipe.dishId) ? ids : [...ids, recipe.dishId]));
      setModal({ type: 'menu' });
      setNotice(`${recipe.name}已选${recipe.variantName}，点击“就吃这些”确认菜单。`);
      return;
    }
    if (!plan) return;
    try {
      applyPlan(switchRecipe(plan, recipe.dishId, recipe.id, progress));
      setModal(null);
      setScreen('plan');
      setNotice(`已换成${recipe.variantName}，食材清单、预算和做饭顺序已更新。`);
    } catch (e) {
      setNotice((e as Error).message);
    }
  }
  function closeRecipe() {
    if (modal?.type !== 'recipe') return;
    setModal(
      modal.returnToVariants
        ? { type: 'variants', ...modal.returnToVariants }
        : modal.returnToMenu
          ? { type: 'menu' }
          : null,
    );
  }
  function resetCooking() {
    setCooking(false);
    setProgress({});
    setOffset(0);
    setModal(null);
    setNotice('已结束本次引导，请自行确认灶台已经关火。');
  }
  const detailServings =
    modal?.type === 'recipe' && (modal.returnToMenu || modal.returnToVariants?.returnToMenu)
      ? servings
      : plan?.input.servings || servings;
  const tabs = [
    { id: 'plan' as const, label: '选好菜单', icon: Utensils },
    { id: 'shop' as const, label: '备菜清单', icon: ShoppingBag },
    { id: 'cook' as const, label: '陪你做饭', icon: CookingPot },
  ];
  return (
    <div className="app-shell">
      <header className="topbar">
        <a
          className="brand"
          href="#"
          aria-label="掌勺首页"
          onClick={(e) => {
            e.preventDefault();
            switchScreen('plan');
          }}
        >
          <span className="brand-mark">
            <CookingPot size={26} strokeWidth={1.65} />
            <Leaf className="brand-leaf" size={12} />
          </span>
          <span className="brand-name">
            掌勺<span>把日子，做成好滋味</span>
          </span>
        </a>
        <nav className="main-nav" aria-label="主导航">
          {tabs.map((t, i) => (
            <button
              key={t.id}
              className={screen === t.id ? 'active' : ''}
              onClick={() => switchScreen(t.id)}
            >
              <t.icon size={16} />
              {t.label}
              {t.id === 'cook' && locked ? (
                <span className="live-dot" />
              ) : (
                <span className="nav-number">0{i + 1}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="header-meta">
          <span className="demo-pill">本地优先 · 可导入</span>
        </div>
      </header>
      <main className="main-wrap">
        <div className="page-heading">
          <div>
            <h1>
              {screen === 'plan' ? (
                <>
                  想吃的，<em>安排上。</em>
                </>
              ) : screen === 'shop' ? (
                <>
                  把这一餐，<em>备齐了。</em>
                </>
              ) : (
                <>
                  厨房里，<em>一起从容。</em>
                </>
              )}
            </h1>
            <p>
              {screen === 'plan'
                ? '从想吃什么，到热乎上桌。把一餐的顺序，慢慢理清。'
                : screen === 'shop'
                  ? '按菜谱合并用量，看看家里已有的，再带着清单去买。'
                  : '知道你做到哪一步，也陪你处理厨房里的小问题。'}
            </p>
          </div>
        </div>

        <div className={`workspace ${screen === 'cook' ? 'cooking-workspace' : ''}`}>
          <section className="workspace-main">
            {screen === 'plan' && (
              <>
                <section className="request-card">
                  <div className="section-kicker">
                    <span className="small-spark">
                      <Sparkles size={15} />
                    </span>
                    今天，想吃点什么？
                    <button className="library-entry" disabled={locked} onClick={openMenu}>
                      <BookOpen size={13} />
                      菜谱库 · {DISHES.length} 道<ArrowUpRight size={12} />
                    </button>
                  </div>
                  <label className="sr-only" htmlFor="meal-request">
                    想做的菜
                  </label>
                  <textarea
                    id="meal-request"
                    ref={inputRef}
                    value={request}
                    maxLength={300}
                    disabled={locked}
                    onChange={(e) => {
                      setRequest(e.target.value);
                      setError('');
                    }}
                    rows={2}
                    placeholder="比如：红烧肉、番茄炒蛋、山药排骨汤"
                  />
                  <div className="request-bottom">
                    <div className="meal-controls">
                      <div className="serving-control">
                        <span>用餐</span>
                        <button
                          className="mini-button"
                          aria-label="减少一人"
                          disabled={servings <= 1 || locked}
                          onClick={() => setServings((s) => s - 1)}
                        >
                          <Minus size={13} />
                        </button>
                        <b>{servings}</b>
                        <button
                          className="mini-button"
                          aria-label="增加一人"
                          disabled={servings >= 6 || locked}
                          onClick={() => setServings((s) => s + 1)}
                        >
                          <Plus size={13} />
                        </button>
                        <span>人</span>
                      </div>
                      <span className="control-divider" />
                      <label className="budget-control" htmlFor="budget">
                        预算<span>¥</span>
                        <input
                          id="budget"
                          type="number"
                          min="10"
                          max="1000"
                          step="0.01"
                          value={budget}
                          disabled={locked}
                          onChange={(e) => setBudget(e.target.value)}
                        />
                      </label>
                    </div>
                    <button className="primary" disabled={locked} onClick={generate}>
                      帮我安排这一餐
                      <ArrowRight size={17} />
                    </button>
                  </div>
                  <div className="kitchen-controls">
                    <label htmlFor="burners">
                      <Flame size={13} />
                      灶台
                      <select
                        id="burners"
                        value={burners}
                        disabled={locked}
                        onChange={(e) => setBurners(Number(e.target.value) as 1 | 2)}
                      >
                        <option value={2}>两口灶</option>
                        <option value={1}>一口灶</option>
                      </select>
                    </label>
                    <label htmlFor="time-budget">
                      <Clock size={13} />
                      可用时间
                      <input
                        id="time-budget"
                        type="number"
                        min="15"
                        max="360"
                        value={timeBudget}
                        disabled={locked}
                        onChange={(e) => setTimeBudget(e.target.value)}
                      />
                      分钟
                    </label>
                  </div>
                  {error && (
                    <p className="form-error" role="alert">
                      {error}
                    </p>
                  )}
                  <button
                    className="text-button online-entry"
                    disabled={locked}
                    onClick={() => setModal({ type: 'online', query: '' })}
                  >
                    <BookOpen size={14} />
                    找不到想吃的？搜索完整菜谱 / 导入
                    <ArrowUpRight size={13} />
                  </button>
                  <div className="suggestion-row">
                    <span>换个口味试试</span>
                    <button
                      disabled={locked}
                      onClick={() => {
                        setRequest('香菇滑鸡、蒜蓉西兰花、拍黄瓜');
                        inputRef.current?.focus();
                      }}
                    >
                      清爽家常餐
                      <ArrowUpRight size={12} />
                    </button>
                    <button
                      disabled={locked}
                      onClick={() => {
                        setRequest('家常豆腐、酸溜土豆丝、拍黄瓜');
                        inputRef.current?.focus();
                      }}
                    >
                      今晚吃素
                      <ArrowUpRight size={12} />
                    </button>
                  </div>
                </section>
                <div className="section-heading" id="meal-result">
                  <div>
                    <h2>
                      今晚的菜单
                      <span>
                        {recipes.length} 道菜 · {plan?.input.servings || servings} 人份
                      </span>
                    </h2>
                  </div>
                  <button className="text-button" onClick={openMenu}>
                    <RefreshCw size={14} />
                    浏览菜谱库
                  </button>
                </div>
                <div className={`recipe-grid count-${recipes.length}`}>
                  {recipes.map((r, i) => (
                    <article key={r.id} className="recipe-choice-card">
                      <button
                        className="recipe-card"
                        onClick={() => setModal({ type: 'recipe', recipe: r })}
                      >
                        <div className="recipe-picture" style={{ background: r.color }}>
                          <img src={dishArt(r)} alt={`${r.name}的餐盘插画`} />
                          <span className="recipe-index">0{i + 1}</span>
                          <span className="recipe-open">
                            <ArrowUpRight size={17} />
                          </span>
                        </div>
                        <div className="recipe-content">
                          <div className="recipe-tag">{r.tag}</div>
                          <h3>{r.name}</h3>
                          <p>{r.intro}</p>
                          <div className="recipe-meta">
                            <span>
                              <Clock size={12} />
                              {r.steps.reduce((s, t) => s + t.minutes, 0)} 分钟
                            </span>
                            <span>
                              <BookOpen size={11} />
                              做法与来源
                            </span>
                          </div>
                        </div>
                      </button>
                      <div className="recipe-choice-footer">
                        <span>{r.variantName}</span>
                        {recipesForDish(r.dishId).length > 1 && (
                          <button
                            disabled={locked}
                            aria-label={`给${r.name}换一种做法`}
                            onClick={() => setModal({ type: 'variants', dishId: r.dishId })}
                          >
                            <RefreshCw size={11} />
                            换一种做法
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
                {plan && (
                  <section className="timeline-card">
                    <div className="timeline-heading">
                      <div>
                        <h2>
                          {recipes.some((r) => r.steps.some((s) => s.passive))
                            ? '先安排等待，再衔接快手菜。'
                            : '备好料，再一道道来。'}
                          <span>一起热乎上桌</span>
                        </h2>
                      </div>
                      <span className="timeline-badge">
                        <Flame size={14} />
                        {plan.input.burners === 1 ? '单灶依次做' : '双灶协作'}
                      </span>
                    </div>
                    <div className="timeline-scroll">
                      <div className="timeline-chart">
                        <div className="timeline-axis">
                          <span />
                          {[0, 0.25, 0.5, 0.75, 1].map((n) => (
                            <span key={n}>{Math.round(plan.minutes * n)}′</span>
                          ))}
                        </div>
                        {recipes.map((r, i) => (
                          <div className="timeline-row" key={r.id}>
                            <span className="timeline-label">
                              <i className={`chart-dot chart-${i}`} />
                              {r.name}
                            </span>
                            <div className="timeline-track">
                              {plan.tasks
                                .filter((t) => t.recipeId === r.id)
                                .map((t) => (
                                  <div
                                    key={t.id}
                                    title={`${t.title} · 第 ${t.start}–${t.end} 分钟`}
                                    className={`timeline-block chart-${i} ${t.passive ? 'passive' : ''}`}
                                    style={{
                                      left: `${(t.start / plan.minutes) * 100}%`,
                                      width: `${(t.minutes / plan.minutes) * 100}%`,
                                    }}
                                  >
                                    {t.minutes > 15 ? t.waitKind || '炖煮' : ''}
                                  </div>
                                ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="timeline-foot">
                      <span>
                        <Clock size={13} />
                        含备菜，约 {plan.minutes} 分钟 · 1 人、{plan.input.burners} 口灶估算
                      </span>
                      <button className="text-button" onClick={() => switchScreen('cook')}>
                        去烹饪台
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  </section>
                )}
                <div className="quiet-tip">
                  <span className="tip-icon">
                    <MessageCircle size={19} />
                  </span>
                  <p>
                    <b>肉还硬？火开多大？直接问。</b>
                    <br />
                    烹饪台的内置答疑会结合这餐的份量、步骤和计时。
                  </p>
                  <button aria-label="打开烹饪答疑" onClick={() => switchScreen('cook')}>
                    <ArrowUpRight size={18} />
                  </button>
                </div>
              </>
            )}
            {screen === 'shop' && plan && (
              <>
                <div className="section-heading shop-heading">
                  <div>
                    <h2>这一餐，需要这些</h2>
                  </div>
                  <div className="inline-actions">
                    <button className="text-button" onClick={copyList}>
                      <Copy size={14} />
                      复制清单
                    </button>
                    <button
                      className="icon-button"
                      onClick={downloadList}
                      aria-label="下载备菜清单"
                    >
                      <Download size={17} />
                    </button>
                  </div>
                </div>
                <div className="shopping-purpose">
                  <Leaf size={18} />
                  <p>用量按本餐合并，购买规格仅供参考。可以自行去菜市场、商超或买菜 App 选购。</p>
                </div>
                <section className="basket-card">
                  <div className="basket-title">
                    <h3>
                      还需准备<span>{plan.shopping.lines.length} 样</span>
                    </h3>
                    <span>本餐需求 · 参考包装</span>
                  </div>
                  {plan.shopping.lines.length ? (
                    plan.shopping.lines.map((l) => {
                      const i = INGREDIENTS[l.ingredientId];
                      return (
                        <div className="basket-row" key={i.id}>
                          <span
                            className={`ingredient-icon ${i.category === '调味' ? 'seasoning' : ''}`}
                          >
                            {i.icon}
                          </span>
                          <div className="basket-item">
                            <h4>{i.name}</h4>
                            <p>
                              菜谱需 {fmtAmount(l.required, i.id)} ·{' '}
                              {l.unpriced
                                ? '按实际规格选购'
                                : `参考购买 ${fmtAmount(l.purchased, i.id)}`}
                            </p>
                            <small>
                              {l.unpriced ? '未有参考价格，不计入已估费用' : null}
                              {l.packs
                                .map((p) => `${fmtAmount(p.pack.amount, i.id)} / 包 × ${p.count}`)
                                .join(' + ')}
                              {l.purchased > l.required
                                ? ` · 余 ${fmtAmount(l.purchased - l.required, i.id)}`
                                : ''}
                            </small>
                            {BUYING_TIPS[i.id] && <p className="buying-tip">{BUYING_TIPS[i.id]}</p>}
                          </div>
                          <button
                            className="pantry-inline"
                            disabled={locked}
                            onClick={() => togglePantry(i.id)}
                            aria-label={`标记${i.name}已备足量`}
                          >
                            <Check size={13} />
                            已备
                          </button>
                        </div>
                      );
                    })
                  ) : (
                    <div className="empty-basket">
                      <Check size={28} />
                      <h3>食材都已标记备齐</h3>
                      <p>可以去烹饪台开始做饭。</p>
                    </div>
                  )}
                  <div className="reference-total">
                    <div>
                      <span>
                        {plan.shopping.unpricedIngredientIds.length
                          ? '已估部分费用（尚不完整）'
                          : '参考食材费用区间'}
                      </span>
                      <strong>¥{fmtRange(plan.shopping.low, plan.shopping.high)}</strong>
                    </div>
                    <p>依据内部参考包装与价格估算，非商家实时报价；未含配送、包装等额外费用。</p>
                  </div>
                </section>
                <section className="pantry-card">
                  <button
                    className="pantry-heading"
                    aria-expanded={pantryOpen}
                    onClick={() => setPantryOpen((p) => !p)}
                  >
                    <div>
                      <span className="pantry-icon">
                        <Leaf size={18} />
                      </span>
                      <span>
                        <b>看看家里已经有什么</b>
                        <small>
                          {plan.requirements.filter((r) => pantry.includes(r.id)).length} 样已备 ·
                          勾选表示用量充足
                        </small>
                      </span>
                    </div>
                    <ChevronDown size={18} className={pantryOpen ? 'rotate' : ''} />
                  </button>
                  {pantryOpen && (
                    <div className="pantry-options">
                      {plan.requirements.map((r) => (
                        <button
                          key={r.id}
                          disabled={locked}
                          className={pantry.includes(r.id) ? 'checked' : ''}
                          aria-pressed={pantry.includes(r.id)}
                          onClick={() => togglePantry(r.id)}
                        >
                          <span className="checkbox-mark">
                            {pantry.includes(r.id) && <Check size={11} />}
                          </span>
                          {INGREDIENTS[r.id].name}
                          <small>{fmtAmount(r.amount, r.id)}</small>
                        </button>
                      ))}
                      <p>默认已备足基础调味料；家里没有时取消勾选，就会列入待准备。</p>
                    </div>
                  )}
                </section>
                <div className="shopping-finish">
                  <div>
                    <Check size={20} />
                    <span>
                      <b>买齐后，回来一起做。</b>
                      <small>先核对实物重量与规格，再开始烹饪。</small>
                    </span>
                  </div>
                  <button className="primary" onClick={() => switchScreen('cook')}>
                    去烹饪台
                    <ArrowRight size={16} />
                  </button>
                </div>
              </>
            )}
            {screen === 'cook' && plan && (
              <>
                {!cooking ? (
                  <section className="cooking-start">
                    <div className="start-art">
                      <img src="/food/dish/corn-ribs.svg" alt="一碗暖汤插画" />
                      <span>
                        <CookingPot size={23} />
                      </span>
                    </div>
                    <h2>食材齐了，就开饭倒计时。</h2>
                    <p>
                      {recipes.length} 道菜 · {plan.input.servings} 人份 · {plan.input.burners}{' '}
                      口灶，预计约 {plan.minutes} 分钟。
                      <br />
                      先按清单备齐食材；本餐锅具：
                      {equipmentFor(recipes).join('、') || '洁净刀板与碗盘'}。
                    </p>
                    {plan.minutes > (plan.input.availableMinutes ?? 120) && (
                      <p className="time-warning">
                        预计比可用时间多 {plan.minutes - (plan.input.availableMinutes ?? 120)}{' '}
                        分钟，建议先调整菜单或预留更多时间。
                      </p>
                    )}
                    <div className="start-dishes">
                      {recipes.map((r) => (
                        <button key={r.id} onClick={() => setModal({ type: 'recipe', recipe: r })}>
                          {recipeLabel(r)}
                          <ArrowUpRight size={11} />
                        </button>
                      ))}
                    </div>
                    <button className="primary big" onClick={startCooking}>
                      <Flame size={17} />
                      食材已备齐，开始做饭
                      <ArrowRight size={17} />
                    </button>
                    <button className="text-button" onClick={() => switchScreen('shop')}>
                      再看一眼备菜清单
                      <ChevronRight size={14} />
                    </button>
                    <p className="timer-note">
                      等待步骤到点会响铃提醒；关页或锁屏后可能收不到，建议另设闹钟。
                    </p>
                  </section>
                ) : allDone ? (
                  <section className="all-done">
                    <span className="finish-mark">
                      <ChefHat size={40} />
                    </span>
                    <h2>开饭啦，辛苦你了。</h2>
                    <p>
                      从一句“我想吃”，到一桌热乎饭。
                      <br />
                      确认炉灶已关火，再慢慢享用。
                    </p>
                    <div className="finish-dishes">
                      {recipes.map((r) => (
                        <div key={r.id}>
                          <img src={dishArt(r)} alt={r.name} />
                          <b>{r.name}</b>
                          <Check size={14} />
                        </div>
                      ))}
                    </div>
                    <button
                      className="primary"
                      onClick={() => {
                        applyPlan(
                          createPlan(
                            plan.input,
                            Math.max(Date.now(), plan.createdAt + 1),
                            plan.recipes,
                          ),
                        );
                        switchScreen('plan');
                      }}
                    >
                      安排下一餐
                      <ArrowRight size={16} />
                    </button>
                  </section>
                ) : (
                  <>
                    <div className="cook-toolbar">
                      <span>
                        <span className="live-dot" />
                        烹饪进行中 · 已完成 {doneCount}/{plan.tasks.length} 步
                      </span>
                      <div className="cook-toolbar-actions">
                        <button
                          className={`alert-chip ${alerts.sound ? 'on' : ''}`}
                          onClick={alerts.enable}
                          title="炖煮、蒸制、泡发等等待步骤到点时响铃、振动；切到后台时发系统通知。做饭期间保持屏幕常亮。"
                        >
                          {alerts.sound ? <BellRing size={14} /> : <Bell size={14} />}
                          {alerts.sound
                            ? `到点提醒已开${alerts.awake ? ' · 屏幕常亮' : ''}`
                            : '开启到点提醒'}
                        </button>
                        <button
                          className="text-button"
                          onClick={() => {
                            setOffset((v) => v + 600000);
                            setNotice('演示时间已快进 10 分钟；实际做饭请按食材状态判断。');
                          }}
                        >
                          <Timer size={14} />
                          演示快进 10 分钟
                        </button>
                      </div>
                    </div>
                    {passive.length > 0 && (
                      <div className="simmer-grid">
                        {passive.map((t) => {
                          const left = remainingSeconds(t, progress, clock);
                          return (
                            <section
                              key={t.id}
                              className={`simmer-card ${left === 0 ? 'timer-due' : ''}`}
                            >
                              <div className="simmer-top">
                                <span>
                                  <CookingPot size={17} />
                                  {t.dishName}
                                </span>
                                <span>
                                  {t.equipment ||
                                    (t.waitKind === '腌制' ? '冷藏等待' : '不占灶等待')}{' '}
                                  · {t.waitKind || (t.burner ? '炖煮' : '等待')}
                                </span>
                              </div>
                              <h3>{t.title}</h3>
                              <div className="simmer-clock">
                                {Math.floor(left / 60)
                                  .toString()
                                  .padStart(2, '0')}
                                <span>:</span>
                                {(left % 60).toString().padStart(2, '0')}
                              </div>
                              <p className="simmer-instruction">{t.detail}</p>
                              <p>
                                {left === 0
                                  ? '参考时间到了，请按这一步检查实际状态。'
                                  : t.burner
                                    ? '计时中，留意火候与锅内水量。'
                                    : '等待中，请按步骤要求控制水温、储存条件和总时长。'}
                                {progress[t.id].extraMinutes
                                  ? ` · 已延长 ${progress[t.id].extraMinutes} 分钟`
                                  : ''}
                              </p>
                              <div className="simmer-actions">
                                <button
                                  className="primary"
                                  disabled={left > 0}
                                  onClick={() => completeTask(t)}
                                >
                                  检查好了，完成这一步
                                  <Check size={14} />
                                </button>
                                <button
                                  className="icon-button"
                                  disabled={!t.burner}
                                  aria-label={`${t.dishName}延长 5 分钟`}
                                  onClick={() => addMinutes(t, 5)}
                                >
                                  +5′
                                </button>
                              </div>
                            </section>
                          );
                        })}
                      </div>
                    )}
                    {active ? (
                      <section className="active-step">
                        <div className="active-step-label">
                          <span className="small-spark">
                            <Flame size={15} />
                          </span>
                          现在，做这一步<span>{active.dishName}</span>
                        </div>
                        <h2>{active.title}</h2>
                        <p className="step-instruction">{active.detail}</p>
                        {Boolean(recipes.find((r) => r.id === active.recipeId)?.source.license) && (
                          <p className="source-step-note">
                            本步使用原谱文字或已标注的中文译本；本餐 {plan.input.servings}{' '}
                            人，食材数量请以本餐备菜清单为准。时间区分原谱时间和排程估计，到点仍需检查实际状态。
                          </p>
                        )}
                        <div className="step-details">
                          <span>
                            <Clock size={14} />
                            {active.timingBasis === 'source'
                              ? '原谱时间'
                              : active.timingBasis === 'estimated'
                                ? '排程估计'
                                : '参考'}{' '}
                            {active.minutes} 分钟
                          </span>
                          {active.equipment && (
                            <span>
                              <CookingPot size={14} />
                              {active.equipment}
                            </span>
                          )}
                          <a href="#kitchen-help">
                            <MessageCircle size={14} />
                            这一步有疑问
                          </a>
                        </div>
                        {active.id === 'prep' && (
                          <div className="prep-list">
                            {plan.requirements.map((r) => (
                              <span key={r.id}>
                                {INGREDIENTS[r.id].name}
                                <b>{fmtAmount(r.amount, r.id)}</b>
                              </span>
                            ))}
                          </div>
                        )}
                        <button className="primary big" onClick={() => completeTask(active)}>
                          已完成这一步
                          <Check size={17} />
                        </button>
                        <small className="step-hint">
                          以实际操作和食材状态为准，完成后再继续。
                        </small>
                      </section>
                    ) : (
                      <section className="next-step-card">
                        <span className="small-spark">
                          <Sparkles size={17} />
                        </span>
                        <h2>
                          {available.length
                            ? '下一件事，已经准备好。'
                            : passive.some((t) => remainingSeconds(t, progress, clock) === 0)
                              ? '到点了，先看看锅里的状态。'
                              : '给锅里一点时间。'}
                        </h2>
                        <p>
                          {available.length
                            ? '按推荐顺序衔接；页面会遵守当前灶台和锅具的占用限制。'
                            : passive.length > 0 && passive.every((t) => !t.burner)
                              ? '当前等待步骤不占灶台，请遵守步骤中的温度与保存要求。到点检查后继续；快手菜会留到临出锅再炒。'
                              : '留意火候与水量。到点后按对应步骤检查状态，再接着做下一步；快手菜留到临出锅再炒。'}
                        </p>
                      </section>
                    )}
                    {available.length > 0 && (
                      <section className="available-section">
                        <h3>
                          接下来可以做<span>根据当前进度和锅具占用安排</span>
                        </h3>
                        {available.map((t, i) => (
                          <button
                            key={t.id}
                            className="available-task"
                            onClick={() => startTask(t)}
                          >
                            <span className={`available-number ${i === 0 ? 'first' : ''}`}>
                              {i === 0 ? '荐' : i + 1}
                            </span>
                            <div>
                              <small>
                                {t.dishName}
                                {t.equipment ? ` · ${t.equipment}` : ''}
                              </small>
                              <b>{t.title}</b>
                            </div>
                            <span>
                              {t.minutes} 分钟
                              <ArrowRight size={16} />
                            </span>
                          </button>
                        ))}
                      </section>
                    )}
                    <div className="cook-footnote">
                      <span>
                        <Clock size={14} />
                        提醒依赖当前页面，请保持页面打开。
                      </span>
                      <button className="text-button" onClick={() => setModal({ type: 'reset' })}>
                        结束本次烹饪
                      </button>
                    </div>
                  </>
                )}
                <CookingHelp
                  key={plan.createdAt}
                  context={{ plan, progress, now: clock }}
                  onAction={applyAdvice}
                />
              </>
            )}
            {!plan && (
              <div className="loading-meal">
                <CookingPot size={36} />
                <p>正在整理这一餐…</p>
              </div>
            )}
          </section>
          <aside className="workspace-side">
            {screen === 'cook' && plan ? (
              <section className="cooking-roadmap">
                <div className="summary-title">
                  <span className="small-spark">
                    <Utensils size={16} />
                  </span>
                  这一餐的做饭顺序
                </div>
                <div className="roadmap-meta">
                  <span>
                    {recipes.length} 道菜 · {plan.input.servings} 人份
                  </span>
                  <span>
                    约 {plan.minutes} 分钟 · {plan.input.burners} 口灶
                  </span>
                </div>
                {cooking && (
                  <>
                    <div className="progress-line">
                      <div style={{ width: `${(doneCount / plan.tasks.length) * 100}%` }} />
                    </div>
                    <span className="roadmap-progress">
                      已完成 {doneCount} / {plan.tasks.length} 步
                    </span>
                  </>
                )}
                <a className="roadmap-help-link" href="#kitchen-help">
                  <MessageCircle size={14} />
                  问份量、火候和下一步
                  <ArrowRight size={13} />
                </a>
                <div className="roadmap-list">
                  {plan.tasks.map((t) => (
                    <div key={t.id} className={`roadmap-row ${progress[t.id]?.status || ''}`}>
                      <span className="roadmap-node">
                        {progress[t.id]?.status === 'done' ? (
                          <Check size={11} />
                        ) : progress[t.id]?.status === 'running' ? (
                          <Flame size={10} />
                        ) : (
                          ''
                        )}
                      </span>
                      <div>
                        <small>{t.dishName}</small>
                        <b>{t.title}</b>
                        <span>
                          {t.minutes} 分钟{t.passive ? ' · 可同时做别的' : ''}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
                <button className="text-button" onClick={() => setModal({ type: 'sources' })}>
                  <BookOpen size={13} />
                  查看菜谱来源
                </button>
              </section>
            ) : plan ? (
              <>
                <section className="summary-card">
                  <div className="summary-title">
                    <span className="small-spark">
                      <Sparkles size={16} />
                    </span>
                    这一餐，心里有数
                  </div>
                  <div className="summary-meta">
                    <span>
                      {recipes.length}
                      <small>道家常菜</small>
                    </span>
                    <span>
                      {plan.input.servings}
                      <small>人份刚刚好</small>
                    </span>
                    <span>
                      {plan.minutes}
                      <small>分钟参考用时</small>
                    </span>
                  </div>
                  <div className="summary-price-label">
                    {plan.shopping.unpricedIngredientIds.length ? '已估部分食材' : '参考食材预算'}
                    <span>内部估算</span>
                  </div>
                  <div
                    className={`summary-price reference-price ${plan.shopping.high > plan.input.budget ? 'over' : ''}`}
                  >
                    <span>¥</span>
                    {fmtRange(plan.shopping.low, plan.shopping.high)}
                  </div>
                  <div className="reference-budget">
                    你的预算 ¥{Math.round(plan.input.budget / 100)} · 未含配送等费用
                  </div>
                  <div
                    className={`balance ${plan.shopping.high > plan.input.budget ? 'over' : ''}`}
                  >
                    {plan.shopping.unpricedIngredientIds.length ? (
                      <>
                        有 {plan.shopping.unpricedIngredientIds.length}{' '}
                        样未估价，暂不能确认整餐在预算内
                      </>
                    ) : plan.shopping.high <= plan.input.budget ? (
                      <>
                        <Check size={13} />
                        参考上限在预算内，购买时仍需核对
                      </>
                    ) : (
                      <>
                        参考上限超预算约 ¥
                        {Math.ceil((plan.shopping.high - plan.input.budget) / 100)}
                      </>
                    )}
                  </div>
                  <div className="summary-breakdown">
                    <div>
                      <span>家里已备</span>
                      <b>
                        {plan.requirements.filter((r) => pantry.includes(r.id)).length} 样，不重复买
                      </b>
                    </div>
                    <div>
                      <span>还需准备</span>
                      <b>{plan.shopping.lines.length} 样食材与调味</b>
                    </div>
                    <div>
                      <span>灶台安排</span>
                      <b>{plan.input.burners} 口灶 · 1 人操作</b>
                    </div>
                  </div>
                  {plan.minutes > (plan.input.availableMinutes ?? 120) && (
                    <div className="summary-time-warning">
                      <Clock size={14} />
                      <p>
                        预计需 {plan.minutes} 分钟，超过可用的 {plan.input.availableMinutes}{' '}
                        分钟。可换快手菜，或预留更多时间。
                      </p>
                    </div>
                  )}
                  <button
                    className="primary full"
                    onClick={() => switchScreen(screen === 'plan' ? 'shop' : 'cook')}
                  >
                    {screen === 'plan' ? '查看备菜建议' : '食材齐了，去做饭'}
                    <ArrowRight size={16} />
                  </button>
                  <button className="text-button cook-direct" onClick={() => switchScreen('cook')}>
                    <MessageCircle size={15} />
                    去烹饪台，先问问怎么做
                    <ChevronRight size={13} />
                  </button>
                </section>
                <button className="source-side-link" onClick={() => setModal({ type: 'sources' })}>
                  <BookOpen size={14} />
                  <span>
                    菜谱来源与答疑范围<small>整理版说明 · 参考链接 · 版本 {CONTENT_VERSION}</small>
                  </span>
                  <ArrowUpRight size={13} />
                </button>
              </>
            ) : null}
          </aside>
        </div>
        <footer className="footer">
          <span className="footer-brand">
            <CookingPot size={16} />
            掌勺<i>·</i>每一餐，都有着落。
          </span>
          <span>问答与进度仅保存在本机 · 用时为参考</span>
          <button className="text-button" onClick={() => setModal({ type: 'sources' })}>
            查看来源与答疑范围
            <ArrowUpRight size={12} />
          </button>
        </footer>
      </main>
      {notice && (
        <div className="toast" role="status">
          <Check size={16} />
          {notice}
          <button aria-label="关闭提示" onClick={() => setNotice('')}>
            <X size={14} />
          </button>
        </div>
      )}
      {modal?.type === 'recipe' && plan && (
        <Dialog title={modal.recipe.name} onClose={closeRecipe} wide>
          <div className="recipe-dialog-hero">
            <img src={dishArt(modal.recipe)} alt={modal.recipe.name} />
            <div>
              <span className="recipe-tag">
                {modal.recipe.category} · {modal.recipe.variantName}
              </span>
              <p>{modal.recipe.intro}</p>
              <span>
                <Clock size={14} />
                {modal.recipe.steps.reduce((s, t) => s + t.minutes, 0)} 分钟 · {detailServings} 人份
              </span>
            </div>
          </div>
          <div className="dialog-body">
            {modal.returnToVariants ? (
              <button className="text-button back-to-library" onClick={closeRecipe}>
                返回做法选择
              </button>
            ) : (
              modal.returnToMenu && (
                <button
                  className="text-button back-to-library"
                  onClick={() => setModal({ type: 'menu' })}
                >
                  返回菜谱库 · 保留已选菜品
                </button>
              )
            )}
            <div className="recipe-version-heading">
              <span>
                {modal.recipe.variantName} · 配方版本 {modal.recipe.revision}
              </span>
              {recipesForDish(modal.recipe.dishId).length > 1 && (
                <button
                  className="text-button"
                  disabled={locked}
                  onClick={() =>
                    setModal({
                      type: 'variants',
                      dishId: modal.recipe.dishId,
                      returnToMenu: modal.returnToMenu || modal.returnToVariants?.returnToMenu,
                    })
                  }
                >
                  <RefreshCw size={12} />
                  换一种做法
                </button>
              )}
            </div>
            <h3>食材用量</h3>
            <div className="ingredient-detail">
              {modal.recipe.ingredients.map((i) => (
                <span key={i.id}>
                  {INGREDIENTS[i.id].name}
                  <b>{fmtAmount((i.amount * detailServings) / 2, i.id)}</b>
                </span>
              ))}
            </div>
            <p className="recipe-equipment">
              所需锅具：{equipmentFor([modal.recipe]).join('、') || '洁净刀板与碗盘'} · 别名：
              {modal.recipe.aliases.filter((a) => a !== modal.recipe.name).join('、') || '暂无'}
            </p>
            <h3>这样做</h3>
            <ol className="recipe-steps">
              {modal.recipe.steps.map((s, i) => (
                <li key={s.title}>
                  <span>{i + 1}</span>
                  <div>
                    <h4>
                      {s.title}
                      <small>
                        {s.minutes} 分钟
                        {s.timingBasis === 'estimated'
                          ? ' · 排程估计'
                          : s.timingBasis === 'source'
                            ? ' · 原谱时间'
                            : ''}
                      </small>
                    </h4>
                    <p>{stepDetailFor(s.detail, detailServings)}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="recipe-tips">
              <Leaf size={16} />
              <div>
                {modal.recipe.tips.map((t) => (
                  <p key={t}>{t}</p>
                ))}
              </div>
            </div>
            <SourceNote recipe={modal.recipe} />
            <p className="dialog-fine">用量按 2 人基准缩放；火力、锅具和食材状态会影响实际时间。</p>
          </div>
        </Dialog>
      )}
      {modal?.type === 'menu' && (
        <Dialog title="选几道，今晚想吃的" onClose={() => setModal(null)} wide library>
          <p className="dialog-subtitle">
            {DISHES.length} 道菜 · {RECIPES.length} 份做法 · 每餐选 1–4 道 ·
            搜菜名或食材，查看做法与来源。
          </p>
          <RecipePicker
            selection={selection}
            choices={menuChoices}
            imported={mealLibrary().filter((r) => !DISHES.some((d) => d.id === r.dishId))}
            onSearch={(query) => setModal({ type: 'online', query, fromMenu: true })}
            onSelection={setSelection}
            onDetail={(recipe) => setModal({ type: 'recipe', recipe, returnToMenu: true })}
            onVariants={(dishId) => setModal({ type: 'variants', dishId, returnToMenu: true })}
          />
          <div className="dialog-actions">
            <span>已选 {selection.length} 道</span>
            <button className="primary" disabled={!selection.length} onClick={applyMenu}>
              就吃这些
              <ArrowRight size={15} />
            </button>
          </div>
        </Dialog>
      )}
      {modal?.type === 'variants' && plan && (
        <Dialog
          title={`${DISHES.find((d) => d.id === modal.dishId)!.name} · 换一种做法`}
          onClose={() => setModal(modal.returnToMenu ? { type: 'menu' } : null)}
          wide
        >
          <RecipeVariants
            dishId={modal.dishId}
            current={
              modal.returnToMenu
                ? RECIPES.find(
                    (r) =>
                      r.id ===
                      (menuChoices[modal.dishId] ||
                        DISHES.find((d) => d.id === modal.dishId)!.defaultRecipeId),
                  )
                : recipes.find((r) => r.dishId === modal.dishId)
            }
            servings={modal.returnToMenu ? servings : plan.input.servings}
            locked={locked}
            onChoose={(recipe) => chooseVariant(recipe, modal.returnToMenu)}
            onDetail={(recipe) =>
              setModal({
                type: 'recipe',
                recipe,
                returnToVariants: { dishId: modal.dishId, returnToMenu: modal.returnToMenu },
              })
            }
          />
        </Dialog>
      )}
      {modal?.type === 'sources' && (
        <Dialog title="做法有来源，答疑有边界" onClose={() => setModal(null)} wide>
          <div className="dialog-body">
            <div className="source-intro">
              <BookOpen size={22} />
              <p>
                内置菜谱为掌勺整理配方；开源在线菜谱保留完整用料与步骤；时长区分原谱时间和排程估计，原作者、许可和固定版本链接随每份做法保留。手动导入内容由使用者核对。外部内容不完整时需补齐，不标称自动验证熟度。
              </p>
            </div>
            <h3>这餐的菜谱</h3>
            {(recipes.length ? recipes : RECIPES).map((r) => (
              <div className="source-recipe-row" key={r.id}>
                <h4>{recipeLabel(r)}</h4>
                <SourceNote recipe={r} />
              </div>
            ))}
            <div className="source-scope">
              <h3>内置答疑能做什么</h3>
              <p>
                读取本餐的份量、步骤、灶台与计时，回答常见问题。开启 AI
                答疑后，还可以追问做法细节。改灶台、延长计时或补齐食材时，点击建议按钮才会调整。
              </p>
              <p>
                未收录的菜会从 HowToCook、中文维基教科书和已核对的英文菜谱中文译本中查找。HowToCook
                采用 Unlicense，维基教科书的原谱与译本采用 CC BY-SA
                4.0。也可单独搜索下厨房，保留作者和原页链接，手动整理做法。用量不明时需要补齐，估计时长会标注。
              </p>
              <a
                href="https://github.com/Anduin2017/HowToCook/blob/master/LICENSE"
                target="_blank"
                rel="noopener noreferrer"
              >
                查看 HowToCook 许可
                <ArrowUpRight size={12} />
              </a>
            </div>
          </div>
        </Dialog>
      )}
      {modal?.type === 'online' && (
        <Dialog
          title="在线找一份新做法"
          onClose={() => setModal(modal.fromMenu ? { type: 'menu' } : null)}
          wide
        >
          <OnlineRecipes
            key={modal.query}
            initialQuery={modal.query}
            onImport={importRecipe}
            onClose={() => setModal(modal.fromMenu ? { type: 'menu' } : null)}
          />
        </Dialog>
      )}
      {modal?.type === 'reset' && (
        <Dialog title="结束本次烹饪引导？" onClose={() => setModal(null)}>
          <div className="dialog-body">
            <p className="reset-message">
              页面无法控制炉灶。请先自行关火或安排好锅里的食物，再清除本次计时与步骤进度。
            </p>
            <button className="primary full" onClick={resetCooking}>
              我已处理好炉灶，结束引导
            </button>
            <button className="secondary full" onClick={() => setModal(null)}>
              继续做饭
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
