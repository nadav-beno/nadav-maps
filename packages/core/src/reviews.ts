/**
 * Place reviews ("ביקורות"): our own ratings, the quick tags people pick, and reading the
 * reviews someone already wrote on Google Maps from their Google Takeout export.
 * Pure helpers; the feature is packages/features/reviews, the SQL is
 * supabase/migrations/20261202000000_place_reviews.sql.
 */

/** Quick tags, Google's "what stood out" style. Keys are stored; labels are what people see. */
export const REVIEW_TAGS = {
  tasty: 'טעים',
  good_value: 'שווה את המחיר',
  pricey: 'יקר',
  fast: 'שירות מהיר',
  slow: 'שירות איטי',
  friendly: 'צוות נחמד',
  clean: 'נקי',
  quiet: 'שקט',
  crowded: 'עמוס',
  parking: 'קל לחנות',
  accessible: 'נגיש',
  kids: 'מתאים לילדים',
} as const;
export type ReviewTag = keyof typeof REVIEW_TAGS;

const FOOD = /restaurant|cafe|coffee|bar|pub|bakery|fast_food|food|pizza|ice_cream|deli|eat|diner|bistro|sushi|burger|falafel|hummus|shawarma/i;

/** The tags worth offering for a place: food places get "tasty", everyone gets the rest. */
export function tagsFor(category?: { key: string; value: string }): ReviewTag[] {
  const food = !!category && FOOD.test(category.value);
  const all = Object.keys(REVIEW_TAGS) as ReviewTag[];
  return food ? all : all.filter((t) => t !== 'tasty');
}

export function isReviewTag(t: string): t is ReviewTag {
  return Object.prototype.hasOwnProperty.call(REVIEW_TAGS, t);
}

/** A place worth rating: a business or attraction, not a dropped pin, a street or a city. */
export function isReviewable(p: { id: string; category?: { key: string; value: string }; brand?: string }): boolean {
  if (p.id.startsWith('pt:') && !p.category) return false;
  if (p.brand || p.id.startsWith('ovt:')) return true;
  const c = p.category;
  if (!c) return false;
  if (c.key === 'overture') return true;
  return ['amenity', 'shop', 'tourism', 'leisure', 'craft', 'office', 'healthcare', 'historic', 'club'].includes(c.key)
    && !/^(bench|waste_basket|parking_entrance|bicycle_parking|post_box|vending_machine|drinking_water|recycling|toilets)$/.test(c.value);
}

/** One review as the SQL function returns it. */
export interface ReviewRow {
  id: string;
  stars: number;
  tags: string[];
  body: string | null;
  created_at: string;
  source: 'app' | 'google_import';
  mine: boolean;
}

/** What place_reviews_for returns: the summary plus the newest reviews. */
export interface ReviewSummary {
  count: number;
  /** Average stars, or null with no reviews. */
  avg: number | null;
  /** How many gave 1..5 stars (index 0 = one star). */
  hist: [number, number, number, number, number];
  /** Tag -> how many picked it, most picked first. */
  tags: [string, number][];
  reviews: ReviewRow[];
}

export const EMPTY_SUMMARY: ReviewSummary = { count: 0, avg: null, hist: [0, 0, 0, 0, 0], tags: [], reviews: [] };

/** Makes a summary safe to draw, whatever the server sent. */
export function normalizeSummary(raw: unknown): ReviewSummary {
  const r = (raw ?? {}) as Partial<Record<keyof ReviewSummary, unknown>>;
  const hist = Array.isArray(r.hist) ? r.hist.slice(0, 5).map((n) => Math.max(0, Number(n) || 0)) : [];
  while (hist.length < 5) hist.push(0);
  const tags = r.tags && typeof r.tags === 'object'
    ? Object.entries(r.tags as Record<string, unknown>).map(([k, v]) => [k, Number(v) || 0] as [string, number]).filter(([k, n]) => isReviewTag(k) && n > 0).sort((a, b) => b[1] - a[1])
    : [];
  const reviews = Array.isArray(r.reviews)
    ? (r.reviews as Partial<ReviewRow>[]).filter((x) => x && typeof x.id === 'string' && Number(x.stars) >= 1 && Number(x.stars) <= 5).map((x) => ({
        id: x.id!,
        stars: Math.round(Number(x.stars)),
        tags: Array.isArray(x.tags) ? x.tags.filter((t): t is string => typeof t === 'string' && isReviewTag(t)) : [],
        body: typeof x.body === 'string' && x.body.trim() ? x.body.trim() : null,
        created_at: String(x.created_at ?? ''),
        source: x.source === 'google_import' ? 'google_import' as const : 'app' as const,
        mine: !!x.mine,
      }))
    : [];
  const count = Math.max(0, Number(r.count) || 0);
  const avg = count > 0 && Number.isFinite(Number(r.avg)) ? Math.min(5, Math.max(1, Number(r.avg))) : null;
  return { count, avg, hist: hist as ReviewSummary['hist'], tags, reviews };
}

/** "4.3" (one decimal, like Google). */
export function formatStars(avg: number): string {
  return (Math.round(avg * 10) / 10).toFixed(1);
}

/** Below this many ratings we show the reviews but not an average: one 1-star rating isn't a verdict. */
export const MIN_FOR_AVERAGE = 3;

// ---------- Google Takeout ----------

/** One review read from Takeout, ready for place_review_import. */
export interface ImportedReview {
  name: string;
  address?: string;
  lng: number;
  lat: number;
  stars: number;
  body?: string;
  /** ISO date the review was written. */
  date?: string;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

/**
 * Reads "Maps (your places)/Reviews.json" from Google Takeout. Google has used two shapes:
 * GeoJSON features with `properties.location.name`, `five_star_rating_published` and
 * `review_text_published` (current), and older ones with `Location` / `Star Rating` /
 * `Review Comment`. Entries without a place, a position or 1-5 stars are skipped.
 */
export function parseTakeoutReviews(json: unknown): ImportedReview[] {
  const root = json as { features?: unknown[] } | unknown[];
  const list = Array.isArray(root) ? root : Array.isArray(root?.features) ? root.features : null;
  if (!list) throw new Error('format');
  const out: ImportedReview[] = [];
  for (const f of list as Record<string, any>[]) {
    if (!f || typeof f !== 'object') continue;
    const p = (f.properties ?? f) as Record<string, any>;
    const loc = (p.location ?? p.Location ?? {}) as Record<string, any>;
    const name = String(loc.name ?? loc['Business Name'] ?? p.name ?? '').trim();
    // Takeout writes [0, 0] when it doesn't know where the place is.
    const raw = Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates : null;
    const coords = raw && !(num(raw[0]) === 0 && num(raw[1]) === 0) ? raw : null;
    const geo = loc['Geo Coordinates'] ?? loc.geo ?? {};
    let lng = num(coords?.[0]) ?? num(geo.Longitude) ?? num(geo.longitude);
    let lat = num(coords?.[1]) ?? num(geo.Latitude) ?? num(geo.latitude);
    if (lng === 0 && lat === 0) lng = lat = null;
    const stars = num(p.five_star_rating_published ?? p['Star Rating'] ?? p.rating);
    if (!name || lng === null || lat === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    if (stars === null || stars < 1 || stars > 5) continue;
    const body = String(p.review_text_published ?? p['Review Comment'] ?? p.text ?? '').trim();
    const address = String(loc.address ?? loc.Address ?? '').trim();
    const rawDate = p.date ?? p.Published ?? p.published;
    const d = rawDate ? new Date(rawDate) : null;
    out.push({
      name: name.slice(0, 200),
      ...(address ? { address: address.slice(0, 300) } : {}),
      lng,
      lat,
      stars: Math.round(stars),
      ...(body ? { body: body.slice(0, 2000) } : {}),
      ...(d && !Number.isNaN(d.getTime()) ? { date: d.toISOString() } : {}),
    });
  }
  return out;
}
