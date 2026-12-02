/**
 * Rate limits for the AI cooking-advice endpoint. Pure logic so it can be unit-tested;
 * the Durable Object in quota-object.ts holds the state and calls takeQuota.
 */
export const ADVICE_LIMITS = { perIpPerMinute: 5, perIpPerDay: 30, globalPerDay: 300 };
export type AdviceLimits = typeof ADVICE_LIMITS;
export type QuotaState = {
  day: string;
  total: number;
  perIp: Record<string, number>;
  recent: Record<string, number[]>;
};
export type QuotaResult =
  | { ok: true; remainingToday: number }
  | { ok: false; reason: 'minute' | 'ip-day' | 'global-day'; retryAfter: number };

const CHINA_OFFSET = 8 * 3600_000;
/** Calendar day in China time, so daily limits reset at local midnight. */
export const quotaDay = (now: number) => new Date(now + CHINA_OFFSET).toISOString().slice(0, 10);
const secondsToNextDay = (now: number) => {
  const local = now + CHINA_OFFSET;
  return Math.max(1, Math.ceil((86400_000 - (local % 86400_000)) / 1000));
};
export const emptyQuota = (now: number): QuotaState => ({
  day: quotaDay(now),
  total: 0,
  perIp: {},
  recent: {},
});

/** Counts one request against the limits if allowed. Mutates state; denied requests are not counted. */
export function takeQuota(
  state: QuotaState,
  ipKey: string,
  now: number,
  limits: AdviceLimits = ADVICE_LIMITS,
): QuotaResult {
  if (state.day !== quotaDay(now)) Object.assign(state, emptyQuota(now));
  const recent = (state.recent[ipKey] || []).filter((t) => now - t < 60_000);
  state.recent[ipKey] = recent;
  if (state.total >= limits.globalPerDay)
    return { ok: false, reason: 'global-day', retryAfter: secondsToNextDay(now) };
  if ((state.perIp[ipKey] || 0) >= limits.perIpPerDay)
    return { ok: false, reason: 'ip-day', retryAfter: secondsToNextDay(now) };
  if (recent.length >= limits.perIpPerMinute)
    return {
      ok: false,
      reason: 'minute',
      retryAfter: Math.max(1, Math.ceil((recent[0] + 60_000 - now) / 1000)),
    };
  recent.push(now);
  state.total++;
  state.perIp[ipKey] = (state.perIp[ipKey] || 0) + 1;
  return {
    ok: true,
    remainingToday: Math.min(
      limits.perIpPerDay - state.perIp[ipKey],
      limits.globalPerDay - state.total,
    ),
  };
}

export const quotaMessage = (reason: 'minute' | 'ip-day' | 'global-day') =>
  reason === 'minute'
    ? 'AI 答疑问得有点快，请一分钟后再试。'
    : reason === 'ip-day'
      ? '今天的 AI 答疑次数已用完，明天再来；内置答疑仍可使用。'
      : 'AI 答疑今天的总额度已用完，明天再来；内置答疑仍可使用。';
