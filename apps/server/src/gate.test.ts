import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROVIDERS } from '@nm/core';
import { createApp } from './app.ts';
import { verifyPaddle } from './billing.ts';
import { sha256Hex, supabaseGate, type Gate, type GateResult } from './gate.ts';

vi.spyOn(console, 'log').mockImplementation(() => {});

const KEY = 'nm_' + 'a'.repeat(48);
const photon = vi.fn(async () =>
  Response.json({ features: [{ geometry: { coordinates: [34.78, 32.08] }, properties: { osm_type: 'N', osm_id: 1, name: 'דיזנגוף סנטר', city: 'תל אביב' } }] }),
);
const gate: Gate = vi.fn(async (key: string, tool: string): Promise<GateResult> =>
  key !== KEY ? { ok: false, reason: key ? 'bad_key' : 'no_key' } : tool === 'search_places' ? { ok: true, plan: 'free' } : { ok: false, reason: 'tool_not_in_plan', plan: 'free' },
);
const app = createApp({ config: DEFAULT_PROVIDERS, fetch: photon as typeof fetch, rateLimit: 1000, origins: ['*'], gate, tools: ['search_places', 'reverse_geocode'] });

const rest = (headers: Record<string, string> = {}, path = '/api/tools/search_places') =>
  app.request(path, { method: 'POST', body: JSON.stringify({ query: 'דיזנגוף' }), headers: { 'content-type': 'application/json', ...headers } });

const mcp = (body: unknown, path = '/mcp', headers: Record<string, string> = {}) =>
  app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });

describe('API keys', () => {
  it('offers only the public tools', async () => {
    const list = (await (await app.request('/api/tools')).json()) as { name: string }[];
    expect(list.map((t) => t.name)).toEqual(['search_places', 'reverse_geocode']);
    expect((await rest({ authorization: `Bearer ${KEY}` }, '/api/tools/get_directions')).status).toBe(404);
  });
  it('needs a key over REST, takes it as a bearer, a header or ?key=', async () => {
    expect((await rest()).status).toBe(401);
    expect((await rest({ authorization: 'Bearer nm_wrong' })).status).toBe(401);
    expect((await rest({ authorization: `Bearer ${KEY}` })).status).toBe(200);
    expect((await rest({ 'x-api-key': KEY })).status).toBe(200);
    expect((await rest({}, `/api/tools/search_places?key=${KEY}`)).status).toBe(200);
  });
  it('lists MCP tools without a key but calls them only with one (header or URL path)', async () => {
    const list = await (await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(['search_places', 'reverse_geocode']);
    const call = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search_places', arguments: { query: 'דיזנגוף' } } };
    const refused = await (await mcp(call)).json();
    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0].text).toMatch(/API key required/);
    const ok = await (await mcp(call, `/mcp/${KEY}`)).json();
    expect(ok.result.isError).toBeFalsy();
    expect(ok.result.content[0].text).toContain('דיזנגוף סנטר');
    const notInPlan = await (await mcp({ ...call, params: { name: 'reverse_geocode', arguments: { lng: 34.78, lat: 32.08 } } }, '/mcp', { authorization: `Bearer ${KEY}` })).json();
    expect(notInPlan.result.content[0].text).toMatch(/not part of your plan/);
  });
});

describe('supabaseGate', () => {
  it('sends only the hash of the key and refuses malformed keys without a call', async () => {
    const f = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => Response.json({ ok: true, plan: 'free', body: init?.body }));
    const g = supabaseGate({ url: 'https://db.test', key: 'pub', secret: 's', fetch: f as typeof fetch });
    expect(await g('nope', 'search_places')).toEqual({ ok: false, reason: 'bad_key' });
    expect(f).not.toHaveBeenCalled();
    const r = await g(KEY, 'search_places');
    const sent = JSON.parse(String((r as { body?: string }).body));
    expect(sent).toEqual({ p_secret: 's', p_hash: await sha256Hex(KEY), p_tool: 'search_places' });
    expect(JSON.stringify(sent)).not.toContain(KEY);
  });
  it('fails closed when the database is down', async () => {
    const g = supabaseGate({ url: 'https://db.test', key: 'pub', secret: 's', fetch: (async () => new Response('', { status: 500 })) as typeof fetch });
    expect(await g(KEY, 'search_places')).toEqual({ ok: false, reason: 'gate_down' });
  });
});

describe('Paddle webhooks', () => {
  it('accepts a correct signature and refuses a wrong or old one', async () => {
    const secret = 'pdl_ntfset_test';
    const body = '{"event_type":"subscription.created"}';
    const ts = Math.floor(Date.now() / 1000);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}:${body}`)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(await verifyPaddle(`ts=${ts};h1=${sig}`, body, secret)).toBe(true);
    expect(await verifyPaddle(`ts=${ts};h1=${sig}`, body + ' ', secret)).toBe(false);
    expect(await verifyPaddle(`ts=${ts - 3600};h1=${sig}`, body, secret)).toBe(false);
    expect(await verifyPaddle(undefined, body, secret)).toBe(false);
  });
});
