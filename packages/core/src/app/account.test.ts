import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const { cleanAuthUrl, readAuthReturn } = await import('./account.ts');
const { ACCOUNT_KEY, SupabaseApi } = await import('./supabase.ts');

const session = (userId: string, expires = Date.now() + 3_600_000) => ({ access: `a-${userId}`, refresh: `r-${userId}`, expires, userId });

describe('the way back from Google', () => {
  it('reads tokens from the hash and errors from the query or hash', () => {
    expect(readAuthReturn('https://x.test/m/?panel=account#access_token=AA&refresh_token=RR&expires_at=2000000000&token_type=bearer')).toEqual({
      access: 'AA',
      refresh: 'RR',
      expiresAt: 2000000000,
      expiresIn: undefined,
    });
    expect(readAuthReturn('https://x.test/m/?panel=account&error=server_error&error_code=identity_already_exists&error_description=Identity+is+already+linked')).toEqual({
      error: 'Identity is already linked',
      errorCode: 'identity_already_exists',
    });
    expect(readAuthReturn('https://x.test/m/?panel=account#15/31.7/35.2')).toBeNull();
  });
  it('removes what Supabase added and keeps the rest', () => {
    expect(cleanAuthUrl('https://x.test/m/?panel=account#access_token=AA&refresh_token=RR')).toBe('https://x.test/m/?panel=account');
    expect(cleanAuthUrl('https://x.test/m/?panel=account&error=e&error_code=c&error_description=d')).toBe('https://x.test/m/?panel=account');
    expect(cleanAuthUrl('https://x.test/m/?q=x#15/31.7/35.2')).toBe('https://x.test/m/?q=x#15/31.7/35.2');
  });
});

describe('one shared account after Google sign-in', () => {
  beforeEach(() => store.clear());
  it('uses the feature’s own anonymous account until there is a Google one', () => {
    store.set('nm:reviews:session', JSON.stringify(session('anon-r')));
    const reviews = new SupabaseApi('https://db.test', 'pub', 'reviews:session');
    const people = new SupabaseApi('https://db.test', 'pub', 'people:session');
    expect(reviews.userId).toBe('anon-r');
    expect(people.signedIn).toBe(false);
    store.set(`nm:${ACCOUNT_KEY}`, JSON.stringify(session('google')));
    expect(reviews.userId).toBe('google');
    expect(people.userId).toBe('google');
    expect(people.isGoogle).toBe(true);
  });
  it('does not sign out of Google when a feature forgets its account, unless the server dropped it', () => {
    store.set(`nm:${ACCOUNT_KEY}`, JSON.stringify(session('google')));
    const people = new SupabaseApi('https://db.test', 'pub', 'people:session');
    people.forget();
    expect(people.signedIn).toBe(true);
    people.forget({ evenGoogle: true });
    expect(people.signedIn).toBe(false);
  });
  it('refreshes a shared token once for every feature', async () => {
    store.set(`nm:${ACCOUNT_KEY}`, JSON.stringify(session('google', Date.now() - 1000)));
    const f = vi.fn(async (url: string) =>
      url.includes('/auth/v1/token')
        ? Response.json({ access_token: 'new', refresh_token: 'r2', expires_in: 3600, user: { id: 'google' } })
        : Response.json({ ok: true }),
    );
    vi.stubGlobal('fetch', f);
    const a = new SupabaseApi('https://db.test', 'pub', 'people:session');
    const b = new SupabaseApi('https://db.test', 'pub', 'reviews:session');
    await Promise.all([a.rpc('x'), b.rpc('y')]);
    expect(f.mock.calls.filter(([u]) => String(u).includes('/auth/v1/token'))).toHaveLength(1);
    expect(JSON.parse(store.get(`nm:${ACCOUNT_KEY}`)!).access).toBe('new');
    vi.unstubAllGlobals();
  });
});
