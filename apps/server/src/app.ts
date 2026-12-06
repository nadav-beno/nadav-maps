import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { providersFromEnv, type ProviderConfig } from '@nm/core';
import { ProviderError, TOOLS, type Tool, type ToolContext } from '@nm/tools';
import { handlePaddle } from './billing.ts';
import { refusal, type Gate, type SupabaseGateOptions } from './gate.ts';

export interface ServerOptions {
  config?: ProviderConfig;
  /** Allowed browser origins for the REST API. */
  origins?: string[];
  /** Requests per minute per client. */
  rateLimit?: number;
  fetch?: typeof fetch;
  /** Environment (process.env on Node, the Worker's env on Cloudflare). */
  env?: Record<string, string | undefined>;
  /** API keys: when set, every tool call needs a key the gate accepts (REST and MCP). */
  gate?: Gate;
  /** Only these tools are offered (the public API leaves out sources we may not resell). Default: all. */
  tools?: string[];
  /** Paddle webhook: its secret and the database the plan is written to. */
  billing?: { paddleSecret: string; db: SupabaseGateOptions };
}

/** The API key of a request: "Authorization: Bearer nm_…", "x-api-key", or ?key= (for MCP clients that take only a URL). */
export function apiKeyOf(req: Request, pathKey?: string): string {
  const auth = req.headers.get('authorization') ?? '';
  const bearer = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
  return bearer || req.headers.get('x-api-key') || pathKey || new URL(req.url).searchParams.get('key') || '';
}

/**
 * One server, two doors to the same tools:
 *   POST /api/tools/<name>   JSON in, JSON out (the web app, scripts)
 *   /mcp                     Model Context Protocol, for Claude and other AI clients
 * Logs never contain coordinates or search text: only tool name, status and duration.
 */
export function createApp(opts: ServerOptions = {}): Hono {
  const env = opts.env ?? (typeof process !== 'undefined' ? process.env : {});
  const config = opts.config ?? providersFromEnv(env);
  const doFetch = opts.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const limit = opts.rateLimit ?? Number(env.RATE_LIMIT_PER_MIN ?? 120);
  const gate = opts.gate;
  const app = new Hono();

  app.use('/api/*', cors({ origin: opts.origins ?? (env.ALLOWED_ORIGINS?.split(',') || ['*']), allowHeaders: ['content-type', 'authorization', 'x-api-key'] }));
  app.use('/mcp/*', cors({ origin: '*', allowHeaders: ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'authorization', 'x-api-key'], exposeHeaders: ['mcp-session-id'] }));
  app.use('/mcp', cors({ origin: '*', allowHeaders: ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'authorization', 'x-api-key'], exposeHeaders: ['mcp-session-id'] }));

  // Simple fixed-window rate limit per client address. Enough for one server; swap for Redis when we run several.
  const hits = new Map<string, { n: number; reset: number }>();
  app.use('*', async (c, next) => {
    if (c.req.path === '/health' || c.req.path.startsWith('/billing/')) return next();
    const key = c.req.header('x-forwarded-for')?.split(',')[0].trim() || c.req.header('x-real-ip') || 'local';
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + 60_000 });
    else if (++h.n > limit) {
      c.header('retry-after', String(Math.ceil((h.reset - now) / 1000)));
      return c.json({ error: 'rate_limited', message: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, 429);
    }
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    return next();
  });

  const ctxFor = (signal?: AbortSignal, lang = 'he'): ToolContext => ({ config, fetch: doFetch, signal, lang });
  const offered = (TOOLS as Tool[]).filter((t) => !opts.tools || opts.tools.includes(t.name));
  const byName = new Map(offered.map((t) => [t.name, t]));

  const log = (tool: string, status: string, start: number) =>
    console.log(JSON.stringify({ at: new Date().toISOString(), tool, status, ms: Date.now() - start }));

  app.get('/health', (c) => c.json({ ok: true }));

  app.get('/', (c) =>
    c.json({
      name: 'Nadav Maps API',
      rest: 'POST /api/tools/<name> with a JSON body; GET /api/tools lists the tools and their JSON schemas',
      mcp: '/mcp (Streamable HTTP, stateless)',
      auth: gate ? 'Authorization: Bearer <key> (or ?key=<key>). Free key: https://nadav-beno.github.io/nadav-maps/?panel=developers' : 'none',
      attribution: 'Map data © OpenStreetMap contributors (ODbL); places from Overture Maps Foundation; photos from Wikimedia Commons (each with its own licence).',
      tools: offered.map((t) => t.name),
    }),
  );

  if (opts.billing) {
    const b = opts.billing;
    app.post('/billing/paddle', (c) => handlePaddle(c.req.raw, b.paddleSecret, b.db));
  }

  app.get('/api/tools', (c) =>
    c.json(offered.map((t) => ({ name: t.name, title: t.title, description: t.description, input: z.toJSONSchema(t.input) }))),
  );

  app.post('/api/tools/:name', async (c) => {
    const tool = byName.get(c.req.param('name'));
    if (!tool) return c.json({ error: 'unknown_tool' }, 404);
    const start = Date.now();
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'bad_json' }, 400);
    }
    const parsed = tool.input.safeParse(body);
    if (!parsed.success) {
      log(tool.name, 'invalid', start);
      return c.json({ error: 'invalid_input', issues: parsed.error.issues }, 400);
    }
    if (gate) {
      const g = await gate(apiKeyOf(c.req.raw), tool.name);
      if (!g.ok) {
        const r = refusal(g);
        log(tool.name, r.error, start);
        if (g.retryAfter) c.header('retry-after', String(g.retryAfter));
        return c.json({ error: r.error, message: r.message }, r.status);
      }
    }
    try {
      const result = await tool.run(parsed.data, ctxFor(c.req.raw.signal, c.req.header('accept-language')?.slice(0, 2) || 'he'));
      log(tool.name, 'ok', start);
      return c.json(result as object);
    } catch (e) {
      log(tool.name, e instanceof ProviderError ? `provider_${e.status ?? 'down'}` : 'error', start);
      if (e instanceof ProviderError) return c.json({ error: 'provider_error', message: e.message }, 502);
      return c.json({ error: 'failed', message: (e as Error).message }, 500);
    }
  });

  const mcp = async (c: { req: { raw: Request; param(k: string): string | undefined } }) => {
    // Stateless: a fresh server per request, so any instance can answer any request.
    const key = apiKeyOf(c.req.raw, c.req.param('key'));
    const server = buildMcpServer((signal) => ctxFor(signal), { tools: offered, gate: gate && ((tool) => gate(key, tool)) });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    const res = await transport.handleRequest(c.req.raw);
    c.req.raw.signal.addEventListener('abort', () => void server.close());
    return res;
  };
  app.all('/mcp', (c) => mcp(c));
  // For MCP clients that take only a URL: https://…/mcp/nm_…
  app.all('/mcp/:key', (c) => mcp(c));

  return app;
}

export function buildMcpServer(
  ctx: (signal?: AbortSignal) => ToolContext,
  opts: { tools?: Tool[]; gate?: (tool: string) => ReturnType<Gate> } = {},
): McpServer {
  const server = new McpServer(
    { name: 'nadav-maps', version: '0.2.0' },
    { instructions: "Maps tools from Nadav Maps: search places and addresses worldwide (Hebrew-aware, our own data for Israel), reverse geocoding, place details, businesses nearby by category, photos, road alerts (speed cameras and drivers' reports), and, where the server offers them, routes, public transport, weather, live flights and ships. Coordinates are [lng, lat]. Map data © OpenStreetMap contributors; places © Overture Maps Foundation." },
  );
  for (const tool of opts.tools ?? (TOOLS as Tool[])) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.input as never, annotations: { readOnlyHint: true, openWorldHint: true } },
      (async (input: unknown, extra: { signal?: AbortSignal }) => {
        const start = Date.now();
        if (opts.gate) {
          const g = await opts.gate(tool.name);
          if (!g.ok) return { isError: true, content: [{ type: 'text', text: refusal(g).message }] };
        }
        try {
          const result = await tool.run(input as never, ctx(extra?.signal));
          console.log(JSON.stringify({ at: new Date().toISOString(), tool: tool.name, via: 'mcp', status: 'ok', ms: Date.now() - start }));
          return { content: [{ type: 'text', text: JSON.stringify(compact(tool.name, result)) }] };
        } catch (e) {
          console.log(JSON.stringify({ at: new Date().toISOString(), tool: tool.name, via: 'mcp', status: 'error', ms: Date.now() - start }));
          return { isError: true, content: [{ type: 'text', text: (e as Error).message }] };
        }
      }) as never,
    );
  }
  return server;
}

/** AI clients don't need thousands of route coordinates; keep the answer small. */
function compact(name: string, result: unknown): unknown {
  if (name === 'get_directions' && Array.isArray(result)) {
    return result.map((r: { geometry?: unknown[] }) => ({ ...r, geometry: undefined, geometryPoints: r.geometry?.length }));
  }
  return result;
}
