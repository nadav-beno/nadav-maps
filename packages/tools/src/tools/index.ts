import { closeness, distance, fuzzyScore, isBigArea, samePlace, lineLength, sampleLine, snapToLine, nameIndex, namesFileIndex, namesFileIndexNow, normalizeQuery, parsePlaceId, prepareQuery, queryVariants, regionAt, suggestCorrections, swapKeyboardLayout, trafficProvider, type BBox, type BusTrip, type Correction, type Departure, type LiveVehicle, type LngLat, type Place, type PreparedQuery } from '@nm/core';
import { z } from 'zod';
import { CATEGORIES, categoryById } from '../categories.ts';
import { defineTool, ProviderError, type ToolContext } from '../define.ts';
import { findFlight } from '../providers/adsb.ts';
import { liveAircraft, type Bbox } from '../providers/live-aircraft.ts';
import { flightRoute } from '../providers/flight-route.ts';
import { liveShips, shipTrack, vesselInfo } from '../providers/ships.ts';
import { flightTrack } from '../providers/flight-track.ts';
import { airQualityAt } from '../providers/air-quality.ts';
import { marineForecast, weatherForecast, weatherGrid } from '../providers/open-meteo.ts';
import { commonsPhotosNear } from '../providers/commons.ts';
import { overpassAlongLine, overpassCategory, overpassDetails, overpassIdentify, overpassInside } from '../providers/overpass.ts';
import { photonReverse, photonSearch } from '../providers/photon.ts';
import { placesIndexSearch } from '../providers/places-index.ts';
import { placesTilesCategory } from '../providers/places-tiles.ts';
import { localgeoDetails, localgeoIdentify, localgeoNamesUrl, localgeoReverse, localgeoSearch, mergePlaces } from '../providers/localgeo.ts';
import { hereIncidents, hereTrafficTime } from '../providers/here.ts';
import { streetImagesNear } from '../providers/mapillary.ts';
import { roadAlertsAlong } from '../providers/road-alerts.ts';
import { NO_KEY_MESSAGE, tomtomIncidents, tomtomTrafficTime } from '../providers/tomtom.ts';
import { curlbusArrivals } from '../providers/curlbus.ts';
import { openBusVehicles } from '../providers/openbus.ts';
import { transitDepartures, transitPlan, transitTrip, transitVehicles } from '../providers/transitous.ts';
import { valhallaGuidance, valhallaRoute } from '../providers/valhalla.ts';
import { wikipediaSummary } from '../providers/wikipedia.ts';

const lng = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);
const point = z.tuple([lng, lat]);

export const searchPlaces = defineTool({
  name: 'search_places',
  title: 'חיפוש מקומות',
  description:
    'Search places and addresses worldwide (Hebrew or any language). Optionally bias results toward a point. Returns places with stable ids ("osm:n123").',
  input: z.object({
    query: z.string().min(1).max(200),
    near: point.optional().describe('[lng, lat] to prefer results near'),
    zoom: z.number().min(0).max(22).optional().describe('How local the bias is (map zoom)'),
    limit: z.number().int().min(1).max(20).default(8),
    bbox: z.tuple([lng, lat, lng, lat]).optional().describe('[west, south, east, north] to search only inside (e.g. "search this area")'),
    exact: z.boolean().default(false).describe('Search the text as typed, without correcting spelling mistakes'),
  }),
  async run(input, ctx) {
    const opts = { near: input.near as LngLat | undefined, zoom: input.zoom, limit: input.limit, bbox: input.bbox as BBox | undefined };
    // "ctu" is "באו" typed with the keyboard on English: when the Hebrew reading finds
    // something, it leads (Google turns "ctu" into "באולינג", not into a bus stop in Manila).
    // Asked only when the Latin text found nothing within reach of the user.
    const swapped = !input.exact ? hebrewLayoutReading(input.query) : null;
    // Businesses from our own places index, anywhere in the region (not only loaded tiles).
    const businesses = placesIndexSearch(ctx, input.query, { near: opts.near, limit: input.limit }).catch(() => undefined);
    const first = withBusinesses(await searchText(ctx, input.query, opts), await businesses);
    const near = opts.near;
    const nothingClose = !!near && first.places.length > 0 && !first.places.some((p) => distance(near, [p.lng, p.lat]) < 300_000);
    const other = swapped && nothingClose ? await searchText(ctx, swapped, opts).catch(() => null) : null;
    if (swapped && other?.places.length && hasStrongMatch(other.places, swapped)) {
      const ids = new Set(other.places.map((p) => p.id));
      const lead = other.places.map((p) => ({ ...p, correctedQuery: swapped }));
      return rankResults([...lead, ...first.places.filter((p) => !ids.has(p.id))], input.query, opts.near).slice(0, input.limit);
    }
    if (first.strong) return (first.mixed ? rankResults(first.places, input.query, opts.near) : first.places).slice(0, input.limit);
    let results = first.places;
    // Nothing that looks like what was typed: probably a typo. Ask again with the likeliest
    // corrections (at most two more searches), like Google's "showing results for".
    if (!input.exact && !hasStrongMatch(results, input.query)) {
      const corrections = await correctionsFor(ctx, input.query, opts);
      let extra = 0;
      outer: for (const c of corrections) {
        for (const text of [c.text, c.alt]) {
          if (!text || extra >= 2) continue;
          extra++;
          const more = (await searchText(ctx, text, opts)).places;
          if (more.length && (hasStrongMatch(more, text) || !results.length)) {
            const ids = new Set(more.map((m) => m.id));
            results = [...more.map((m) => ({ ...m, correctedQuery: c.text })), ...results.filter((r) => !ids.has(r.id))];
            break outer;
          }
        }
      }
    }
    return rankResults(results, input.query, opts.near).slice(0, input.limit);
  },
});

/** Add businesses from the places index to a search's results (minus the ones already there). */
function withBusinesses(r: { places: Place[]; strong: boolean }, biz: Place[] | undefined): { places: Place[]; strong: boolean; mixed?: boolean } {
  if (!biz?.length) return r;
  const fresh = biz.filter((b) => !r.places.some((p) => samePlace(p, b, 150)));
  return { places: [...r.places, ...fresh], strong: r.strong, mixed: fresh.length > 0 };
}

/** The Hebrew a lower-case Latin query reads as on a Hebrew keyboard ("ctu" -> "באו"), or null. */
export function hebrewLayoutReading(query: string): string | null {
  const q = query.trim();
  if (q.length > 24 || /[A-Z0-9]/.test(q)) return null;
  const he = swapKeyboardLayout(q);
  return he && /^[א-ת ]+$/.test(he) && he.replace(/ /g, '').length >= 2 ? he : null;
}

type SearchOpts = { near?: LngLat; zoom?: number; limit?: number; bbox?: BBox };

/** One search: our own OSM data first (regions with geodata, e.g. Israel), then Photon when that has no good answer. */
async function searchText(ctx: ToolContext, text: string, opts: SearchOpts): Promise<{ places: Place[]; strong: boolean }> {
  const local = await localgeoSearch(ctx, text, opts);
  if (local?.strong) return { places: local.places, strong: true };
  let results: Place[];
  try {
    results = await photonSearch(ctx, normalizeQuery(text), opts);
    // Hebrew prefixes and connector words hurt recall; retry with variants when thin.
    if (results.length < 3) {
      for (const v of queryVariants(text)) {
        const more = await photonSearch(ctx, v, opts);
        const ids = new Set(results.map((r) => r.id));
        results = [...results, ...more.filter((m) => !ids.has(m.id))];
        if (results.length >= 3) break;
      }
    }
  } catch (e) {
    if (local?.places.length) return { places: local.places, strong: false };
    throw e;
  }
  // Settlements and exact names stay on top; the rest come after Photon's.
  if (local?.places.length) results = mergePlaces(mergePlaces(local.top, results), local.places);
  return { places: results, strong: false };
}

/** How long a weak search may wait for the region's full names list the first time it is needed. */
const NAMES_WAIT_MS = 4000;

/**
 * Corrections for a query that found nothing good. Where the region has our geodata, from its
 * full names list (it includes the built-in names), loaded on this first need and then kept
 * in memory; if it is slow to arrive, or missing, from the small built-in dictionary.
 */
async function correctionsFor(ctx: ToolContext, query: string, opts: SearchOpts): Promise<Correction[]> {
  const url = await localgeoNamesUrl(ctx, opts).catch(() => null);
  let idx = url ? namesFileIndexNow(url) : null;
  if (url && !idx) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((r) => (timer = setTimeout(() => r(null), NAMES_WAIT_MS)));
    idx = await Promise.race([namesFileIndex(url, ctx.fetch), timeout]);
    clearTimeout(timer);
  }
  return suggestCorrections(query, idx ?? (await nameIndex()), { limit: 2 });
}

/** Does any result's name look like the query (typos, other script and text still being typed allowed)? */
export function hasStrongMatch(places: Place[], query: string): boolean {
  const pq = prepareQuery(query);
  return places.some((p) => resultScore(pq, p) >= 0.78);
}

function resultScore(pq: PreparedQuery, p: Place): number {
  const s = fuzzyScore(pq, p.name);
  if (s >= 0.95 || !p.address) return s;
  // "דיזנגוף תל אביב" also matches the street "דיזנגוף" in "תל אביב-יפו".
  const parts = p.address.split(',').map((s) => s.trim());
  const city = parts.length > 1 ? parts[parts.length - 2] : parts[0];
  return Math.max(s, fuzzyScore(pq, `${p.name} ${city}`) * 0.98);
}

/**
 * Re-rank search results: how well the name matches (the corrected query for corrected
 * results), the engine's own order (importance), and closeness to `near` (the user, or the
 * map they are looking at). For businesses, streets and addresses closeness wins between
 * equal matches, like Google: the branch in your city before the one in the next city, and
 * never one in a far city first. Cities and regions keep the engine's importance ("פריז" is
 * Paris, not a street nearby).
 */
export function rankResults(places: Place[], query: string, near?: LngLat): Place[] {
  if (places.length < 2) return places;
  const prepared = new Map<string, PreparedQuery>();
  const pqFor = (t: string) => prepared.get(t) ?? (prepared.set(t, prepareQuery(t)), prepared.get(t)!);
  const n = places.length;
  const dist = places.map((p) => (near ? distance(near, [p.lng, p.lat]) : 0));
  // Something within reach (300 km) means a result on another continent is a wrong guess.
  const anyNear = near ? dist.some((d) => d < 300_000) : false;
  const scored = places.map((p, i) => {
    const match = resultScore(pqFor(p.correctedQuery ?? query), p);
    const close = near ? closeness(dist[i]) : 0;
    const order = 1 - i / n;
    const area = isBigArea(p);
    // Weak matches all look the same (category searches: "פיצה"); only clear matches move up.
    const m = match >= 0.7 ? match : 0;
    // A city named exactly is what was meant, wherever it is ("פריז" is Paris, not the street).
    let s = area ? 0.5 * m + 0.3 * order + 0.2 * close + (m >= 0.95 ? 0.2 : 0) : 0.5 * m + 0.06 * order + 0.44 * close;
    if (anyNear && dist[i] > 1_500_000 && !area) s -= 1;
    return { p, s };
  });
  return scored.sort((a, b) => b.s - a.s).map((x) => x.p);
}



/**
 * The result search should open right away instead of a list, like Google does for
 * "דיזנגוב תל אביב": a clear match on a street, city or landmark, well ahead of the rest.
 */
export function confidentResult(places: Place[], query: string): Place | null {
  const first = places[0];
  if (!first) return null;
  const pq = prepareQuery(first.correctedQuery ?? query);
  const s0 = resultScore(pq, first);
  const kind = first.category?.key ?? '';
  const landmark = ['highway', 'place', 'boundary', 'tourism', 'historic', 'aeroway', 'railway', 'leisure', 'natural'].includes(kind) || ['mall', 'hospital', 'university', 'college', 'stadium'].includes(first.category?.value ?? '');
  if (!landmark || s0 < 0.86) return null;
  // The same street in pieces does not count as a rival; the same name in another town does.
  const rest = places.slice(1).filter((p) => !(p.name === first.name && distance([p.lng, p.lat], [first.lng, first.lat]) < 3000));
  const s1 = rest.length ? Math.max(...rest.map((p) => resultScore(pq, p))) : 0;
  return s1 <= s0 - 0.12 ? first : null;
}

export const reverseGeocode = defineTool({
  name: 'reverse_geocode',
  title: 'מה יש בנקודה',
  description: 'Find the address or place at a coordinate.',
  input: z.object({ lng, lat }),
  async run(input, ctx) {
    return (await localgeoReverse(ctx, input.lng, input.lat)) ?? photonReverse(ctx, input.lng, input.lat);
  },
});

export const placeDetails = defineTool({
  name: 'place_details',
  title: 'פרטי מקום',
  description: 'Details of a place by its id ("osm:n123"): opening hours, phone, website, accessibility, image.',
  input: z.object({ id: z.string().regex(/^osm:[nwr]\d+$/, 'expected an OSM place id like osm:n123') }),
  async run(input, ctx) {
    const { osm } = parsePlaceId(input.id);
    if (!osm) return null;
    return (await localgeoDetails(ctx, osm.type, osm.id)) ?? overpassDetails(ctx, osm.type, osm.id);
  },
});

export const identifyPlace = defineTool({
  name: 'identify_place',
  title: 'זיהוי מקום לפי שם ומיקום',
  description: 'Find the OSM place with this name near a coordinate (e.g. a label tapped on the map) and return its details.',
  input: z.object({ name: z.string().min(1).max(200), lng, lat }),
  async run(input, ctx) {
    const local = await localgeoIdentify(ctx, input.name, input.lng, input.lat);
    return local !== undefined ? local : overpassIdentify(ctx, input.name, input.lng, input.lat);
  },
});

export const searchNearby = defineTool({
  name: 'search_nearby',
  title: 'חיפוש לפי קטגוריה',
  description: `Find places of a category inside a bounding box. Categories: ${CATEGORIES.map((c) => c.id).join(', ')}.`,
  input: z.object({
    category: z.enum(CATEGORIES.map((c) => c.id) as [string, ...string[]]),
    bbox: z.tuple([lng, lat, lng, lat]).describe('[west, south, east, north]'),
    limit: z.number().int().min(1).max(100).default(40),
    near: point.optional().describe('[lng, lat] to search outward from (default: the middle of bbox)'),
  }),
  async run(input, ctx) {
    const [w, s, e, n] = input.bbox;
    // Overpass gets slow on huge boxes; refuse rather than time out.
    if ((e - w) * (n - s) > 0.5) throw new Error('האזור גדול מדי. התקרבו במפה ונסו שוב.');
    const cat = categoryById(input.category)!;
    const center: LngLat = input.near ? (input.near as LngLat) : [(w + e) / 2, (s + n) / 2];
    // Our own places tiles first (fast, same origin); the public Overpass server is often
    // overloaded and used to leave the results loading. Overpass fills in where ours has few.
    const own = await placesTilesCategory(ctx, cat.overture, input.bbox as BBox, center, input.limit).catch(() => undefined);
    if (own && own.length >= Math.min(8, input.limit)) return own;
    try {
      const osm = await overpassCategory(ctx, cat.filters, input.bbox as BBox, input.limit);
      if (!own?.length) return osm;
      const near = (a: Place, b: Place) => a.name === b.name && distance([a.lng, a.lat], [b.lng, b.lat]) < 150;
      return [...own, ...osm.filter((o) => !own.some((p) => near(o, p)))].slice(0, input.limit);
    } catch (err) {
      if (own?.length) return own;
      throw err;
    }
  },
});

export const getDirections = defineTool({
  name: 'get_directions',
  title: 'מסלול',
  description:
    'Route between 2 to 10 points by car, motorcycle, walking or bike. Returns up to 3 alternatives with distance (m), duration (s), geometry, tags (toll, ferry, highway) and Hebrew turn-by-turn steps.',
  input: z.object({
    waypoints: z.array(point).min(2).max(10).describe('[[lng, lat], ...] origin first, destination last'),
    mode: z.enum(['car', 'walk', 'bike', 'motorcycle']).default('car'),
    alternatives: z.number().int().min(0).max(2).default(2),
    avoidTolls: z.boolean().default(false),
    avoidHighways: z.boolean().default(false),
    avoidFerries: z.boolean().default(false),
    avoidUnpaved: z.boolean().default(false).describe('Car, motorcycle and bike: keep to paved roads'),
    avoidStairs: z.boolean().default(false).describe('Walking: avoid steps and stairs (strollers, wheelchairs)'),
    heading: z.number().min(0).max(360).optional().describe('Current heading, for re-routing while driving'),
    includeGeometry: z.boolean().default(true),
  }),
  async run(input, ctx) {
    const routes = await valhallaRoute(ctx, input.waypoints as LngLat[], input.mode, input);
    return input.includeGeometry ? routes : routes.map((r) => ({ ...r, geometry: [] }));
  },
});

export const routeGuidance = defineTool({
  name: 'route_guidance',
  title: 'מגבלות מהירות ונתיבים במסלול',
  description:
    'Speed limits (km/h by geometry index range) and lane arrows at junctions for a route from get_directions, for turn-by-turn navigation. Pass the same waypoints and mode, and the route geometry. Parts the router has no data for come back empty.',
  input: z.object({
    waypoints: z.array(point).min(2).max(10),
    geometry: z.array(point).min(2).max(20000),
    mode: z.enum(['car', 'walk', 'bike', 'motorcycle']).default('car'),
  }),
  run: (input, ctx) => valhallaGuidance(ctx, input.waypoints as LngLat[], input.geometry as LngLat[], input.mode),
});

/** A place found along a route, with how far along it is and the extra time to stop there. */
export type AlongPlace = Place & { alongM: number; offM: number; detourS: number; openingHours?: string };

/**
 * Order places by where they are along the route (ahead of `fromIndex` only) and estimate
 * the detour: there and back at town speed from the nearest point of the route.
 */
export function placesAlong(places: (Place & { openingHours?: string })[], line: LngLat[], fromIndex = 0, maxOffM = 2000): AlongPlace[] {
  const start = lineLength(line, 0, fromIndex);
  const out: AlongPlace[] = [];
  for (const p of places) {
    const snap = snapToLine([p.lng, p.lat], line, fromIndex);
    if (snap.distanceM > maxOffM) continue;
    const alongM = lineLength(line, 0, snap.index) + distance(line[snap.index], snap.point) - start;
    const detourS = Math.max(60, Math.round((2 * snap.distanceM) / 8.3 / 60) * 60);
    out.push({ ...p, alongM: Math.round(alongM), offM: Math.round(snap.distanceM), detourS });
  }
  return out.sort((a, b) => a.detourS - b.detourS || a.alongM - b.alongM);
}

export const searchAlongRoute = defineTool({
  name: 'search_along_route',
  title: 'חיפוש לאורך המסלול',
  description: `Find places of a category close to a route (e.g. fuel or coffee on the way), with how far along the route each is (m) and the estimated extra time to stop (s). Categories: ${CATEGORIES.map((c) => c.id).join(', ')}.`,
  input: z.object({
    category: z.enum(CATEGORIES.map((c) => c.id) as [string, ...string[]]),
    geometry: z.array(point).min(2).max(20000).describe('The route line, [[lng, lat], ...]'),
    fromIndex: z.number().int().min(0).default(0).describe('Only places ahead of this geometry index (the current position)'),
    radius: z.number().int().min(100).max(3000).default(800),
    limit: z.number().int().min(1).max(40).default(20),
  }),
  async run(input, ctx) {
    const line = (input.geometry as LngLat[]).slice(Math.min(input.fromIndex, input.geometry.length - 2));
    const total = lineLength(line);
    // Long routes: look at the next 150 km only, the way Google does on the road.
    const ahead = total > 150000 ? line.slice(0, Math.max(2, snapToLine(sampleLine(line, 2 + Math.ceil(total / 150000))[1].p, line).index + 1)) : line;
    const simple = sampleLine(ahead, Math.min(120, Math.max(10, Math.ceil(lineLength(ahead) / 1000)))).map((s) => s.p);
    const found = await overpassAlongLine(ctx, categoryById(input.category)!.filters, simple, input.radius, 80);
    return placesAlong(found.filter((p) => p.tags.name || p.tags.brand), ahead, 0, input.radius * 1.5).slice(0, input.limit);
  },
});

export const placesInside = defineTool({
  name: 'places_inside',
  title: 'מדריך מקומות בתוך מתחם',
  description: 'Shops, restaurants and services inside a mall, airport terminal, campus or other mapped area (OSM way or relation id), with the floor ("level" tag) when known.',
  input: z.object({ id: z.string().regex(/^osm:[wr]\d+$/, 'expected an OSM way or relation id like osm:w123'), limit: z.number().int().min(1).max(300).default(200) }),
  async run(input, ctx) {
    const { osm } = parsePlaceId(input.id);
    if (!osm || osm.type === 'node') return [];
    return overpassInside(ctx, osm.type, osm.id, input.limit);
  },
});

export const placePhotos = defineTool({
  name: 'place_photos',
  title: 'תמונות של מקום',
  description: 'Free photos taken at a place, from Wikimedia Commons, with author and licence for each (show them with the photo).',
  input: z.object({ lng, lat, radius: z.number().int().min(10).max(1000).default(120), limit: z.number().int().min(1).max(50).default(20) }),
  run: (input, ctx) => commonsPhotosNear(ctx, input.lng, input.lat, input.radius, input.limit),
});

export const streetImagery = defineTool({
  name: 'street_imagery',
  title: 'תמונות רחוב',
  description:
    'Street-level photos near a point, nearest first, from Mapillary (CC BY-SA 4.0, contributed): id, position, distance (m), thumbnail URLs, when taken, which way the camera looked, whether it is a 360° photo, and the photographer. Credit "© Mapillary" when showing them. Needs a configured Mapillary token.',
  input: z.object({ lng, lat, radius: z.number().int().min(5).max(300).default(60), limit: z.number().int().min(1).max(30).default(10) }),
  run: (input, ctx) => streetImagesNear(ctx, [input.lng, input.lat], input.radius, input.limit),
});

export const airQuality = defineTool({
  name: 'air_quality',
  title: 'איכות אוויר',
  description: 'Current air quality (European AQI, PM2.5, PM10) at up to 50 points, from Open-Meteo (CAMS model data, CC BY 4.0).',
  input: z.object({ points: z.array(point).min(1).max(50) }),
  run: (input, ctx) => airQualityAt(ctx, input.points as LngLat[]),
});

export const weatherForecastTool = defineTool({
  name: 'weather_forecast',
  title: 'תחזית מזג אוויר',
  description:
    'Weather at a point, like a phone weather app: current conditions (temperature, feels like, humidity, dew point, wind and gusts, pressure, visibility, UV index, cloud cover), precipitation every 15 minutes for the next 2 hours, hourly for 24 hours back and 48 ahead (incl. UV, clear-sky UV, solar radiation, chance of rain), and 10 days (max/min, rain, sunrise/sunset, max UV, wind). Metric units, Unix-second times, the point\'s IANA time zone. From Open-Meteo (CC BY 4.0). Null when weather is switched off.',
  input: z.object({ at: point.describe('[lng, lat]') }),
  run: (input, ctx) => weatherForecast(ctx, input.at as LngLat),
});

export const weatherGridTool = defineTool({
  name: 'weather_grid',
  title: 'מזג אוויר על המפה',
  description:
    'Hourly temperature (°C), precipitation (mm), wind speed (km/h) and direction (degrees from), UV index, cloud cover (%), visibility (m) and WMO weather code at up to 100 points, for weather map layers. Each point has `start` (Unix seconds of the first hour) and one value per hour. From Open-Meteo (CC BY 4.0).',
  input: z.object({
    points: z.array(point).min(1).max(100),
    hours: z.number().int().min(1).max(72).default(48),
  }),
  run: (input, ctx) => weatherGrid(ctx, input.points as LngLat[], input.hours),
});

export const marineForecastTool = defineTool({
  name: 'marine_forecast',
  title: 'מצב הים',
  description:
    'The sea near a coastal point: significant wave height (m), wave direction (degrees from) and period (s), swell height, sea surface temperature (°C), now, hourly for 48 hours and the daily max wave height for 7 days. Uses the nearest sea cell; null for points more than ~20 km from the sea or when the source is switched off. From Open-Meteo marine (CC BY 4.0).',
  input: z.object({ at: point.describe('[lng, lat]') }),
  run: (input, ctx) => marineForecast(ctx, input.at as LngLat),
});

export const placeSummary = defineTool({
  name: 'place_summary',
  title: 'תיאור מקום מוויקיפדיה',
  description:
    'Short description and photo of a place from Wikipedia, in the UI language when an article exists. Pass the OSM "wikipedia" tag ("he:Title") and/or "wikidata" id ("Q123") from place_details.',
  input: z
    .object({
      wikipedia: z.string().max(300).optional(),
      wikidata: z.string().regex(/^Q\d+$/).optional(),
    })
    .refine((v) => v.wikipedia || v.wikidata, 'wikipedia or wikidata is required'),
  run: (input, ctx) => wikipediaSummary(ctx, input),
});

export const transitDirections = defineTool({
  name: 'transit_directions',
  title: 'מסלול בתחבורה ציבורית',
  description:
    'Public transport journeys (bus, train, light rail, ferry) between two points, with walking to and from stops. Times are ISO 8601; live times when the operator publishes them. Returns up to 5 options with each leg: line, headsign, stops, times and geometry.',
  input: z.object({
    from: point.describe('[lng, lat] origin'),
    to: point.describe('[lng, lat] destination'),
    time: z.string().datetime({ offset: true }).optional().describe('Departure (or arrival with arriveBy) time, ISO 8601; default now'),
    arriveBy: z.boolean().default(false),
    wheelchair: z.boolean().default(false).describe('Only step-free journeys'),
    fewerTransfers: z.boolean().default(false).describe('Prefer journeys with fewer changes'),
    lessWalking: z.boolean().default(false).describe('Prefer journeys with less walking'),
    maxItineraries: z.number().int().min(1).max(8).default(5),
  }),
  run: (input, ctx) => transitPlan(ctx, input.from as LngLat, input.to as LngLat, input),
});

export const transitDeparturesTool = defineTool({
  name: 'transit_departures',
  title: 'יציאות מתחנה',
  description:
    'Next public transport departures from the stops around a point (or from one stop id): line, headsign, time, and whether the time is live. In Israel, bus times around a point are live arrival predictions from the Ministry of Transport SIRI feed (predicted: true, with the bus position when known); trains and light rail come from Transitous.',
  input: z.object({
    near: point.optional().describe('[lng, lat]; departures from all stops within radius'),
    radius: z.number().int().min(20).max(1000).default(200),
    stopId: z.string().max(200).optional(),
    stopCode: z.string().regex(/^\d{1,8}$/).optional().describe("Israel: the stop's own code (the number on the sign, OSM ref); with near, live bus arrivals at just that stop"),
    time: z.string().datetime({ offset: true }).optional(),
    limit: z.number().int().min(1).max(50).default(12),
  }).refine((v) => v.near || v.stopId, 'near or stopId is required'),
  run: async (input, ctx): Promise<Departure[]> => {
    const center = input.near as LngLat | undefined;
    const timetable = () => transitDepartures(ctx, { stopId: input.stopId, center, radiusM: input.radius }, input.limit, input.time);
    const live = !input.time && !input.stopId && center && regionAt(center).busArrivals === 'curlbus' && !!ctx.config.curlbusUrl;
    if (!live) return timetable();
    const [buses, other] = await Promise.allSettled([curlbusArrivals(ctx, center, input.radius, Date.now(), 8, input.stopCode ? [input.stopCode] : undefined), ctx.config.transitUrl ? timetable() : Promise.resolve([])]);
    if (buses.status === 'rejected' || !buses.value) {
      if (other.status === 'rejected') throw other.reason;
      return other.value;
    }
    // Live predictions replace the timetable's buses; trains and light rail stay from Transitous.
    const rest = other.status === 'fulfilled' ? other.value.filter((d) => d.mode !== 'bus' && d.mode !== 'coach') : [];
    return [...buses.value, ...rest].sort((a, b) => Date.parse(a.time) - Date.parse(b.time)).slice(0, input.limit);
  },
});

export const transitTripTool = defineTool({
  name: 'transit_trip',
  title: 'מסלול נסיעה של קו',
  description:
    "One public transport trip's whole run, by the tripId a transit_directions ride leg carries: its path from the first stop to the last ([lng, lat] points) and its stops with times.",
  input: z.object({ tripId: z.string().min(1).max(300) }),
  run: (input, ctx): Promise<BusTrip> => transitTrip(ctx, input.tripId),
});

export interface LiveVehicles {
  vehicles: LiveVehicle[];
  /** Who the positions come from, for the attribution line. */
  sources: ('openbus' | 'transitous')[];
}

export const transitVehiclesTool = defineTool({
  name: 'transit_vehicles',
  title: 'תחבורה ציבורית בזמן אמת',
  description:
    'Public transport vehicles moving inside a bounding box (at most 1° by 1°) right now: line, mode, colour, position, heading and how it is known. source "gps" = a position the bus reported (Israel, Open Bus Stride API, a few minutes old at most); "realtime" = computed from live stop times; "schedule" = computed from the timetable. Computed vehicles carry legs (path + times) so a map can animate them.',
  input: z.object({
    bbox: z.tuple([lng, lat, lng, lat]).describe('[west, south, east, north]').refine(([w, s, e, n]) => e > w && n > s && e - w <= 1 && n - s <= 1, 'bbox must be at most 1° by 1°'),
    zoom: z.number().min(0).max(22).default(14).describe('Map zoom: lower zooms return only rail and other major modes'),
  }),
  run: async (input, ctx): Promise<LiveVehicles> => {
    const bbox = input.bbox as BBox;
    const center: LngLat = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
    const gps = regionAt(center).busPositions === 'open-bus' && !!ctx.config.openBusUrl;
    const now = Date.now();
    const [buses, computed] = await Promise.allSettled([
      gps ? openBusVehicles(ctx, bbox, now) : Promise.resolve(null),
      ctx.config.transitUrl ? transitVehicles(ctx, bbox, input.zoom, now) : Promise.reject(new ProviderError('תחבורה ציבורית לא מוגדרת בשרת הזה.', undefined, 'transit')),
    ]);
    const measured = buses.status === 'fulfilled' ? buses.value : null;
    if (!measured && computed.status === 'rejected') throw computed.reason;
    const sources: LiveVehicles['sources'] = [];
    let vehicles: LiveVehicle[] = [];
    if (measured) {
      sources.push('openbus');
      vehicles = measured;
    }
    if (computed.status === 'fulfilled') {
      sources.push('transitous');
      // Where buses report their own positions, computed buses would only be duplicates.
      vehicles = vehicles.concat(measured ? computed.value.filter((v) => v.mode !== 'bus' && v.mode !== 'coach') : computed.value);
    }
    return { vehicles, sources };
  },
});

/** The traffic provider for a place with the keys this client or server has (see trafficProvider). */
function trafficAt(ctx: ToolContext, at: LngLat) {
  const choice = trafficProvider(regionAt(at), ctx.config);
  if (!choice) throw new ProviderError(NO_KEY_MESSAGE, 503, 'traffic');
  return choice.id;
}

export const trafficIncidents = defineTool({
  name: 'traffic_incidents',
  title: 'אירועי תנועה',
  description:
    'Live traffic incidents (accidents, road works, closures, jams) inside a bounding box (at most 10,000 km² with TomTom, 1° by 1° with HERE), worst first: type, description, delay (s, TomTom only), length (m), from/to road names, roads and a [lng, lat] point. Data from HERE where TomTom has no live traffic (Israel) and TomTom elsewhere, whichever has a configured key.',
  input: z.object({
    bbox: z.tuple([lng, lat, lng, lat]).describe('[west, south, east, north]'),
    limit: z.number().int().min(1).max(100).default(50),
  }),
  run: (input, ctx) => {
    const [w, s, e, n] = input.bbox as BBox;
    return trafficAt(ctx, [(w + e) / 2, (s + n) / 2]) === 'here' ? hereIncidents(ctx, input.bbox as BBox, input.limit) : tomtomIncidents(ctx, input.bbox as BBox, input.limit);
  },
});

export const trafficTravelTime = defineTool({
  name: 'traffic_travel_time',
  title: 'זמן נסיעה עם תנועה',
  description:
    'Travel time by car with live traffic (HERE or TomTom, by region and configured keys) for a route: the time, the time without traffic and the delay, in seconds. Pass the route geometry from get_directions to time that exact route, and departAt to time it with the traffic expected at a later departure. Needs a configured key.',
  input: z.object({
    waypoints: z.array(point).min(2).max(10).describe('[[lng, lat], ...] origin first, destination last'),
    geometry: z.array(point).max(5000).optional().describe('The route line to time, [[lng, lat], ...]'),
    departAt: z.string().datetime({ offset: true }).optional().describe('Leave at this time (ISO 8601) instead of now: predicted traffic'),
  }),
  run: (input, ctx) =>
    (trafficAt(ctx, input.waypoints[0] as LngLat) === 'here' ? hereTrafficTime : tomtomTrafficTime)(
      ctx,
      input.waypoints as LngLat[],
      input.geometry as LngLat[] | undefined,
      input.departAt ? new Date(input.departAt) : undefined,
    ),
});

export const roadAlerts = defineTool({
  name: 'road_alerts',
  title: 'התראות בדרך',
  description:
    'What a driver should be warned about along a route, in the order they reach it: enforcement cameras (speed, red light, average-speed sections with their end, the enforced limit and the direction they apply to; from OpenStreetMap where we build our own geodata), drivers\' reports (police, mobile cameras, accidents, hazards, stopped vehicles, closures; our own crowd reports) and official incidents (HERE or TomTom, when a key is configured). Each alert has its distance along the route (alongM, m) and from it (offM, m). `sources` says which sources answered.',
  input: z.object({
    geometry: z.array(point).min(2).max(20000).describe('The route line, [[lng, lat], ...] (from get_directions with includeGeometry)'),
  }),
  run: (input, ctx) => roadAlertsAlong(ctx, input.geometry as LngLat[]),
});

export const flightPosition = defineTool({
  name: 'flight_position',
  title: 'איפה הטיסה',
  description:
    'Live position of an aircraft by flight number or callsign ("LY001", "ELY001", "BAW123"), from public ADS-B data (adsb.lol, ODbL). Returns position, altitude (m), ground speed (km/h), track and how old the position is; empty when the aircraft is not being received.',
  input: z.object({ callsign: z.string().trim().min(2).max(10).regex(/^[A-Za-z0-9 -]+$/, 'letters and digits only') }),
  run: (input, ctx) => findFlight(ctx, input.callsign),
});

export const liveFlights = defineTool({
  name: 'live_flights',
  title: 'טיסות בזמן אמת',
  description:
    'Every aircraft currently received in a map area, from public ADS-B feeds: adsb.lol (ODbL) close up, OpenSky Network for large areas up to the whole world. Returns callsign, ICAO hex, position, altitude (m), ground speed (km/h), track, vertical rate (m/s) and, when known, type, registration and model. Pass the whole world ([-180,-90,180,90]) for a global snapshot.',
  input: z.object({
    bbox: z
      .tuple([z.number().min(-540).max(540), z.number().min(-90).max(90), z.number().min(-540).max(540), z.number().min(-90).max(90)])
      .refine(([w, s, e, n]) => e > w && n > s, 'west < east and south < north')
      .describe('[west, south, east, north] in degrees'),
  }),
  run: (input, ctx) => liveAircraft(ctx, input.bbox as Bbox),
});

export const flightRouteTool = defineTool({
  name: 'flight_route',
  title: 'מאיפה ולאן הטיסה',
  description:
    'Origin and destination airports of a flight by its callsign ("ELY001"), from adsb.lol\'s crowd-maintained route database. Pass the aircraft\'s current position (from live_flights or flight_position) so multi-leg routes resolve to the current leg and implausible matches are flagged. Null when the route is unknown.',
  input: z.object({
    callsign: z.string().trim().min(2).max(10).regex(/^[A-Za-z0-9]+$/, 'letters and digits only'),
    at: point.describe('The aircraft\'s position [lng, lat]'),
  }),
  run: (input, ctx) => flightRoute(ctx, input.callsign, input.at as LngLat),
});

const mmsi = z.number().int().min(100_000_000).max(999_999_999).describe('The ship\'s 9-digit MMSI');

export const liveShipsTool = defineTool({
  name: 'live_ships',
  title: 'ספינות בזמן אמת',
  description:
    'Every ship broadcasting AIS in a map area: name, MMSI, IMO, call sign, position, speed (knots), course, heading, navigational status, AIS ship type code, length and beam (m), draught (m), destination and ETA as typed in by the crew. Sources: aisstream.io worldwide (coastal receivers, through our relay) and Fintraffic Digitraffic for the Baltic (CC BY 4.0). Coverage is best near coasts.',
  input: z.object({
    bbox: z
      .tuple([z.number().min(-540).max(540), z.number().min(-90).max(90), z.number().min(-540).max(540), z.number().min(-90).max(90)])
      .refine(([w, s, e, n]) => e > w && n > s, 'west < east and south < north')
      .describe('[west, south, east, north] in degrees'),
  }),
  run: (input, ctx) => liveShips(ctx, input.bbox as [number, number, number, number]),
});

export const shipTrackTool = defineTool({
  name: 'ship_track',
  title: 'המסלול של ספינה',
  description: 'Where a ship has sailed in the last hours (up to 12 h, one point every 3 minutes while moving), oldest first. Empty when we have not heard it move.',
  input: z.object({ mmsi }),
  run: (input, ctx) => shipTrack(ctx, input.mmsi),
});

export const vesselInfoTool = defineTool({
  name: 'vessel_info',
  title: 'פרטי ספינה',
  description: 'What Wikidata and Wikimedia Commons know about a ship by its IMO number: what it is, year built, builder, gross tonnage, owner, operator, port of registry, a Wikipedia article and a free photo. Mostly well-known ships; fields are null when unknown.',
  input: z.object({ imo: z.number().int().min(1_000_000).max(9_999_999).describe('The 7-digit IMO number') }),
  run: (input, ctx) => vesselInfo(ctx, input.imo),
});

export const flightTrackTool = defineTool({
  name: 'flight_track',
  title: 'המסלול שהמטוס טס',
  description:
    'The whole path an aircraft has flown on its current flight, from takeoff until now (or until it landed), by ICAO hex ("4x801d", from live_flights). From adsb.lol\'s public ADS-B trace files (ODbL). Returns time-ordered points with position, time and altitude (m), and whether it has landed; empty when nothing was received today.',
  input: z.object({ hex: z.string().trim().toLowerCase().regex(/^~?[0-9a-f]{6}$/, 'six hex digits') }),
  run: (input, ctx) => flightTrack(ctx, input.hex),
});

export const TOOLS = [searchPlaces, reverseGeocode, placeDetails, identifyPlace, searchNearby, getDirections, routeGuidance, searchAlongRoute, placesInside, placePhotos, airQuality, weatherForecastTool, weatherGridTool, marineForecastTool, transitDirections, transitDeparturesTool, transitTripTool, transitVehiclesTool, placeSummary, streetImagery, trafficIncidents, trafficTravelTime, roadAlerts, flightPosition, liveFlights, flightRouteTool, flightTrackTool, liveShipsTool, shipTrackTool, vesselInfoTool];

/**
 * Start loading the region's full names list (typo dictionary) in the background, e.g. in
 * idle time after a first search, so later corrections need not wait for it.
 */
export function prefetchSearchNames(ctx: ToolContext, near?: LngLat): void {
  void localgeoNamesUrl(ctx, { near })
    .then((url) => (url ? namesFileIndex(url, ctx.fetch) : null))
    .catch(() => {});
}
