/**
 * API keys: who may call which tool, how often. The rules live in our Supabase project
 * (supabase/migrations/20261203000000_accounts_api.sql, `api_gate`): plans, keys and usage.
 * The server sends only the SHA-256 of the key and the tool's name, never what was asked.
 */

export type GateReason = 'no_key' | 'bad_key' | 'tool_not_in_plan' | 'rate_limited' | 'quota' | 'gate_down';

export interface GateResult {
  ok: boolean;
  reason?: GateReason;
  plan?: string;
  used?: number;
  quota?: number;
  retryAfter?: number;
}

export type Gate = (apiKey: string, tool: string) => Promise<GateResult>;

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Keys look like nm_ + 48 hex characters; anything else is refused without asking the database. */
export const KEY_RE = /^nm_[0-9a-f]{48}$/;

export interface SupabaseGateOptions {
  /** https://<project>.supabase.co */
  url: string;
  /** The project's publishable key. */
  key: string;
  /** The shared secret also stored in public.api_secrets ('server'). */
  secret: string;
  fetch?: typeof fetch;
}

export async function supabaseRpc<T>(o: SupabaseGateOptions, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await (o.fetch ?? fetch)(`${o.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: o.key, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`${fn}: ${r.status}`);
  return (await r.json()) as T;
}

export function supabaseGate(o: SupabaseGateOptions): Gate {
  return async (apiKey, tool) => {
    if (!apiKey) return { ok: false, reason: 'no_key' };
    if (!KEY_RE.test(apiKey)) return { ok: false, reason: 'bad_key' };
    try {
      return await supabaseRpc<GateResult>(o, 'api_gate', { p_secret: o.secret, p_hash: await sha256Hex(apiKey), p_tool: tool });
    } catch {
      return { ok: false, reason: 'gate_down' };
    }
  };
}

/** HTTP status and a Hebrew + English message for a refusal. */
export function refusal(r: GateResult): { status: 401 | 403 | 429 | 503; error: string; message: string } {
  switch (r.reason) {
    case 'no_key':
      return { status: 401, error: 'no_key', message: 'API key required: send "Authorization: Bearer nm_…". Get a free key at https://nadav-beno.github.io/nadav-maps/?panel=developers' };
    case 'bad_key':
      return { status: 401, error: 'bad_key', message: 'Unknown or revoked API key.' };
    case 'tool_not_in_plan':
      return { status: 403, error: 'tool_not_in_plan', message: `This tool is not part of your plan (${r.plan}).` };
    case 'rate_limited':
      return { status: 429, error: 'rate_limited', message: 'Too many calls this minute.' };
    case 'quota':
      return { status: 429, error: 'quota', message: `Monthly quota reached (${r.quota} calls). Upgrade your plan or wait for next month.` };
    default:
      return { status: 503, error: 'gate_down', message: 'Could not check the API key right now. Try again shortly.' };
  }
}
