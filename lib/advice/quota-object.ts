import { DurableObject } from 'cloudflare:workers';
import { emptyQuota, takeQuota, type QuotaResult, type QuotaState } from './limits.ts';

/**
 * One global instance counts AI-advice requests for every Worker instance, so the
 * limits hold across Cloudflare's data centres. The whole state, including the
 * per-minute window, is persisted because the object can be evicted between requests.
 */
export class AdviceQuota extends DurableObject<Cloudflare.Env> {
  async take(ipKey: string): Promise<QuotaResult> {
    const now = Date.now();
    const state = (await this.ctx.storage.get<QuotaState>('state')) ?? emptyQuota(now);
    const result = takeQuota(state, ipKey, now);
    // Drop minute-window entries that can no longer matter so the stored state stays small.
    for (const [key, times] of Object.entries(state.recent)) {
      const live = times.filter((t) => now - t < 60_000);
      if (live.length) state.recent[key] = live;
      else delete state.recent[key];
    }
    await this.ctx.storage.put('state', state);
    return result;
  }
}
