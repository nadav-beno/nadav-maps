import { bearing as bearingOf, distance } from './geo.ts';
import type { LngLat, TransitMode } from './types.ts';

/**
 * Live public transport vehicles on the map. Two kinds of positions:
 * - `gps`: a position the vehicle itself reported (Israel's buses, through the Open Bus Stride API
 *   of Hasadna, which archives the Ministry of Transport's SIRI feed).
 * - `realtime` / `schedule`: a position computed along the trip's path from its stop times, with
 *   live delays where the operator publishes them (MOTIS `map/trips`, i.e. Transitous worldwide).
 *   These carry `legs`, so the map can move the vehicle smoothly between refreshes.
 */
export type VehicleSource = 'gps' | 'realtime' | 'schedule';

export interface VehicleLeg {
  geometry: LngLat[];
  /** ISO times the vehicle leaves `from` and reaches `to` (live where known). */
  start: string;
  end: string;
  from?: string;
  to?: string;
}

export interface LiveVehicle {
  id: string;
  mode: TransitMode;
  line: string;
  headsign?: string;
  agency?: string;
  color?: string;
  textColor?: string;
  source: VehicleSource;
  /** Where the vehicle was at `at` (GPS fix or computed). */
  lng: number;
  lat: number;
  /** Degrees from north, when known. */
  bearing?: number;
  /** km/h, GPS only. */
  speedKph?: number;
  /** When the position was measured (GPS) or computed. */
  at: string;
  /** Seconds late (negative = early), when live times are known. */
  delayS?: number;
  /** The trip's path near now, oldest first (computed positions only). */
  legs?: VehicleLeg[];
  /** When this vehicle reaches the stop the user is looking at (live prediction), if known. */
  arrival?: { stop: string; time: string };
}

/** A point `f` (0..1) of the way along a line, with the heading there. */
export function alongLine(line: LngLat[], f: number): { at: LngLat; bearing?: number } {
  if (line.length === 0) return { at: [0, 0] };
  if (line.length === 1) return { at: line[0] };
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    const d = distance(line[i - 1], line[i]);
    seg.push(d);
    total += d;
  }
  if (total === 0) return { at: line[0] };
  let left = Math.min(1, Math.max(0, f)) * total;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) {
      const t = seg[i] ? Math.min(1, left / seg[i]) : 0;
      const a = line[i];
      const b = line[i + 1];
      return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], bearing: bearingOf(a, b) };
    }
    left -= seg[i];
  }
  return { at: line[line.length - 1] };
}

/**
 * Where a vehicle with legs is at time `t` (ms): moving along the leg it is on, waiting at the stop
 * between two legs, or at the first/last stop outside the window. Null when it has no legs.
 */
export function vehiclePositionAt(v: Pick<LiveVehicle, 'legs'>, t: number): { at: LngLat; bearing?: number; nextStop?: string } | null {
  const legs = v.legs;
  if (!legs?.length) return null;
  for (const l of legs) {
    const s = Date.parse(l.start);
    const e = Date.parse(l.end);
    if (t < s) {
      // Before this leg starts: waiting at its first stop.
      return { ...alongLine(l.geometry, 0), nextStop: l.from ?? l.to };
    }
    if (t <= e) return { ...alongLine(l.geometry, e > s ? (t - s) / (e - s) : 1), nextStop: l.to };
  }
  const last = legs[legs.length - 1];
  return { ...alongLine(last.geometry, 1), nextStop: last.to };
}

/** The last time any leg of the vehicle ends (ms), or Infinity for GPS vehicles. */
export function vehicleEndsAt(v: Pick<LiveVehicle, 'legs'>): number {
  return v.legs?.length ? Math.max(...v.legs.map((l) => Date.parse(l.end))) : Infinity;
}

/**
 * Israel's GTFS route_long_name reads "origin stop-city<->destination stop/street-city-direction"
 * ("מסוף בית העלמין/איסוף-בת ים<->ת. רכבת תל אביב - סבידור/הורדה-תל אביב יפו-20"). The
 * destination stop and city read well as a headsign ("ת. רכבת תל אביב - סבידור, תל אביב יפו").
 */
export function israelHeadsign(longName?: string): string | undefined {
  if (!longName) return undefined;
  // The direction/alternative suffix: "-1#", "-2א", "-10", "-3ב#".
  const to = (longName.split('<->')[1] ?? longName).trim().replace(/-\d+[\u05d0-\u05ea]?#?\s*$/, '').replace(/#\s*$/, '');
  const cut = to.lastIndexOf('-');
  const city = cut > 0 ? to.slice(cut + 1).trim() : '';
  const stop = (cut > 0 ? to.slice(0, cut) : to).split('/')[0].trim();
  const clean = [stop, city && !stop.includes(city) ? city : ''].filter(Boolean).join(', ');
  return clean || undefined;
}

/**
 * Measured bus positions and computed ones together. Where buses report their own GPS position,
 * computed buses would only be duplicates, so they are left out, unless the GPS feed failed or is
 * slow (`gps` null): then the computed buses stand in, drawn as estimates.
 */
export function mergeLiveVehicles(gps: LiveVehicle[] | null, computed: LiveVehicle[] | null): LiveVehicle[] {
  if (!gps) return computed ?? [];
  if (!computed) return gps;
  return gps.concat(computed.filter((v) => v.mode !== 'bus' && v.mode !== 'coach'));
}

/** Whether box `inner` lies inside box `outer` ([west, south, east, north]). */
export function bboxInside(inner: readonly [number, number, number, number], outer: readonly [number, number, number, number]): boolean {
  return inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3];
}

/** How long a reported bus glides from where it was drawn to its new fix (ms). */
export const GLIDE_MS = 1500;

/**
 * Where to draw a bus `t` ms after its new fix arrived: on its way from where it was drawn
 * (`from`) to the fix (`to`), eased, so it moves instead of jumping. Far jumps are not animated.
 */
export function glide(from: LngLat | undefined, to: LngLat, t: number, ms = GLIDE_MS): LngLat {
  if (!from || t >= ms || t < 0) return to;
  // About 2 km: a different bus under the same id, or a fix after a long gap.
  if (Math.abs(from[0] - to[0]) > 0.02 || Math.abs(from[1] - to[1]) > 0.02) return to;
  const f = t / ms;
  const e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
  return [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e];
}
