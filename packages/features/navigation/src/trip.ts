import { distance, type LngLat } from '@nm/core';

/**
 * The drive's own numbers, like Waze's end-of-drive card: how far, how long, how fast. Pure, so it
 * can be unit-tested; the navigation feeds it every GPS fix.
 */
export interface TripStats {
  startedAt: number;
  /** Meters driven, summed from fix to fix. */
  meters: number;
  /** Fastest speed seen, m/s. */
  maxSpeed: number;
  /** Milliseconds spent moving (faster than walking pace). */
  movingMs: number;
  /** Times the speed went over the limit (each time counted once). */
  overLimit: number;
  /** Alerts the driver was warned about (cameras, police, hazards...). */
  alerts: number;
  /** Seconds saved by switching to a faster route on the way. */
  savedS: number;
  last: { at: LngLat; t: number } | null;
}

export function newTrip(now: number): TripStats {
  return { startedAt: now, meters: 0, maxSpeed: 0, movingMs: 0, overLimit: 0, alerts: 0, savedS: 0, last: null };
}

/** Jumps faster than this between two fixes are GPS noise, not driving (m/s, ~250 km/h). */
const MAX_PLAUSIBLE = 70;

/** One GPS fix. Poor fixes (accuracy over 50 m) are skipped. */
export function addFix(t: TripStats, at: LngLat, time: number, speed: number | null | undefined, accuracy: number): TripStats {
  if (accuracy > 50) return t;
  const next = { ...t, last: { at, t: time } };
  if (speed !== null && speed !== undefined && speed < MAX_PLAUSIBLE) next.maxSpeed = Math.max(t.maxSpeed, speed);
  if (!t.last) return next;
  const dt = time - t.last.t;
  if (dt <= 0) return t;
  const d = distance(t.last.at, at);
  if (d / (dt / 1000) > MAX_PLAUSIBLE) return { ...t, last: next.last };
  next.meters = t.meters + d;
  if (d / (dt / 1000) > 1.5 || (speed ?? 0) > 1.5) next.movingMs = t.movingMs + dt;
  return next;
}

export interface TripSummary {
  km: number;
  minutes: number;
  /** Average speed while moving, km/h (null when there was too little driving to say). */
  avgKmh: number | null;
  maxKmh: number;
  overLimit: number;
  alerts: number;
  savedMin: number;
}

export function summarize(t: TripStats, now: number): TripSummary {
  const minutes = Math.max(0, Math.round((now - t.startedAt) / 60000));
  const avg = t.movingMs > 30_000 && t.meters > 200 ? Math.round((t.meters / (t.movingMs / 1000)) * 3.6) : null;
  return {
    km: Math.round(t.meters / 100) / 10,
    minutes,
    avgKmh: avg,
    maxKmh: Math.round(t.maxSpeed * 3.6),
    overLimit: t.overLimit,
    alerts: t.alerts,
    savedMin: Math.round(t.savedS / 60),
  };
}

/**
 * Over the limit right now? `tolerance` km/h above the sign before it counts (5, like the red
 * speedometer). `wasOver` adds a 3 km/h hysteresis so hovering at the edge doesn't chime again and again.
 */
export function isOver(speedMs: number | null | undefined, limitKmh: number | null, wasOver: boolean, tolerance = 5): boolean {
  if (limitKmh === null || speedMs === null || speedMs === undefined) return false;
  const kmh = speedMs * 3.6;
  return kmh > limitKmh + tolerance - (wasOver ? 3 : 0);
}
