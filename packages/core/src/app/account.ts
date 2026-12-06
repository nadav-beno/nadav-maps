import { signal } from '@preact/signals';
import { load, remove, save } from './storage.ts';
import { ACCOUNT_KEY, SupabaseApi, type SupabaseSession } from './supabase.ts';

/**
 * Sign in with Google (Supabase Auth, Google provider).
 *
 * Until now every feature had its own anonymous account: people ("אנשים"), reviews and road
 * reports. Signing in keeps what they hold:
 *   - the people account (or the first anonymous account there is) gets the Google identity linked
 *     to it ("manual linking"), so friends stay friends and the same account opens on any device;
 *   - the other anonymous accounts hand their reviews and reports over to it with a one-time code
 *     (account_handover_start / _finish in supabase/migrations/20261203000000_accounts_api.sql).
 * If that Google account already exists (signed in on another device), we sign in to it instead,
 * and reviews and reports from this device still move over.
 *
 * Google sends the person back with the session in the URL hash (#access_token=…). It is read
 * when this module loads, before the shell writes the map position into the hash, and removed.
 */

export interface AccountProfile {
  userId: string;
  email: string;
  name: string;
  avatar: string;
}

/** The anonymous accounts features keep, oldest and most valuable first. */
export const ANON_KEYS = ['people:session', 'reviews:session', 'roads:session'];

const PROFILE_KEY = 'account:profile';
const PENDING_KEY = 'account:pending';

/** Signed in with Google: who. Null = not signed in. */
export const account = signal<AccountProfile | null>(load<AccountProfile | null>(PROFILE_KEY, null));
/** A message for the account screen after coming back from Google (error or done). */
export const accountNote = signal<string | null>(null);

interface Pending {
  at: number;
  codes: string[];
  /** 'link' = linking Google to an anonymous account; 'signin' = signing in to an existing Google account. */
  mode: 'link' | 'signin';
}

interface AuthReturn {
  access?: string;
  refresh?: string;
  expiresAt?: number;
  expiresIn?: number;
  error?: string;
  errorCode?: string;
}

/** Reads (and removes) what Supabase put in the URL on the way back from Google. */
export function readAuthReturn(href: string): AuthReturn | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const query = url.searchParams;
  const get = (k: string) => hash.get(k) ?? query.get(k) ?? undefined;
  if (hash.get('access_token') && hash.get('refresh_token')) {
    return {
      access: hash.get('access_token')!,
      refresh: hash.get('refresh_token')!,
      expiresAt: Number(hash.get('expires_at')) || undefined,
      expiresIn: Number(hash.get('expires_in')) || undefined,
    };
  }
  const error = get('error_description') ?? get('error');
  if (error && (get('error_code') || get('error'))) return { error, errorCode: get('error_code') };
  return null;
}

/** The address without what Supabase added (tokens or errors). */
export function cleanAuthUrl(href: string): string {
  const url = new URL(href);
  if (/access_token=|error_description=|error=/.test(url.hash)) url.hash = '';
  for (const k of ['error', 'error_code', 'error_description', 'sb']) url.searchParams.delete(k);
  return url.toString();
}

const captured: AuthReturn | null = (() => {
  if (typeof location === 'undefined') return null;
  const r = readAuthReturn(location.href);
  if (r) {
    try {
      history.replaceState(history.state, '', cleanAuthUrl(location.href));
    } catch {
      /* ignore */
    }
  }
  return r;
})();

function anonSessions(): { key: string; s: SupabaseSession }[] {
  return ANON_KEYS.map((key) => ({ key, s: load<SupabaseSession | null>(key, null) })).filter((x): x is { key: string; s: SupabaseSession } => !!x.s);
}

/** One-time codes that let the Google account take over these anonymous accounts' reviews and reports. */
async function handoverCodes(url: string, key: string, keys: string[]): Promise<string[]> {
  const codes: string[] = [];
  for (const k of keys) {
    try {
      codes.push(await new SupabaseApi(url, key, k).rpc<string>('account_handover_start'));
    } catch {
      /* an account the server no longer knows: nothing to move */
    }
  }
  return codes;
}

function backHere(project: string): string {
  const u = new URL(location.href);
  // On localhost the project can come from ?people= (tests, development); the shell drops it from the address.
  if (['localhost', '127.0.0.1'].includes(u.hostname)) u.searchParams.set('people', project);
  u.hash = '';
  for (const k of ['place', 'q', 'cat', 'route', 'list', 'day', 'at']) u.searchParams.delete(k);
  u.searchParams.set('panel', 'account');
  return u.toString();
}

/** Plain sign-in (no anonymous account to keep, or Google already belongs to another account). */
async function goSignIn(url: string, key: string, handover: string[]): Promise<void> {
  const codes = await handoverCodes(url, key, handover);
  save(PENDING_KEY, { at: Date.now(), codes, mode: 'signin' } satisfies Pending);
  location.assign(`${url}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(backHere(url))}`);
}

/** Starts signing in with Google; the page leaves for Google and comes back to the account screen. */
export async function signInWithGoogle(url: string, key: string): Promise<void> {
  const anon = anonSessions();
  if (!anon.length) return goSignIn(url, key, []);
  const [base, ...others] = anon;
  const codes = await handoverCodes(url, key, others.map((o) => o.key));
  const api = new SupabaseApi(url, key, base.key);
  // A valid token for the base account (refreshing it if needed), then ask where to send the person.
  let access: string;
  try {
    access = await api.accessToken();
  } catch {
    return goSignIn(url, key, others.map((o) => o.key));
  }
  const r = await fetch(`${url}/auth/v1/user/identities/authorize?provider=google&skip_http_redirect=true&redirect_to=${encodeURIComponent(backHere(url))}`, {
    headers: { apikey: key, authorization: `Bearer ${access}` },
  });
  const j = (await r.json().catch(() => ({}))) as { url?: string; msg?: string; error_code?: string };
  if (!r.ok || !j.url) {
    // Manual linking switched off in Supabase: fall back to a plain sign-in.
    return goSignIn(url, key, anon.map((a) => a.key));
  }
  save(PENDING_KEY, { at: Date.now(), codes, mode: 'link' } satisfies Pending);
  location.assign(j.url);
}

/** Finishes a sign-in when the page comes back from Google. Call once at startup. */
export async function finishGoogleSignIn(url: string, key: string): Promise<void> {
  const ret = captured;
  if (!ret) return;
  const pending = load<Pending | null>(PENDING_KEY, null);
  remove(PENDING_KEY);
  if (ret.error) {
    // That Google account is already someone's (this person, on another device): sign in to it.
    if (ret.errorCode === 'identity_already_exists' && pending?.mode === 'link') return goSignIn(url, key, ANON_KEYS);
    accountNote.value = /provider is not enabled|Unsupported provider/i.test(ret.error)
      ? 'הכניסה עם Google עוד לא הופעלה בשרת.'
      : 'הכניסה עם Google לא הצליחה. נסו שוב.';
    return;
  }
  const u = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, authorization: `Bearer ${ret.access}` } });
  const user = (await u.json().catch(() => null)) as { id?: string; email?: string; is_anonymous?: boolean; user_metadata?: Record<string, string> } | null;
  if (!u.ok || !user?.id) {
    accountNote.value = 'הכניסה עם Google לא הצליחה. נסו שוב.';
    return;
  }
  const expires = ret.expiresAt ? ret.expiresAt * 1000 : Date.now() + (ret.expiresIn ?? 3600) * 1000;
  save(ACCOUNT_KEY, { access: ret.access!, refresh: ret.refresh!, expires, userId: user.id } satisfies SupabaseSession);
  const meta = user.user_metadata ?? {};
  const profile: AccountProfile = { userId: user.id, email: user.email ?? meta.email ?? '', name: meta.full_name ?? meta.name ?? '', avatar: meta.avatar_url ?? meta.picture ?? '' };
  save(PROFILE_KEY, profile);
  account.value = profile;
  let moved = 0;
  const api = new SupabaseApi(url, key, ACCOUNT_KEY);
  for (const code of pending && Date.now() - pending.at < 10 * 60_000 ? pending.codes : []) {
    try {
      const r = await api.rpc<{ reviews: number; reports: number }>('account_handover_finish', { p_code: code });
      moved += r.reviews;
    } catch {
      /* expired or already used */
    }
  }
  // From now on every feature uses the Google account.
  for (const k of ANON_KEYS) remove(k);
  accountNote.value = moved ? `נכנסתם עם Google. ${moved === 1 ? 'ביקורת אחת עברה' : `${moved} ביקורות עברו`} לחשבון.` : 'נכנסתם עם Google.';
}

/** Signs out on this device. The features go back to anonymous accounts when next needed. */
export function signOutGoogle(): void {
  remove(ACCOUNT_KEY);
  remove(PROFILE_KEY);
  account.value = null;
}

/** The shared Google account's API (null when signed out or the project isn't set). */
export function accountApi(url: string, key: string): SupabaseApi | null {
  if (!url || !key || !account.peek()) return null;
  return new SupabaseApi(url, key, ACCOUNT_KEY);
}
