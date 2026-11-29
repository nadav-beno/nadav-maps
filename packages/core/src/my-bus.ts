/**
 * "Your bus": the one vehicle of a planned ride that the traveller is going to catch, found in a
 * stop's live arrivals (Israel: the Ministry of Transport's SIRI predictions, with the bus's GPS
 * position). Pure, so the directions list and transit navigation share it and it is unit tested.
 */
import { distance } from './geo.ts';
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
