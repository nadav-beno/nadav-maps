import { bearing, distance, snapToLine, type LngLat, type Route, type RouteStep } from '@nm/core';

/** Pure navigation math, separate from UI so it can be unit-tested. */
export interface Progress {
  /** Index of the route segment we're on. */
  segment: number;
  snapped: LngLat;
  offRouteM: number;
  /** Meters travelled along the route. */
  doneM: number;
  remainingM: number;
  remainingS: number;
  /** Next maneuver (the one to announce), and meters until it. */
  next: RouteStep | null;
  nextIndex: number;
  toNextM: number;
  /** The maneuver after next, for "then turn left". */
  after: RouteStep | null;
  /** Direction of travel along the route here, degrees. */
  course: number;
  arrived: boolean;
}

export function cumulative(geometry: LngLat[]): number[] {
  const cum = [0];
  for (let i = 1; i < geometry.length; i++) cum.push(cum[i - 1] + distance(geometry[i - 1], geometry[i]));
  return cum;
}

export function progressOn(route: Route, cum: number[], pos: LngLat, lastSegment = 0): Progress {
  const g = route.geometry;
  const total = cum[cum.length - 1] || 1;
  // Search near where we were first (cheap, avoids jumping to a parallel road), then everywhere.
  const windowStart = Math.max(0, lastSegment - 5);
  let snap = snapToLine(pos, g.slice(0, Math.min(g.length, lastSegment + 200)), windowStart);
  if (snap.distanceM > 60) {
    const all = snapToLine(pos, g, 0);
    if (all.distanceM < snap.distanceM) snap = all;
  }
  const seg = snap.index;
  const doneM = cum[seg] + distance(g[seg], snap.point);
  const remainingM = Math.max(0, total - doneM);
  let nextIndex = route.steps.findIndex((s) => s.shapeIndex > seg || (s.shapeIndex === seg && cum[s.shapeIndex] > doneM));
  if (nextIndex === -1) nextIndex = route.steps.length - 1;
  const next = route.steps[nextIndex] ?? null;
  const toNextM = next ? Math.max(0, cum[Math.min(next.shapeIndex, cum.length - 1)] - doneM) : remainingM;
  const after = route.steps[nextIndex + 1] ?? null;
  const course = seg < g.length - 1 ? bearing(g[seg], g[seg + 1]) : 0;
  return {
    segment: seg,
    snapped: snap.point,
    offRouteM: snap.distanceM,
    doneM,
    remainingM,
    remainingS: route.durationS * (remainingM / total),
    next,
    nextIndex,
    toNextM,
    after,
    course,
    arrived: remainingM < 25,
  };
}

/** Announcement distances (meters before the maneuver) by mode. */
export const PROMPTS: Record<Route['mode'], number[]> = {
  car: [1500, 400, 80],
  motorcycle: [1500, 400, 80],
  bike: [300, 60],
  walk: [120, 25],
};

/** In town (under 60 km/h) a car hears the turn later, like Google: 500 m, 150 m, at the turn. */
export const CITY_PROMPTS = [500, 150, 40];
const CITY_MS = 60 / 3.6;

/** The prompt distances for this mode at this speed (m/s, when known). */
export function promptsFor(mode: Route['mode'], speed?: number | null): number[] {
  const road = mode === 'car' || mode === 'motorcycle';
  return road && speed !== null && speed !== undefined && speed < CITY_MS ? CITY_PROMPTS : PROMPTS[mode];
}

/** Which prompt (index into the prompt list) should fire now, if any, given what was already said for this step. */
export function promptDue(mode: Route['mode'], toNextM: number, said: Set<number>, speed?: number | null): number | null {
  const list = promptsFor(mode, speed);
  for (let i = list.length - 1; i >= 0; i--) {
    if (toNextM <= list[i] && !said.has(i)) {
      // Skip the far prompts once we're already close.
      for (let j = 0; j < i; j++) said.add(j);
      return i;
    }
  }
  return null;
}

/**
 * How much of line `b` runs along line `a`: the share of points sampled every ~`stepM` meters on b
 * that lie within `withinM` of a. 1 = the same road, near 0 = another way altogether.
 */
export function overlapShare(a: LngLat[], b: LngLat[], withinM = 40, stepM = 100): number {
  if (a.length < 2 || b.length < 2) return 0;
  // Points every stepM meters along b (interpolated, so long straight segments count by length).
  const pts: LngLat[] = [];
  let carry = 0;
  for (let i = 1; i < b.length; i++) {
    const len = distance(b[i - 1], b[i]);
    let at = carry;
    while (at < len) {
      const t = at / len;
      pts.push([b[i - 1][0] + (b[i][0] - b[i - 1][0]) * t, b[i - 1][1] + (b[i][1] - b[i - 1][1]) * t]);
      at += stepM;
    }
    carry = at - len;
  }
  pts.push(b[b.length - 1]);
  let near = 0;
  for (const p of pts) if (snapToLine(p, a, 0).distanceM <= withinM) near++;
  return near / pts.length;
}

/**
 * A faster way, Waze-style: among other routes timed with live traffic, the quickest one that saves
 * at least `minSaveS` seconds and a tenth of the current time, and that really is another way
 * (under 85% on the current road). Null = stay on the current route.
 */
export function fasterRoute<T extends { geometry: LngLat[] }>(current: { geometry: LngLat[]; trafficS: number }, options: { route: T; trafficS: number }[], minSaveS = 180): { route: T; trafficS: number; savesS: number } | null {
  let best: { route: T; trafficS: number; savesS: number } | null = null;
  for (const o of options) {
    const saves = current.trafficS - o.trafficS;
    if (saves < Math.max(minSaveS, current.trafficS * 0.1)) continue;
    if (overlapShare(current.geometry, o.route.geometry) > 0.85) continue;
    if (!best || o.trafficS < best.trafficS) best = { ...o, savesS: Math.round(saves) };
  }
  return best;
}
