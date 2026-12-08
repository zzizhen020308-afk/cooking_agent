'use client';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, MessageCircle, Send, Sparkles } from 'lucide-react';
import { DISHES } from '@/lib/kitchen/catalog';
import {
  answerCookingQuestion,
  planKey,
  type AdviceAnswer,
  type AdviceContext,
  type ConversationEntry,
} from '@/lib/kitchen/advisor';
import { answerParagraphs, buildMealContext } from '@/lib/advice/prompt';
import { createEventReader } from '@/lib/advice/stream';
const AI_SOURCE = {
  label: 'DeepSeek 模型生成',
  note: '根据这一餐的菜单、用量和进度生成，未经人工核对，仅供参考。AI 看不到食物，不能判断熟度或食品安全。',
};
/** Deliberate refusals and input errors: the AI should not second-guess these. */
const NO_AI_TOPICS = [
  'urgent',
  'out-of-scope',
  'purchase-scope',
  'unknown-dish',
  'menu-scope',
  'input',
];
const questionsFor = (context: AdviceContext) => [
  '现在先做什么？',
  `${context.plan.recipes[0].name}怎么做？`,
  '需要多少生抽？',
  '没有料酒怎么办？',
  '只有一口灶',
];
function validEntry(x: unknown): x is ConversationEntry {
  if (!x || typeof x !== 'object') return false;
  const e = x as ConversationEntry;
  return (
    typeof e.id === 'string' &&
    typeof e.question === 'string' &&
    e.question.length <= 240 &&
    !!e.answer &&
    typeof e.answer.title === 'string' &&
    typeof e.answer.context === 'string' &&
    typeof e.answer.planKey === 'string' &&
    Array.isArray(e.answer.paragraphs) &&
    e.answer.paragraphs.every((p) => typeof p === 'string') &&
    Array.isArray(e.answer.sources) &&
    e.answer.sources.every(
      (s) => s && typeof s.label === 'string' && (!s.url || /^https:\/\//.test(s.url)),
    )
  );
}
export function CookingHelp({
  context,
  onAction,
}: {
  context: AdviceContext;
  onAction: (answer: AdviceAnswer) => string;
}) {
  const [pending, setPending] = useState<Record<string, 'waiting' | 'streaming'>>({}),
    [aiOff, setAiOff] = useState(false),
    [scope, setScope] = useState(''),
    [question, setQuestion] = useState(''),
    [entries, setEntries] = useState<ConversationEntry[]>([]),
    [loaded, setLoaded] = useState(false),
    [inputError, setInputError] = useState('');
  const input = useRef<HTMLInputElement>(null),
    history = useRef<HTMLDivElement>(null),
    seq = useRef(0);
  const key = `zhangshao.advice.v2.${context.plan.createdAt}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(saved)) setEntries(saved.filter(validEntry).slice(-20));
    } catch {}
    setLoaded(true);
  }, [key]);
  useEffect(() => {
    if (loaded)
      try {
        localStorage.setItem(key, JSON.stringify(entries.slice(-20)));
      } catch {}
  }, [key, entries, loaded]);
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [entries]);
  function ask(text: string, forcedScope?: string) {
    const q = text.trim();
    if (!q) {
      input.current?.focus();
      return;
    }
    if (q.length > 240) {
      setInputError('问题请控制在 240 字以内。');
      return;
    }
    const s = forcedScope ?? scope;
    if (forcedScope) setScope(forcedScope);
    const previousRecipeId = [...entries].reverse().find((e) => e.answer.recipeId)?.answer.recipeId;
    const answer = answerCookingQuestion(q, {
      ...context,
      scopeRecipeId: s || undefined,
      previousRecipeId,
    });
    const id = `${Date.now()}-${++seq.current}`;
    answer.id = id;
    setEntries((es) => [...es, { id, question: q, answer }].slice(-20));
    setQuestion('');
    setInputError('');
    if (answer.topic === 'unsupported') askAI(q, answer, 'fallback', id);
  }
  /**
   * Asks the AI endpoint and streams the answer in as it is written.
   * 'fallback': the rules could not answer; the AI answer replaces the rule answer, which stays if the AI fails.
   * 'follow-up': the user asked the AI after a rule answer; the AI answer becomes a new exchange.
   */
  async function askAI(
    q: string,
    rule: AdviceAnswer,
    mode: 'fallback' | 'follow-up',
    sourceId: string,
  ) {
    const id = mode === 'fallback' ? sourceId : `${Date.now()}-${++seq.current}`;
    const aiAnswer = (paragraphs: string[]): AdviceAnswer => ({
      ...rule,
      id,
      topic: 'ai',
      kind: 'answer',
      title: 'AI 的建议',
      context: `AI 生成 · ${rule.context}`,
      paragraphs,
      sources: [AI_SOURCE],
      action: undefined,
      actionLabel: undefined,
      choices: undefined,
    });
    const update = (fn: (e: ConversationEntry) => ConversationEntry) =>
      setEntries((es) => es.map((e) => (e.id === id ? fn(e) : e)));
    const fail = (message: string, partial: string) => {
      if (partial)
        update((e) => ({
          ...e,
          answer: aiAnswer([...answerParagraphs(partial), `（${message}）`]),
        }));
      else if (mode === 'fallback')
        update((e) => ({ ...e, answer: { ...rule, paragraphs: [...rule.paragraphs, message] } }));
      else
        update((e) => ({
          ...e,
          answer: { ...aiAnswer([message]), kind: 'unsupported', title: 'AI 暂时没法回答' },
        }));
    };
    const upTo =
      mode === 'fallback' ? entries.length : entries.findIndex((e) => e.id === sourceId) + 1;
    const history = entries
      .slice(0, upTo)
      .slice(-3)
      .map((e) => ({
        question: e.question.slice(0, 240),
        answer: [e.answer.title, ...e.answer.paragraphs].join('\n').slice(0, 600),
      }));
    if (mode === 'follow-up')
      setEntries((es) =>
        [
          ...es.map((e) => (e.id === sourceId ? { ...e, aiAsked: true } : e)),
          { id, question: q, answer: aiAnswer([]) },
        ].slice(-20),
      );
    setPending((p) => ({ ...p, [id]: 'waiting' }));
    let text = '';
    try {
      const res = await fetch('/api/advice', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          question: q,
          meal: buildMealContext(context.plan, context.progress, context.now),
          history,
          ...(mode === 'follow-up' ? { followUp: true } : {}),
        }),
      });
      if (!res.ok || !res.body || !res.headers.get('content-type')?.includes('ndjson')) {
        const data = (await res.json().catch(() => ({}))) as { message?: unknown; code?: unknown };
        if (data.code === 'not-configured') {
          setAiOff(true);
          if (mode === 'follow-up')
            setEntries((es) =>
              es
                .filter((e) => e.id !== id)
                .map((e) => (e.id === sourceId ? { ...e, aiAsked: false } : e)),
            );
          return;
        }
        fail(typeof data.message === 'string' ? data.message : 'AI 暂时没有回应，请稍后再试。', '');
        return;
      }
      const reader = res.body.getReader(),
        decoder = new TextDecoder(),
        read = createEventReader();
      let finished = false;
      while (!finished) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const event of read(decoder.decode(value, { stream: true }))) {
          if (event.type === 'delta') {
            text += event.text;
            const paragraphs = answerParagraphs(text);
            setPending((p) => ({ ...p, [id]: 'streaming' }));
            update((e) => ({ ...e, answer: aiAnswer(paragraphs) }));
          } else if (event.type === 'done') finished = true;
          else {
            fail(event.message, text);
            return;
          }
        }
      }
      if (!finished) fail('回答中断了', text);
    } catch {
      fail(text ? '回答中断了' : '网络不可用，AI 答疑暂时无法使用。', text);
    } finally {
      setPending((p) => {
        const next = { ...p };
        delete next[id];
        return next;
      });
    }
  }
  const busy = Object.keys(pending).length > 0;
  const canAskAI = (entry: ConversationEntry) =>
    !aiOff &&
    !entry.aiAsked &&
    entry.answer.kind === 'answer' &&
    entry.answer.topic !== 'ai' &&
    !NO_AI_TOPICS.includes(entry.answer.topic);
  function apply(entry: ConversationEntry) {
    try {
      const result = onAction(entry.answer);
      setEntries((es) =>
        es.map((e) =>
          e.id === entry.id ? { ...e, actionApplied: true, actionResult: result } : e,
        ),
      );
    } catch (e) {
      setEntries((es) =>
        es.map((x) => (x.id === entry.id ? { ...x, actionResult: (e as Error).message } : x)),
      );
    }
  }
  return (
    <section className="kitchen-help" id="kitchen-help" aria-label="烹饪答疑">
      <div className="help-heading">
        <span className="small-spark">
          <MessageCircle size={17} />
        </span>
        <div>
          <h2>卡在哪一步？问问掌勺。</h2>
          <p>按这一餐的菜谱、份量和当前进度回答</p>
        </div>
        <span className="help-mode">内置答疑 + AI</span>
      </div>
      <div className="help-context">
        <label htmlFor="help-scope">问哪道菜</label>
        <div className="help-select">
          <select id="help-scope" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">自动判断 / 整餐</option>
            {context.plan.recipeIds.map((id) => (
              <option key={id} value={id}>
                {context.plan.recipes.find((r) => r.id === id)?.name} ·{' '}
                {context.plan.recipes.find((r) => r.id === id)?.variantName}
              </option>
            ))}
          </select>
          <ChevronDown size={12} />
        </div>
        <span>
          {context.plan.input.servings} 人份 · {context.plan.input.burners} 口灶
        </span>
      </div>
      {entries.length === 0 ? (
        <div className="help-welcome">
          <Sparkles size={19} />
          <div>
            <b>把具体情况说给我听。</b>
            <p>支持火候、用水、份量、缺料、计时和步骤顺序；不确定时会先确认。</p>
          </div>
        </div>
      ) : (
        <div
          ref={history}
          className="help-conversation"
          role="log"
          aria-label="本餐问答记录"
          aria-live="polite"
        >
          {entries.map((entry) => (
            <div className="help-exchange" key={entry.id}>
              <div className="help-question">
                <span>你</span>
                <p>{entry.question}</p>
              </div>
              {pending[entry.id] === 'waiting' ? (
                <div className="help-answer pending" role="status">
                  <p>
                    {entry.answer.topic === 'ai'
                      ? '正在请 AI 想想…'
                      : '规则里没有现成答案，正在请 AI 想想…'}
                  </p>
                </div>
              ) : (
                <div
                  className={`help-answer ${entry.answer.kind} ${entry.answer.topic === 'ai' ? 'ai' : ''} ${pending[entry.id] === 'streaming' ? 'streaming' : ''}`}
                >
                  <div className="answer-context">{entry.answer.context}</div>
                  <h3>{entry.answer.title}</h3>
                  {entry.answer.paragraphs.map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                  {entry.answer.choices && (
                    <div className="answer-choices">
                      {entry.answer.choices.map((c) => (
                        <button key={c.id} onClick={() => ask(entry.question, c.id)}>
                          {c.label}
                          <ArrowUpRight size={12} />
                        </button>
                      ))}
                    </div>
                  )}
                  {entry.answer.action && (
                    <div className="answer-action">
                      {entry.actionApplied ? (
                        <span>
                          <Check size={13} />
                          {entry.actionResult}
                        </span>
                      ) : entry.answer.planKey === planKey(context.plan) ? (
                        <>
                          <button className="primary" onClick={() => apply(entry)}>
                            {entry.answer.actionLabel}
                          </button>
                          {entry.actionResult && <p role="status">{entry.actionResult}</p>}
                        </>
                      ) : (
                        <p>计划已调整，这条操作建议已失效；请重新询问。</p>
                      )}
                    </div>
                  )}
                  {canAskAI(entry) && (
                    <button
                      className="ask-ai"
                      disabled={busy}
                      onClick={() => askAI(entry.question, entry.answer, 'follow-up', entry.id)}
                    >
                      <Sparkles size={13} />
                      不够具体？问问 AI
                    </button>
                  )}
                  <details className="answer-evidence">
                    <summary>
                      回答依据
                      <ChevronDown size={11} />
                    </summary>
                    {entry.answer.sources.map((s, i) => (
                      <div key={i}>
                        {s.url ? (
                          <a href={s.url} target="_blank" rel="noopener noreferrer">
                            {s.label}
                            <ArrowUpRight size={11} />
                          </a>
                        ) : (
                          <b>{s.label}</b>
                        )}
                        {s.note && <p>{s.note}</p>}
                      </div>
                    ))}
                  </details>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="help-prompts">
        {questionsFor(context).map((q) => (
          <button key={q} onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </div>
      <form
        className="help-form"
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
      >
        <label className="sr-only" htmlFor="cooking-question">
          烹饪问题
        </label>
        <input
          id="cooking-question"
          ref={input}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={240}
          placeholder="比如：排骨汤的水还要加多少？"
          autoComplete="off"
        />
        <button type="submit" aria-label="发送烹饪问题" disabled={!question.trim()}>
          <Send size={17} />
        </button>
      </form>
      {inputError && (
        <p className="form-error" role="alert">
          {inputError}
        </p>
      )}
      <p className="help-boundary">
        常见问题由内置规则在本机回答，覆盖 {DISHES.length} 道菜；规则答不了、或你点“问问
        AI”时，会把问题和这一餐的菜单、用量、进度发给 DeepSeek
        生成建议，每天次数有限。两者都看不到食物，不能判断熟度。
      </p>
    </section>
  );
}
