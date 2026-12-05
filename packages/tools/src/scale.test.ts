import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROVIDERS } from '@nm/core';
import { clearSharedRelay, getJson, ProviderError, type ToolContext } from './define.ts';
import { setRetryDelay, withRetry } from './providers/valhalla.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const RELAY = 'https://r.example/functions/v1/flights';

describe('relay answers are shared on the device', () => {
  afterEach(() => clearSharedRelay());
  const ctxWith = (fetch: typeof globalThis.fetch, signal?: AbortSignal): ToolContext => ({ config: { ...DEFAULT_PROVIDERS, flightsRelayUrl: RELAY }, lang: 'he', fetch, signal });

  it('two screens asking for the same stop make one relay call', async () => {
    const fetch = vi.fn(async () => json({ ok: 1 })) as unknown as typeof globalThis.fetch;
    const url = 'https://curlbus.app/12345';
    const [x, y] = await Promise.all([getJson(ctxWith(fetch), url, {}, 'curlbus'), getJson(ctxWith(fetch), url, {}, 'curlbus')]);
    await getJson(ctxWith(fetch), url, {}, 'curlbus');
    expect(x).toEqual({ ok: 1 });
    expect(y).not.toBe(x); // each caller gets its own copy
    expect(fetch).toHaveBeenCalledTimes(1);
    const [relay, init] = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(relay).toBe(RELAY);
    expect(JSON.parse(String(init.body))).toEqual({ url });
  });

  it('a caller that gives up does not cancel the call for the others, and errors are not kept', async () => {
    let n = 0;
    const fetch = vi.fn(async () => (++n === 1 ? json({ error: 'x' }, 502) : json({ ok: 2 }))) as unknown as typeof globalThis.fetch;
    const url = 'https://curlbus.app/777';
    await expect(getJson(ctxWith(fetch), url, {}, 'curlbus')).rejects.toBeInstanceOf(ProviderError);
    const ac = new AbortController();
    const gone = getJson(ctxWith(fetch, ac.signal), url, {}, 'curlbus');
    ac.abort(new DOMException('gone', 'AbortError'));
    await expect(gone).rejects.toThrow();
    await expect(getJson(ctxWith(fetch), url, {}, 'curlbus')).resolves.toEqual({ ok: 2 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('routes without a shared cache (traces, POSTs) are not kept', async () => {
    const fetch = vi.fn(async () => json({})) as unknown as typeof globalThis.fetch;
    await getJson(ctxWith(fetch), 'https://adsb.lol/data/traces/ab/trace_full_abcdef.json', {}, 'traces');
    await getJson(ctxWith(fetch), 'https://adsb.lol/data/traces/ab/trace_full_abcdef.json', {}, 'traces');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('router retry', () => {
  setRetryDelay(0);
  const ctx = { config: DEFAULT_PROVIDERS, lang: 'he', fetch } as ToolContext;
  it('tries once more when the router is busy', async () => {
    let n = 0;
    const r = await withRetry(ctx, async () => {
      if (++n === 1) throw new ProviderError('valhalla 429', 429, 'valhalla');
      return 'route';
    });
    expect(r).toBe('route');
    expect(n).toBe(2);
  });
  it('does not retry "no route" or give up twice', async () => {
    let n = 0;
    await expect(withRetry(ctx, async () => { n++; throw new ProviderError('valhalla 400', 400, 'valhalla'); })).rejects.toThrow('400');
    expect(n).toBe(1);
    n = 0;
    await expect(withRetry(ctx, async () => { n++; throw new ProviderError('valhalla timeout', undefined, 'valhalla'); })).rejects.toThrow('timeout');
    expect(n).toBe(2);
  });
});
