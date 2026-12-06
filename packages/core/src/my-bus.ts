/**
 * "Your bus": the one vehicle of a planned ride that the traveller is going to catch, found in a
 * stop's live arrivals (Israel: the Ministry of Transport's SIRI predictions, with the bus's GPS
 * position). Pure, so the directions list and transit navigation share it and it is unit tested.
 */
import { distance, lineLength, snapToLine } from './geo.ts';
import type { Departure, LngLat, TransitItinerary, TransitLeg } from './types.ts';

/** Arrivals further than this from the planned boarding stop are another stop's. */
export const MY_BUS_STOP_M = 150;
/** How far a live time may be from the planned one and still be the same trip. */
const EARLY_MS = 6 * 60_000;
const LATE_MS = 25 * 60_000;

/** "18", " 18 ", "18א" → comparable line names. */
export function normLine(s?: string): string {
  return (s ?? '').replace(/\s+/g, '').replace(/[״"']/g, '').toLowerCase();
}

/**
 * The live arrival of the leg's own trip: the same line, at (or right next to) its boarding
 * stop, closest in time to when the plan expects it. Null when none fits.
 */
export function matchDeparture(leg: TransitLeg, deps: Departure[]): Departure | null {
  if (leg.kind !== 'ride' || !leg.line) return null;
  const want = normLine(leg.line);
  const planned = Date.parse(leg.scheduledStart || leg.start);
  const stop: LngLat = [leg.from.lng, leg.from.lat];
  let best: Departure | null = null;
  let bestD = Infinity;
  for (const d of deps) {
    if (d.cancelled || normLine(d.line) !== want) continue;
    // Stops without coordinates (0,0) can't be checked: trust the query that found them.
    if ((d.stop.lng || d.stop.lat) && distance(stop, [d.stop.lng, d.stop.lat]) > MY_BUS_STOP_M) continue;
    const t = Date.parse(d.time);
    if (!Number.isFinite(t) || t < planned - EARLY_MS || t > planned + LATE_MS) continue;
    const dt = Math.abs(t - planned);
    if (dt < bestD) {
      best = d;
      bestD = dt;
    }
  }
  return best;
}

/**
 * The itinerary with one ride re-timed by its live arrival: that leg leaves (and arrives) as
 * late or early as the bus is. Later legs keep their times; the plan's own transfer slack absorbs
 * small changes, and the next refresh re-times the next ride the same way.
 */
export function applyLiveDeparture(it: TransitItinerary, legIndex: number, dep: Departure): TransitItinerary {
  const leg = it.legs[legIndex];
  if (!leg || leg.kind !== 'ride') return it;
  const shift = Date.parse(dep.time) - Date.parse(leg.start);
  if (!Number.isFinite(shift)) return it;
  const iso = (s: string) => new Date(Date.parse(s) + shift).toISOString();
  const legs = it.legs.slice();
  legs[legIndex] = { ...leg, start: dep.time, end: iso(leg.end), realtime: true };
  // A ride straight from the start (no walk first) moves the journey's own start.
  const start = legIndex === 0 ? dep.time : it.start;
  const end = legIndex === it.legs.length - 1 ? legs[legIndex].end : it.end;
  return { ...it, legs, start, end, durationS: Math.round((Date.parse(end) - Date.parse(start)) / 1000) };
}

/** The first ride still ahead at or after leg `from` (the one whose bus matters now). */
export function nextRideIndex(it: TransitItinerary, from = 0): number {
  for (let i = from; i < it.legs.length; i++) if (it.legs[i].kind === 'ride') return i;
  return -1;
}

/** Metres from the bus to the stop where it picks the traveller up, when its position is known. */
export function busToStopM(dep: Departure, leg: TransitLeg): number | null {
  if (!dep.vehicle) return null;
  return distance([dep.vehicle.lng, dep.vehicle.lat], [leg.from.lng, leg.from.lat]);
}

/** Bearing in degrees (0 = north) from a to b, for drawing the bus heading to the stop. */
export function bearingTo(a: LngLat, b: LngLat): number {
  const r = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r);
  const x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

/** A whole trip of one vehicle: its path from the first stop to the last, and its stops. */
export interface BusTrip {
  geometry: LngLat[];
  stops: { name: string; lng: number; lat: number; time?: string }[];
}

/** Farther than this from the trip's path, the bus is not on that path (detour, wrong trip). */
const OFF_PATH_M = 250;

/** Metres along `line` to the point of it nearest to `p` (searching segments from..to). */
function alongM(line: LngLat[], p: LngLat, from = 0, to = line.length - 1): { m: number; index: number; point: LngLat; off: number } {
  const s = snapToLine(p, line.slice(0, Math.max(2, to + 1)), from);
  return { m: lineLength(line, 0, s.index) + distance(line[s.index], s.point), index: s.index, point: s.point, off: s.distanceM };
}

/**
 * The bus's trip split where the bus is now: `past`, the road it came along from its first stop,
 * and `ahead`, the road it still takes to the traveller's stop. `stopsAway` counts the stops it
 * makes before that one. Null when the path is unknown or the bus is not on it.
 */
export function busPathToStop(trip: BusTrip | null | undefined, bus: LngLat, stop: LngLat): { past: LngLat[]; ahead: LngLat[]; stopsAway: number | null; origin?: string } | null {
  const g = trip?.geometry;
  if (!g || g.length < 2) return null;
  const st = alongM(g, stop);
  if (st.off > OFF_PATH_M) return null;
  const b = alongM(g, bus);
  if (b.off > OFF_PATH_M) return null;
  const past = [...g.slice(0, b.index + 1), b.point];
  const ahead = b.m >= st.m ? [] : [b.point, ...g.slice(b.index + 1, st.index + 1), st.point];
  let stopsAway: number | null = null;
  if (trip!.stops.length) {
    stopsAway = 0;
    for (const s of trip!.stops) {
      const a = alongM(g, [s.lng, s.lat]);
      // Stops on the way: past the bus and before yours (a few metres either side are the same stop).
      if (a.off < OFF_PATH_M && a.m > b.m + 25 && a.m < st.m - 25) stopsAway++;
    }
  }
  return { past, ahead, stopsAway, origin: trip!.stops[0]?.name };
}

/**
 * Where the bus has been, from the positions seen so far (when the trip's path is unknown):
 * the newest last, repeats and jumps back dropped, at most `max` points.
 */
export function addToTrail(trail: LngLat[], p: LngLat, max = 40): LngLat[] {
  const last = trail[trail.length - 1];
  if (last && distance(last, p) < 8) return trail;
  return [...trail, p].slice(-max);
}

/**
 * How long to wait before asking for the boarding stop's arrivals again. Every ask is one call
 * through our relay (a metered Edge Function), so the bus is followed closely only when it
 * matters: every 20 s in the last 10 minutes before it comes, less often while it is far off.
 */
export function myBusRefreshMs(dep: Departure | null, leg: TransitLeg, now = Date.now()): number {
  const at = Date.parse(dep?.time || leg.start);
  if (!Number.isFinite(at)) return 30_000;
  const min = (at - now) / 60_000;
  if (min <= 10) return 20_000;
  if (min <= 25) return 45_000;
  return 90_000;
}

/** The point `m` metres along `line`, and the rest of the line from there. */
function splitAtM(line: LngLat[], m: number): { at: LngLat; rest: LngLat[] } {
  let left = Math.max(0, m);
  for (let i = 0; i < line.length - 1; i++) {
    const d = distance(line[i], line[i + 1]);
    if (left <= d) {
      const f = d ? left / d : 0;
      const at: LngLat = [line[i][0] + (line[i + 1][0] - line[i][0]) * f, line[i][1] + (line[i + 1][1] - line[i][1]) * f];
      return { at, rest: [at, ...line.slice(i + 1)] };
    }
    left -= d;
  }
  const end = line[line.length - 1];
  return { at: end, rest: [end] };
}

/** Faster than this between fixes is never assumed in town (km/h). */
const DRIFT_MAX_KPH = 45;

/**
 * Where your bus probably is now, between two fixes of the feed: moved on along the road it takes
 * to your stop (`ahead`, from its last fix to the stop), at the pace that brings it there at its
 * predicted arrival, never faster than a town bus and never past the stop. So the pin keeps going
 * on its route instead of standing still for the 20-90 s between updates. `rest` is the road
 * still ahead of that point.
 */
export function busAheadAt(ahead: LngLat[], fixAt: number, eta: number, now: number): { at: LngLat; rest: LngLat[] } {
  if (ahead.length < 2 || !Number.isFinite(fixAt) || now <= fixAt) return { at: ahead[0], rest: ahead };
  const total = lineLength(ahead);
  const leftS = (eta - fixAt) / 1000;
  const maxMps = DRIFT_MAX_KPH / 3.6;
  const mps = Number.isFinite(leftS) && leftS > 0 ? Math.min(total / leftS, maxMps) : maxMps;
  // A feed that went quiet: stop guessing after a few minutes rather than drive on blind.
  const s = Math.min(now - fixAt, 4 * 60_000) / 1000;
  return splitAtM(ahead, Math.min(total, mps * s));
}

/**
 * Where a bus on this timetable trip is at time `t` by its stop times (shifted by `delayMs` when
 * the live feed knows how late it runs), on its own road: between the two stops it runs between
 * then, or waiting at its first stop before it leaves. Null when the trip has no path or times,
 * or it has already ended. For when the feed has no position for your bus: it still shows on its
 * route, as an estimate.
 */
export function tripPositionAt(trip: BusTrip | null | undefined, t: number, delayMs = 0): LngLat | null {
  const g = trip?.geometry;
  if (!g || g.length < 2) return null;
  const timed = trip!.stops
    .map((s) => ({ at: s.time ? Date.parse(s.time) + delayMs : NaN, p: [s.lng, s.lat] as LngLat }))
    .filter((s) => Number.isFinite(s.at));
  if (timed.length < 2 || t > timed[timed.length - 1].at) return null;
  if (t <= timed[0].at) return alongM(g, timed[0].p).point;
  for (let i = 0; i < timed.length - 1; i++) {
    const a = timed[i];
    const b = timed[i + 1];
    if (t > b.at) continue;
    const ma = alongM(g, a.p).m;
    const mb = alongM(g, b.p).m;
    const f = b.at > a.at ? (t - a.at) / (b.at - a.at) : 1;
    return splitAtM(g, ma + (Math.max(ma, mb) - ma) * f).at;
  }
  return null;
}
