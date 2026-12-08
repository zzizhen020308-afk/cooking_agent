/**
 * Streaming for AI advice. DeepSeek streams OpenAI-style server-sent events; the
 * /api/advice route re-emits them to the browser as newline-delimited JSON events.
 */
export type AdviceStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; remainingToday?: number }
  | { type: 'error'; message: string };

/**
 * Incremental parser for DeepSeek's `text/event-stream` body. Chunks may split lines
 * anywhere, so incomplete lines are kept until the next push.
 */
export function createSseParser() {
  let buffer = '';
  let finished = false;
  return {
    push(chunk: string): { deltas: string[]; done: boolean } {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      const deltas: string[] = [];
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          finished = true;
          continue;
        }
        try {
          const parsed = JSON.parse(data) as {
            choices?: { delta?: { content?: unknown }; finish_reason?: unknown }[];
          };
          const choice = parsed.choices?.[0];
          if (typeof choice?.delta?.content === 'string' && choice.delta.content)
            deltas.push(choice.delta.content);
          if (choice?.finish_reason) finished = true;
        } catch {
          // Ignore keep-alive comments and malformed lines; the stream's end decides success.
        }
      }
      return { deltas, done: finished };
    },
  };
}

/** Reads newline-delimited JSON events from the advice endpoint, tolerating split chunks. */
export function createEventReader() {
  let buffer = '';
  return (chunk: string): AdviceStreamEvent[] => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    const events: AdviceStreamEvent[] = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line) as AdviceStreamEvent;
        if (e && (e.type === 'delta' || e.type === 'done' || e.type === 'error')) events.push(e);
      } catch {}
    }
    return events;
  };
}

export const encodeEvent = (e: AdviceStreamEvent) => JSON.stringify(e) + '\n';
