import { describe, expect, it, vi } from 'vitest';
import { usageMeter } from './usage-meter.ts';
import { handleFlightsRelay } from './flights-proxy.ts';

const flushAll = () => new Promise((r) => setTimeout(r, 0));

describe('usageMeter', () => {
  it('adds calls in batches and pauses at the limit', async () => {
    let t = 0;
    const bodies: unknown[] = [];
    let total = 0;
    const fetch = vi.fn(async (_u: string, init: RequestInit) => {
      const b = JSON.parse(String(init.body)) as { p_calls: number };
      bodies.push(b);
      total += b.p_calls + 1000; // other functions count too
      return new Response(String(total));
    }) as unknown as typeof globalThis.fetch;
    const m = usageMeter({ url: 'https://x.supabase.co', key: 'k', fn: 'flights', limit: 2004, now: () => t, flushMs: 1000, fetch });
    m.hit(); // first call flushes at once
    await flushAll();
    expect(bodies).toEqual([{ p_fn: 'flights', p_calls: 1 }]);
    expect(m.paused()).toBe(false);
    m.hit();
    m.hit();
    expect(bodies.length).toBe(1);
    t = 1500;
    m.hit();
    await flushAll();
    expect(bodies[1]).toEqual({ p_fn: 'flights', p_calls: 3 });
    expect(m.paused()).toBe(true); // 1001, then 2004: at the limit
  });

  it('never pauses when it cannot count', async () => {
    const fetch = vi.fn(async () => new Response('no', { status: 404 })) as unknown as typeof globalThis.fetch;
    const m = usageMeter({ url: 'https://x.supabase.co', key: 'k', fn: 'ships', limit: 1, fetch });
    m.hit();
    await flushAll();
    expect(m.paused()).toBe(false);
    expect(usageMeter({ fn: 'ships', limit: 1 }).paused()).toBe(false);
  });

  it('the relay answers browsers "paused" but keeps serving the cron sweep', async () => {
    const req = (origin?: string) =>
      new Request('https://r/functions/v1/flights', { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify({ url: 'https://curlbus.app/1234' }) });
    const upstream = vi.fn(async () => new Response('{}')) as unknown as typeof fetch;
    const res = await handleFlightsRelay(req('https://nadav-beno.github.io'), upstream, 0, { paused: () => true });
    expect(res.status).toBe(503);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://nadav-beno.github.io');
    expect(upstream).not.toHaveBeenCalled();
    const server = await handleFlightsRelay(req(), upstream, 0, { paused: () => true });
    expect(server.status).toBe(200);
  });
});
