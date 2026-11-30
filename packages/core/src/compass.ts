/**
 * Which way the phone points, from the browser's orientation events (pure helpers).
 * iPhone gives `webkitCompassHeading` (degrees from true north, clockwise) and an accuracy;
 * Android gives an absolute `alpha` (counter-clockwise from north). Both are measured from the
 * top of the phone held upright, so a phone turned sideways adds the screen's rotation.
 */
export interface OrientationReading {
  webkitCompassHeading?: number | null;
  webkitCompassAccuracy?: number | null;
  alpha: number | null;
  absolute: boolean;
}

const norm = (d: number) => ((d % 360) + 360) % 360;

/** Compass heading in degrees (0 = north, 90 = east), or null when the reading has none. */
export function headingFrom(e: OrientationReading, screenAngle = 0): number | null {
  let h: number | null = null;
  if (typeof e.webkitCompassHeading === 'number' && Number.isFinite(e.webkitCompassHeading) && e.webkitCompassHeading >= 0) h = e.webkitCompassHeading;
  else if (e.absolute && typeof e.alpha === 'number' && Number.isFinite(e.alpha)) h = 360 - e.alpha;
  if (h === null) return null;
  return norm(h + (Number.isFinite(screenAngle) ? screenAngle : 0));
}

/** Signed shortest turn from a to b, in degrees (-180..180). */
export function turnBetween(a: number, b: number): number {
  return norm(b - a + 180) - 180;
}

/**
 * Low-pass filter for the heading, the short way round (359 -> 1 is 2 degrees, not 358).
 * Small jitter is damped hard; a real turn (more than 30 degrees) follows quickly.
 */
export function smoothHeading(prev: number | null, next: number, factor = 0.3): number {
  if (prev === null) return norm(next);
  const d = turnBetween(prev, next);
  const k = Math.abs(d) > 30 ? 0.7 : factor;
  return norm(prev + d * k);
}

/** Beam width like Google's: narrow when the compass is sure, wide when it needs calibrating. */
export type BeamSpread = 'narrow' | 'mid' | 'wide';
export function beamSpread(accuracyDeg: number | null | undefined): BeamSpread {
  if (accuracyDeg === null || accuracyDeg === undefined || !Number.isFinite(accuracyDeg) || accuracyDeg < 0) return 'mid';
  if (accuracyDeg <= 15) return 'narrow';
  if (accuracyDeg <= 30) return 'mid';
  return 'wide';
}
/** The cone's full opening angle for each spread, in degrees. */
export const BEAM_ANGLE: Record<BeamSpread, number> = { narrow: 50, mid: 72, wide: 110 };
