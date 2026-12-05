/**
 * "Your bus" on the map and in the trip, like Moovit and Google Maps: the live arrival of the
 * exact trip a planned ride takes, polled from the boarding stop, with the bus drawn where it is
 * now and moving smoothly between updates. Shared by the directions list and transit navigation;
 * the features pass in how to fetch a stop's departures (core cannot call tools itself).
 */
import type { Map as MapLibreMap } from 'maplibre-gl';
import { busToStopM, matchDeparture, myBusRefreshMs } from '../my-bus.ts';
import { formatDistance } from '../format.ts';
import type { Departure, LngLat, TransitLeg } from '../types.ts';
import { lineColors } from './transit-ui.tsx';
import { EMPTY, ensureLayer, setGeoJSON } from './map-utils.ts';
import { units } from './state.ts';
import { Icon } from './icon.tsx';

/** Departures at the stops around a point, live where the region has them. */
export type FetchDepartures = (at: LngLat, signal: AbortSignal) => Promise<Departure[]>;

/**
 * Polls the boarding stop of `leg` while the page is visible and reports its live arrival (or
 * null when the feed has nothing for that trip). Often near the bus's arrival, rarely while it
 * is far off (`myBusRefreshMs`), or every `everyMs` when given. Returns a stop function.
 */
export function watchMyBus(leg: TransitLeg, fetchDepartures: FetchDepartures, onUpdate: (d: Departure | null) => void, everyMs?: number): () => void {
  let stopped = false;
  let ac: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: Departure | null = null;
  const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const next = () => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(tick, everyMs ?? myBusRefreshMs(last, leg));
  };
  const tick = async () => {
    if (stopped) return;
    if (hidden()) return next();
    ac?.abort();
    const mine = (ac = new AbortController());
    try {
      const deps = await fetchDepartures([leg.from.lng, leg.from.lat], mine.signal);
      if (!stopped && !mine.signal.aborted) onUpdate((last = matchDeparture(leg, deps)));
    } catch {
      /* keep the last answer; the next tick tries again */
    }
    if (!mine.signal.aborted) next();
  };
  void tick();
  const onVis = () => document.visibilityState === 'visible' && void tick();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
  return () => {
    stopped = true;
    ac?.abort();
    clearTimeout(timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
  };
}

export interface MyBusOnMap {
  leg: TransitLeg;
  dep: Departure;
}

/** Map layers for live buses; call from `ctx.onStyle` with a source id of the feature's own. */
export function ensureMyBusLayers(map: MapLibreMap, src: string): void {
  setGeoJSON(map, src, EMPTY);
  setGeoJSON(map, `${src}-path`, EMPTY);
  ensureLayer(map, { id: `${src}-path`, type: 'line', source: `${src}-path`, layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'bg'] as never, 'line-width': 3, 'line-opacity': 0.6, 'line-dasharray': [1, 1.5] } }, null);
  ensureLayer(map, { id: `${src}-halo`, type: 'circle', source: src, paint: { 'circle-radius': 22, 'circle-color': ['get', 'bg'] as never, 'circle-opacity': 0.18 } }, null);
  ensureLayer(map, { id: `${src}-dot`, type: 'circle', source: src, paint: { 'circle-radius': 14, 'circle-color': ['get', 'bg'] as never, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } }, null);
  ensureLayer(map, {
    id: `${src}-line`,
    type: 'symbol',
    source: src,
    layout: { 'text-field': ['get', 'line'], 'text-size': 13, 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': true, 'text-ignore-placement': true },
    paint: { 'text-color': ['get', 'fg'] as never },
  }, null);
  ensureLayer(map, {
    id: `${src}-eta`,
    type: 'symbol',
    source: src,
    layout: { 'text-field': ['get', 'eta'], 'text-size': 12, 'text-font': ['Noto Sans Bold'], 'text-offset': [0, 2.1], 'text-anchor': 'top', 'text-allow-overlap': true },
    paint: { 'text-color': '#0b8043', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
  }, null);
}

const shown = new Map<string, { pos: LngLat; target: LngLat; from: LngLat; t0: number }>();
let anim = 0;

/** "3 דק׳", "מגיע", for the label under the bus. */
export function etaLabel(iso: string, now = Date.now()): string {
  const m = Math.round((Date.parse(iso) - now) / 60_000);
  return m <= 0 ? 'מגיע' : `${m} דק׳`;
}

/** Draws the buses (each eased from where it was to where it is now) and a dashed line to the stop. */
export function drawMyBuses(map: MapLibreMap, src: string, buses: MyBusOnMap[]): void {
  if (!map.getSource(src)) return;
  const live = buses.filter((b) => b.dep.vehicle);
  const now = performance.now();
  for (const b of live) {
    const key = `${src}:${b.dep.vehicle!.id ?? b.dep.line}`;
    const target: LngLat = [b.dep.vehicle!.lng, b.dep.vehicle!.lat];
    const was = shown.get(key);
    shown.set(key, was ? { pos: was.pos, from: was.pos, target, t0: now } : { pos: target, from: target, target, t0: now });
  }
  const keys = new Set(live.map((b) => `${src}:${b.dep.vehicle!.id ?? b.dep.line}`));
  for (const k of [...shown.keys()]) if (k.startsWith(`${src}:`) && !keys.has(k)) shown.delete(k);
  const id = ++anim;
  const frame = () => {
    if (id !== anim || !map.getSource(src)) return;
    const t = performance.now();
    let moving = false;
    const features = live.map((b) => {
      const s = shown.get(`${src}:${b.dep.vehicle!.id ?? b.dep.line}`)!;
      const k = Math.min(1, (t - s.t0) / 1500);
      const e = 1 - (1 - k) ** 3;
      s.pos = [s.from[0] + (s.target[0] - s.from[0]) * e, s.from[1] + (s.target[1] - s.from[1]) * e];
      if (k < 1) moving = true;
      const c = lineColors(b.leg.mode ?? 'bus', b.leg.color ?? b.dep.color, b.leg.textColor ?? b.dep.textColor);
      return { type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: s.pos }, properties: { line: b.dep.line, bg: c.bg, fg: c.fg, eta: etaLabel(b.dep.time) } };
    });
    setGeoJSON(map, src, { type: 'FeatureCollection', features });
    setGeoJSON(map, `${src}-path`, {
      type: 'FeatureCollection',
      features: live.map((b, i) => ({
        type: 'Feature' as const,
        geometry: { type: 'LineString' as const, coordinates: [features[i].geometry.coordinates, [b.leg.from.lng, b.leg.from.lat]] },
        properties: { bg: features[i].properties.bg },
      })),
    });
    if (moving && typeof requestAnimationFrame === 'function') requestAnimationFrame(frame);
  };
  frame();
}

export function clearMyBuses(map: MapLibreMap, src: string): void {
  anim++;
  for (const k of [...shown.keys()]) if (k.startsWith(`${src}:`)) shown.delete(k);
  if (!map.getSource(src)) return;
  setGeoJSON(map, src, EMPTY);
  setGeoJSON(map, `${src}-path`, EMPTY);
}

/**
 * The live line under a ride, Moovit style: a pulsing dot, "18 מגיע בעוד 3 דק׳", how far the
 * bus is from the stop, and how late it runs against the plan.
 */
export function MyBusLine({ leg, dep, now = Date.now(), onShow }: { leg: TransitLeg; dep: Departure | null | undefined; now?: number; onShow?: () => void }) {
  if (dep === undefined) return null;
  if (dep === null) {
    return (
      <span class="my-bus none">
        <Icon name="schedule" size={14} /> אין עדיין זמן אמת לקו הזה, לפי לוח הזמנים
      </span>
    );
  }
  const m = Math.round((Date.parse(dep.time) - now) / 60_000);
  const late = Math.round((Date.parse(dep.time) - Date.parse(leg.scheduledStart || leg.start)) / 60_000);
  const away = busToStopM(dep, leg);
  const parts = [
    m <= 0 ? `${dep.line} מגיע עכשיו` : `${dep.line} מגיע בעוד ${m} דק׳`,
    away !== null && away > 60 ? `${formatDistance(away, units.value)} מהתחנה` : '',
    late >= 2 ? `באיחור ${late} דק׳` : late <= -2 ? `מקדים ${-late} דק׳` : '',
  ].filter(Boolean);
  const body = (
    <>
      <span class="live-dot" aria-hidden="true" />
      <span>{parts.join(' · ')}</span>
      {dep.vehicle && onShow && <Icon name="my_location" size={14} />}
    </>
  );
  return dep.vehicle && onShow ? (
    // A span, not a button: it often sits inside an option that is itself a button.
    <span
      role="button"
      tabIndex={0}
      class="my-bus"
      aria-label={`${parts.join(', ')}. הצגת האוטובוס במפה`}
      onClick={(e) => {
        e.stopPropagation();
        onShow();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        onShow();
      }}
    >
      {body}
    </span>
  ) : (
    <span class="my-bus" role="status">
      {body}
    </span>
  );
}
