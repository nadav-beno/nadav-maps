import { signal } from '@preact/signals';
import { EMPTY_SUMMARY, normalizeSummary, type ImportedReview, type Place, type ReviewSummary } from '@nm/core';
import { providers, SupabaseApi, SupabaseError } from '@nm/core/app';

/**
 * Talking to our Supabase project's place_review_* SQL functions
 * (supabase/migrations/20261202000000_place_reviews.sql). Reading needs no sign-in; rating
 * signs in anonymously first, so one person counts once per place.
 */

let api: SupabaseApi | null = null;
export function service(): SupabaseApi | null {
  if (api) return api;
  const { peopleUrl, peopleKey } = providers.peek();
  if (!peopleUrl || !peopleKey) return null;
  api = new SupabaseApi(peopleUrl, peopleKey, 'reviews:session');
  return api;
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const a = service();
  if (!a) throw new Error('off');
  if (!a.signedIn) await a.signIn();
  return a.rpc<T>(fn, args);
}

/** A friendly Hebrew reason for a failed call. */
export function problem(e: unknown): string {
  if (e instanceof SupabaseError) {
    if (e.code === '54000') return 'דירגתם הרבה מקומות בשעה האחרונה. נסו שוב מאוחר יותר.';
    if (e.code === 'PGRST202' || e.code === '42883' || e.status === 404) return 'הביקורות עוד לא הופעלו בשרת.';
  }
  return 'לא הצלחנו לשמור. בדקו את החיבור ונסו שוב.';
}

/** Bumped after every write, so open cards fetch again. */
export const version = signal(0);

const cache = new Map<string, { at: number; v: number; value: Promise<ReviewSummary> }>();
const TTL = 5 * 60_000;

/** The reviews of a place: by its id, or anything right there with a name that looks the same. */
export function summaryFor(p: Place): Promise<ReviewSummary> {
  const a = service();
  if (!a) return Promise.resolve(EMPTY_SUMMARY);
  const v = version.peek();
  const hit = cache.get(p.id);
  if (hit && hit.v === v && Date.now() - hit.at < TTL) return hit.value;
  const args = { p_key: p.id, p_lng: p.lng, p_lat: p.lat, p_name: p.name };
  const value = (async () => {
    // Signed in: the server also marks which review is mine. Otherwise the publishable key is enough.
    if (a.signedIn) return normalizeSummary(await a.rpc('place_reviews_for', args));
    const r = await fetch(`${a.url}/rest/v1/rpc/place_reviews_for`, {
      method: 'POST',
      headers: { apikey: a.key, 'content-type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!r.ok) throw new SupabaseError(r.statusText, String(r.status), r.status);
    return normalizeSummary(await r.json());
  })();
  value.catch(() => cache.delete(p.id));
  cache.set(p.id, { at: Date.now(), v, value });
  return value;
}

export async function rate(p: Place, stars: number, tags: string[] = [], body = ''): Promise<void> {
  await call('place_review_set', {
    p_key: p.id, p_name: p.name, p_lng: p.lng, p_lat: p.lat, p_stars: stars, p_tags: tags, p_body: body.trim() || null,
  });
  version.value++;
}

export async function unrate(key: string): Promise<number> {
  const n = await call<number>('place_review_delete', { p_key: key });
  version.value++;
  return n;
}

export async function flag(id: string): Promise<void> {
  await call('place_review_flag', { p_id: id });
}

/** Sends imported reviews in chunks; returns how many were saved. */
export async function importReviews(rows: ImportedReview[], onProgress?: (done: number) => void): Promise<number> {
  let saved = 0;
  for (let i = 0; i < rows.length; i += 500) {
    saved += await call<number>('place_review_import', { p_rows: rows.slice(i, i + 500) });
    onProgress?.(Math.min(rows.length, i + 500));
  }
  version.value++;
  return saved;
}

export interface MyReview {
  id: string;
  place_key: string;
  name: string;
  lng: number;
  lat: number;
  stars: number;
  tags: string[];
  body: string | null;
  source: 'app' | 'google_import';
  created_at: string;
}

export async function mine(): Promise<MyReview[]> {
  const a = service();
  if (!a || !a.signedIn) return [];
  const rows = await a.rpc<MyReview[]>('place_reviews_mine', {});
  return Array.isArray(rows) ? rows : [];
}
