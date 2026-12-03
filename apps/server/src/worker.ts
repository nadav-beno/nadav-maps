// The public API and MCP server as a Cloudflare Worker (free plan: 100,000 requests a day).
// Build: `pnpm --filter @nm/server build:worker` (one bundled file, dist/worker.js); deploy with
// `scripts/ci/deploy-worker.sh` or by hand. Settings (Worker variables and secrets):
//   SUPABASE_URL, SUPABASE_KEY   our Supabase project and its publishable key (keys, plans, usage)
//   API_SECRET                   the shared secret stored in public.api_secrets ('server')
//   PADDLE_WEBHOOK_SECRET        optional: Paddle's webhook secret, turns on POST /billing/paddle
//   GEODATA_URL etc.             provider URLs, as on the Node server (see packages/core/src/config.ts)
import type { Hono } from 'hono';
import { createApp } from './app.ts';
import { supabaseGate } from './gate.ts';
import { PUBLIC_TOOLS } from './public-tools.ts';

type Env = Record<string, string | undefined>;

let app: Hono | null = null;
function appFor(env: Env): Hono {
  if (app) return app;
  const db = env.SUPABASE_URL && env.SUPABASE_KEY && env.API_SECRET ? { url: env.SUPABASE_URL, key: env.SUPABASE_KEY, secret: env.API_SECRET } : null;
  app = createApp({
    env,
    tools: PUBLIC_TOOLS,
    // Without the database every tool call is refused (never an open, unmetered API).
    gate: db ? supabaseGate(db) : async () => ({ ok: false, reason: 'gate_down' }),
    billing: db && env.PADDLE_WEBHOOK_SECRET ? { paddleSecret: env.PADDLE_WEBHOOK_SECRET, db } : undefined,
  });
  return app;
}

export default {
  fetch(req: Request, env: Env): Response | Promise<Response> {
    return appFor(env).fetch(req);
  },
};
