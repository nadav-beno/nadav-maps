import { supabaseRpc, type SupabaseGateOptions } from './gate.ts';

/**
 * Paddle Billing webhooks: a subscription was created, changed or ended, so set that user's API plan.
 * Checkout (in the web app's developers screen) passes `customData: { user_id }`, and each plan
 * row in public.api_plans holds its Paddle price id (`billing_price_id`), so prices change in the
 * database and in Paddle, never here. Docs: https://developer.paddle.com/webhooks/signature-verification
 */

async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Checks a "Paddle-Signature: ts=…;h1=…" header against the raw body (5 minutes of clock slack). */
export async function verifyPaddle(header: string | undefined, body: string, secret: string, now = Date.now()): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(';').map((p) => p.split('=') as [string, string]));
  const ts = Number(parts.ts);
  if (!ts || !parts.h1 || Math.abs(now / 1000 - ts) > 300) return false;
  const want = await hmacHex(secret, `${parts.ts}:${body}`);
  return header.split(';').some((p) => p.startsWith('h1=') && sameText(p.slice(3), want));
}

interface PaddleEvent {
  event_type?: string;
  data?: {
    id?: string;
    status?: string;
    customer_id?: string;
    next_billed_at?: string | null;
    custom_data?: { user_id?: string } | null;
    items?: { price?: { id?: string } }[];
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handlePaddle(req: Request, webhookSecret: string, db: SupabaseGateOptions): Promise<Response> {
  const body = await req.text();
  if (!(await verifyPaddle(req.headers.get('paddle-signature') ?? undefined, body, webhookSecret))) {
    return Response.json({ error: 'bad_signature' }, { status: 401 });
  }
  const ev = JSON.parse(body) as PaddleEvent;
  if (!ev.event_type?.startsWith('subscription.')) return Response.json({ ignored: ev.event_type ?? null });
  const d = ev.data ?? {};
  const user = d.custom_data?.user_id;
  const price = d.items?.[0]?.price?.id;
  if (!user || !UUID.test(user) || !price) return Response.json({ ignored: 'no user or price' });
  const result = await supabaseRpc(db, 'api_billing_set', {
    p_secret: db.secret,
    p_user: user,
    p_price_id: price,
    p_status: ev.event_type === 'subscription.canceled' ? 'canceled' : (d.status ?? 'active'),
    p_customer: d.customer_id ?? null,
    p_subscription: d.id ?? null,
    p_renews: d.next_billed_at ?? null,
  });
  return Response.json(result);
}
