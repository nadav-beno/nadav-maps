/**
 * Live layers (flights, ships) poll our relay, a metered Edge Function. Someone who left the map
 * open on a table does not need a fresh answer every few seconds: after a couple of minutes
 * without touching the map the layer slows down, and the moment the map moves it is fast again.
 * The aircraft and ships keep gliding between answers, so the map still looks alive.
 */
export const IDLE_AFTER_MS = 2 * 60_000;
export const ASLEEP_AFTER_MS = 10 * 60_000;

/** The wait before the next poll, given the normal wait and how long the map has been untouched. */
export function idlePollMs(baseMs: number, idleMs: number, following = false): number {
  if (following || idleMs < IDLE_AFTER_MS) return baseMs;
  if (idleMs < ASLEEP_AFTER_MS) return Math.max(baseMs, Math.min(baseMs * 3, 60_000));
  return Math.max(baseMs, 120_000);
}

/**
 * The mode tabs under a route show every mode's time, each one more call to a free shared router
 * (FOSSGIS Valhalla asks for at most one request a second from the whole app). Walking and
 * cycling times past these straight-line distances help nobody, so they are not asked for.
 */
export const TAB_MAX_KM: Partial<Record<string, number>> = { walk: 25, bike: 60 };

export function tabTimeWorthAsking(mode: string, straightKm: number): boolean {
  const max = TAB_MAX_KM[mode];
  return max === undefined || straightKm <= max;
}

/** Gap between the mode tabs' background calls, so one search never bursts the shared router. */
export const TAB_GAP_MS = 1100;
