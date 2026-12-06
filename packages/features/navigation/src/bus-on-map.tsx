/**
 * Your bus on the map while you navigate to it: one big pulsing pin with the line number and the
 * minutes until it reaches your stop, the road it still takes to you (in the line's colour), and
 * the road it came along from its first stop (grey). Only this bus: the map's other live vehicles
 * are off during navigation.
 *
 * The pin is a DOM marker: its pulse is a CSS animation the compositor runs, so it costs nothing
 * per frame in JavaScript, and it moves smoothly from one reported position to the next.
 */
import * as maplibregl from 'maplibre-gl';
import { render } from 'preact';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Departure, LngLat, TransitLeg } from '@nm/core';
import { EMPTY, ensureLayer, etaLabel, Icon, lineColors, setGeoJSON } from '@nm/core/app';

export interface BusDrawing {
  leg: TransitLeg;
  /** The live arrival (null: none yet, the pin is placed from the timetable). */
  dep: Departure | null;
  /** Where to draw the pin now: the last fix, moved on along its road, or the timetable's guess. */
  at: LngLat;
  /** Placed by the timetable, not by the bus itself: drawn lighter. */
  estimate?: boolean;
  /** When it reaches your stop (ISO). */
  eta: string;
  /** The road from the bus to your stop (at least the bus and the stop). */
  ahead: LngLat[];
  /** The road the bus came along, oldest first (may be empty). */
  past: LngLat[];
  /** The trip's first stop, labelled at the start of `past`. */
  origin?: string;
}

const AHEAD = 'tnav-bus-ahead';
const PAST = 'tnav-bus-past';
const ORIGIN = 'tnav-bus-origin';

/** Call from `ctx.onStyle`: the path layers sit under the stops and labels. */
export function ensureBusPathLayers(m: MapLibreMap) {
  setGeoJSON(m, AHEAD, EMPTY);
  setGeoJSON(m, PAST, EMPTY);
  setGeoJSON(m, ORIGIN, EMPTY);
  ensureLayer(m, { id: `${PAST}-line`, type: 'line', source: PAST, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#80868b', 'line-width': 4, 'line-opacity': 0.75, 'line-dasharray': [1, 1.4] } });
  ensureLayer(m, { id: `${AHEAD}-casing`, type: 'line', source: AHEAD, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 10 } });
  ensureLayer(m, { id: `${AHEAD}-line`, type: 'line', source: AHEAD, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'bg'] as never, 'line-width': 6 } });
  ensureLayer(m, { id: `${ORIGIN}-dot`, type: 'circle', source: ORIGIN, paint: { 'circle-radius': 5, 'circle-color': '#ffffff', 'circle-stroke-color': '#80868b', 'circle-stroke-width': 2.5 } });
  ensureLayer(m, {
    id: `${ORIGIN}-label`,
    type: 'symbol',
    source: ORIGIN,
    layout: { 'text-field': ['get', 'label'], 'text-size': 12, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-max-width': 12 },
    paint: { 'text-color': '#5f6368', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
  });
}

let marker: maplibregl.Marker | null = null;
let el: HTMLDivElement | null = null;
let at: LngLat | null = null;
let anim = 0;

function Pin({ line, bg, fg, eta, estimate }: { line: string; bg: string; fg: string; eta: string; estimate?: boolean }) {
  return (
    <div class={`tnav-mybus-pin${estimate ? ' estimate' : ''}`} style={{ '--bus-bg': bg, '--bus-fg': fg }}>
      <span class="tnav-mybus-ring" aria-hidden="true" />
      <span class="tnav-mybus-ring late" aria-hidden="true" />
      <span class="tnav-mybus-body">
        <Icon name="directions_bus" size={20} />
        <b>{line}</b>
      </span>
      <span class="tnav-mybus-eta">{eta}</span>
    </div>
  );
}

/** Draws (or moves) your bus and its road; `now` is the clock the ETA counts from. */
export function drawBus(map: MapLibreMap, b: BusDrawing, now = Date.now()) {
  const c = lineColors(b.leg.mode ?? 'bus', b.leg.color ?? b.dep?.color, b.leg.textColor ?? b.dep?.textColor);
  const target = b.at;
  const line = b.dep?.line ?? b.leg.line ?? '';
  if (!el) {
    el = document.createElement('div');
    el.className = 'tnav-mybus';
  }
  el.setAttribute('aria-label', b.estimate ? `האוטובוס שלך, קו ${line}, מיקום משוער לפי לוח הזמנים` : `האוטובוס שלך, קו ${line}`);
  render(<Pin line={line} bg={c.bg} fg={c.fg} eta={etaLabel(b.eta, now)} estimate={b.estimate} />, el);
  if (!marker) {
    marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(target).addTo(map);
    at = target;
  } else if (!at || Math.abs(at[0] - target[0]) > 1e-7 || Math.abs(at[1] - target[1]) > 1e-7) glide(target);
  setGeoJSON(map, AHEAD, b.ahead.length >= 2 ? { type: 'Feature', properties: { bg: c.bg }, geometry: { type: 'LineString', coordinates: b.ahead } } : EMPTY);
  setGeoJSON(map, PAST, b.past.length >= 2 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: b.past } } : EMPTY);
  setGeoJSON(
    map,
    ORIGIN,
    b.origin && b.past.length >= 2 ? { type: 'Feature', properties: { label: `יצא מ${b.origin}` }, geometry: { type: 'Point', coordinates: b.past[0] } } : EMPTY,
  );
}

/**
 * Moves the pin from where it is to `target`: a new fix eases in over a second and a half; the
 * small steps it drives on between fixes (one a second) are linear, so it rolls on steadily.
 */
function glide(target: LngLat) {
  const from = at ?? target;
  const step = Math.abs(from[0] - target[0]) < 6e-4 && Math.abs(from[1] - target[1]) < 6e-4;
  const ms = step ? 1000 : 1500;
  const t0 = performance.now();
  const id = ++anim;
  const frame = () => {
    if (id !== anim || !marker) return;
    const k = Math.min(1, (performance.now() - t0) / ms);
    const e = step ? k : 1 - (1 - k) ** 3;
    at = [from[0] + (target[0] - from[0]) * e, from[1] + (target[1] - from[1]) * e];
    marker.setLngLat(at);
    if (k < 1) requestAnimationFrame(frame);
  };
  frame();
}

/** Updates only the minutes on the pin (between fixes, as the clock runs). */
export function retimeBus(time: string | undefined, now = Date.now()) {
  const eta = el?.querySelector('.tnav-mybus-eta');
  if (eta && time) eta.textContent = etaLabel(time, now);
}

export function hideBus(map: MapLibreMap | undefined) {
  anim++;
  marker?.remove();
  marker = null;
  at = null;
  if (el) render(null, el);
  el = null;
  if (!map) return;
  for (const id of [AHEAD, PAST, ORIGIN]) if (map.getSource(id)) setGeoJSON(map, id, EMPTY);
}
