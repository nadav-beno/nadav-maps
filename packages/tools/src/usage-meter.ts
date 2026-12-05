/**
 * Counts our Edge Functions' calls in Postgres (relay_usage_add, supabase/migrations/
 * *_relay_usage.sql) and tells the relay when the month's total nears the Free Plan's cap, so it
 * can stop answering browsers ("paused") rather than let the whole project be restricted.
 * Calls are added in batches (one database call per `flushMs` per instance); the first call of an
 * instance flushes at once, so a short-lived instance loses at most one batch.
 * No imports: it runs in the Edge Functions (Deno), the server and unit tests.
 */
export interface UsageMeter {
  /** Count one call. */
  hit(): void;
  /** True when the month's total is at or over the limit: browsers get "paused". */
  paused(): boolean;
}

export interface UsageMeterOptions {
  /** Supabase URL and service key; without them nothing is counted and nothing pauses. */
  url?: string;
  key?: string;
  /** Which function is counting ("flights", "ships"). */
  fn: string;
  /** Calls a month before pausing browsers (the cap is shared by every function). */
  limit: number;
  defer?: (p: Promise<unknown>) => void;
  flushMs?: number;
  now?: () => number;
  fetch?: typeof fetch;
}

/** The Free Plan's 500,000 calls a month, less a margin for the cron jobs to keep running. */
export const DEFAULT_MONTHLY_LIMIT = 450_000;

export function usageMeter(o: UsageMeterOptions): UsageMeter {
  const now = o.now ?? Date.now;
  const flushMs = o.flushMs ?? 30_000;
  let pending = 0;
  let month = 0;
  let lastFlush = -Infinity;
  let flushing = false;
  const flush = async () => {
    if (!o.url || !o.key || flushing || pending === 0) return;
    flushing = true;
    const n = pending;
    pending = 0;
    lastFlush = now();
    try {
      const res = await (o.fetch ?? fetch)(`${o.url.replace(/\/$/, '')}/rest/v1/rpc/relay_usage_add`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', apikey: o.key, authorization: `Bearer ${o.key}` },
        body: JSON.stringify({ p_fn: o.fn, p_calls: n }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const total = Number(await res.json());
      if (Number.isFinite(total)) month = total;
    } catch {
      /* not counted (e.g. before the SQL has been run): never pause on a guess */
    } finally {
      flushing = false;
    }
  };
  return {
    hit() {
      pending++;
      if (now() - lastFlush >= flushMs) {
        const p = flush();
        if (o.defer) o.defer(p);
      }
    },
    paused: () => o.limit > 0 && month + pending >= o.limit,
  };
}
