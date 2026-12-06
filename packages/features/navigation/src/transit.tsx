/**
 * Step-by-step public transit navigation, like Google Maps': walk to the stop, wait for the line,
 * ride with stops counted down, get off, transfer, walk to the destination. The logic is the pure
 * state machine in @nm/core (transit-nav.ts); this file draws it, follows the user, and raises
 * the alerts: spoken, vibration, a banner, and a system notification while the page is hidden.
 */
import { batch, signal } from '@preact/signals';
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  addToTrail,
  applyLiveDeparture,
  bboxOf,
  busAheadAt,
  busPathToStop,
  busToStopM,
  distance,
  nextRideIndex,
  formatClock,
  formatDistance,
  lineLength,
  startTransitNav,
  transitAlertText,
  tripPositionAt,
  updateTransitNav,
  type BusTrip,
  type Departure,
  type LngLat,
  type Place,
  type TransitAlert,
  type TransitItinerary,
  type TransitLeg,
  type TransitNavState,
} from '@nm/core';
import {
  back,
  currentView,
  MyBusLine,
  watchMyBus,
  type FetchDepartures,
  EMPTY,
  ensureLayer,
  hideLocationDot,
  Icon,
  immersive,
  lineColors,
  LineChip,
  region,
  requestLocation,
  setGeoJSON,
  simulatingLocation,
  TRANSIT_ICON,
  units,
  userLocation,
  type FeatureContext,
  type ViewProps,
} from '@nm/core/app';
import { drawBus, ensureBusPathLayers, hideBus, retimeBus } from './bus-on-map.tsx';

interface TransitNav {
  it: TransitItinerary;
  destination: Place | null;
  state: TransitNavState;
  /** The last alert, shown as a banner until the next one. */
  alert: { kind: TransitAlert; text: string; at: number } | null;
  muted: boolean;
  simulate: boolean;
  /** The clock the journey runs on (sped up in the preview). */
  now: number;
  /** The live arrival of the next ride's bus (undefined: not known yet; null: no live data). */
  bus?: MyBus;
}

/** Your bus: its live arrival, and where it is on its way to you when the feed knows. */
interface MyBus {
  leg: number;
  dep: Departure | null;
  /** The road it still takes to your stop (its own path, or a straight line when unknown). */
  ahead?: LngLat[];
  /** Stops it makes before yours (from the trip's timetable; null when unknown). */
  stopsAway?: number | null;
  /** The trip's first stop. */
  origin?: string;
  /** When the feed last answered (ms). */
  seenAt?: number;
}

export const transitNav = signal<TransitNav | null>(null);
const following = signal(true);
let map: MapLibreMap;
let unsub: (() => void) | null = null;
let simTimer: ReturnType<typeof setInterval> | null = null;
let clockTimer: ReturnType<typeof setInterval> | null = null;
let voiceOn: () => boolean = () => true;
let fetchDepartures: FetchDepartures | null = null;
let fetchTrip: FetchTrip | null = null;

/** The whole run of a timetable trip (its path and stops), by the ride's trip id. */
export type FetchTrip = (tripId: string, signal: AbortSignal) => Promise<BusTrip>;

// --- your bus: the next ride's vehicle, live, until you are on it ---

let busWatch: { leg: number; stop: () => void } | null = null;
/** The trip of the watched ride (null: unknown) and the positions the bus was seen at. */
let busTrip: BusTrip | null = null;
let busTrail: LngLat[] = [];
/** The last live arrival of the watched ride, and its road from that fix to your stop. */
let busFix: { leg: TransitLeg; dep: Departure | null; path: ReturnType<typeof busPathToStop>; fixAt: number } | null = null;
let driftTimer: ReturnType<typeof setInterval> | null = null;

function stopBusWatch() {
  busWatch?.stop();
  busWatch = null;
  busTrip = null;
  busTrail = [];
  busFix = null;
  if (driftTimer) clearInterval(driftTimer);
  driftTimer = null;
  hideBus(map);
}

/** How late the ride runs by its live arrival (ms), 0 when unknown. */
function delayOf(leg: TransitLeg, dep: Departure | null): number {
  if (!dep) return 0;
  const d = Date.parse(dep.time) - Date.parse(leg.scheduledStart || leg.start);
  return Number.isFinite(d) ? d : 0;
}

/**
 * Where your bus is on its way to the stop: the road ahead, the road behind, the stops left.
 * With a fix from the feed it is drawn there and then keeps driving along its road between
 * fixes; without one (no live position yet, or none for this line) it is placed on its road by
 * the timetable, shifted by its live delay, and drawn lighter. Hidden only when neither is known.
 */
function placeBus(leg: TransitLeg, dep: Departure | null, fresh = true): Pick<MyBus, 'ahead' | 'stopsAway' | 'origin'> {
  const stop: LngLat = [leg.from.lng, leg.from.lat];
  const now = Date.now();
  const eta = dep?.time ?? leg.start;
  if (dep?.vehicle) {
    const bus: LngLat = [dep.vehicle.lng, dep.vehicle.lat];
    if (fresh || busFix?.dep !== dep || !busFix.path) {
      if (fresh) busTrail = addToTrail(busTrail, bus);
      const at = dep.vehicle.at ? Date.parse(dep.vehicle.at) : now;
      busFix = { leg, dep, path: busPathToStop(busTrip, bus, stop), fixAt: Number.isFinite(at) ? Math.min(at, now) : now };
    }
    const path = busFix.path;
    // On its own road: it drives on from the fix toward you. Off it (or no road): where it was seen.
    const moved = path && path.ahead.length >= 2 ? busAheadAt(path.ahead, busFix.fixAt, Date.parse(eta), now) : null;
    const ahead = moved ? moved.rest : path ? path.ahead : [bus, stop];
    drawBus(
      map,
      { leg, dep, at: moved?.at ?? bus, eta, ahead: path && !path.ahead.length ? [] : ahead, past: path ? (moved ? [...path.past, moved.at] : path.past) : busTrail, origin: path?.origin },
      transitNav.peek()?.now,
    );
    return { ahead, stopsAway: path?.stopsAway ?? null, origin: path?.origin };
  }
  busFix = { leg, dep, path: null, fixAt: now };
  const guess = tripPositionAt(busTrip, now, delayOf(leg, dep));
  const path = guess && busPathToStop(busTrip, guess, stop);
  if (!guess || !path || !path.ahead.length) {
    hideBus(map);
    return {};
  }
  drawBus(map, { leg, dep, at: guess, estimate: true, eta, ahead: path.ahead, past: path.past, origin: path.origin }, transitNav.peek()?.now);
  return { ahead: path.ahead, stopsAway: path.stopsAway, origin: path.origin };
}

/** Once a second: your bus rolls on along its road between the feed's answers. */
function driveBus() {
  const s = transitNav.peek();
  if (!busFix || !s || s.simulate || document.visibilityState === 'hidden') return;
  placeBus(busFix.leg, busFix.dep, false);
}

/** Watch the bus of the next ride while walking to it or waiting for it; stop once aboard. */
function syncBusWatch(s: TransitNav) {
  const idx = s.state.phase === 'ride' || s.state.phase === 'arrived' ? -1 : nextRideIndex(s.it, s.state.leg);
  if (busWatch?.leg === idx) return;
  stopBusWatch();
  if (idx < 0 || s.simulate || !fetchDepartures) return;
  const leg = s.it.legs[idx];
  const ac = new AbortController();
  // The bus's own road (once per ride): where it comes from and the way it takes to you. Until
  // the feed answers, the timetable already puts the bus on that road.
  if (leg.tripId && fetchTrip) {
    fetchTrip(leg.tripId, ac.signal)
      .then((trip) => {
        if (ac.signal.aborted || busWatch?.leg !== idx) return;
        busTrip = trip;
        const cur = transitNav.peek();
        if (!cur) return;
        const dep = cur.bus?.leg === idx ? cur.bus.dep : null;
        const placed = placeBus(cur.it.legs[idx], dep);
        if (cur.bus?.leg === idx) transitNav.value = { ...cur, bus: { ...cur.bus, ...placed } };
      })
      .catch(() => {
        /* no path: a straight line to the stop and the trail it leaves */
      });
  }
  const stopFeed = watchMyBus(leg, fetchDepartures, (dep) => {
    const cur = transitNav.peek();
    if (!cur || busWatch?.leg !== idx) return;
    // The live time re-times the ride, so "leave now" and "bus in 2 min" follow the real bus.
    const it = dep ? applyLiveDeparture(cur.it, idx, dep) : cur.it;
    const next: TransitNav = { ...cur, it, bus: { leg: idx, dep, seenAt: Date.now(), ...placeBus(it.legs[idx], dep) } };
    transitNav.value = next;
    const p = here(next);
    // Recount the minutes from the new time now, and move the frame around you, the stop and
    // the bus. The first time, frame again once the start's fly-in is over (it would cut it short).
    if (p) onPosition(p, Date.now());
    if (p && dep?.vehicle && cur.bus === undefined)
      setTimeout(() => {
        const c = transitNav.peek();
        const q = c && here(c);
        if (c && q) camera(c, q, 700, true);
      }, 1400);
  });
  driftTimer = setInterval(driveBus, 1000);
  busWatch = {
    leg: idx,
    stop: () => {
      ac.abort();
      stopFeed();
    },
  };
}

function speak(text: string) {
  const s = transitNav.peek();
  if (!s || s.muted || !voiceOn() || typeof speechSynthesis === 'undefined') return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'he-IL';
    const v = speechSynthesis.getVoices().find((x) => x.lang.startsWith('he'));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  } catch {
    /* no speech */
  }
}

/** Alerts that matter enough to buzz and, in the background, to notify. */
const URGENT: TransitAlert[] = ['leave-now', 'bus-soon', 'get-off-next', 'get-off', 'arrived'];

async function notify(text: string) {
  if (typeof document === 'undefined' || !document.hidden) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    // Android Chrome only shows notifications through the service worker.
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification('ניווט בתחבורה ציבורית', { body: text, tag: 'transit-nav', lang: 'he', dir: 'rtl' } as NotificationOptions);
    else new Notification('ניווט בתחבורה ציבורית', { body: text, tag: 'transit-nav' });
  } catch {
    /* notifications blocked */
  }
}

function raise(alerts: TransitAlert[], s: TransitNav) {
  if (!alerts.length) return s;
  // Several at once (a transfer right as a ride ends): the last one says what to do now.
  const kind = alerts[alerts.length - 1];
  const text = transitAlertText(kind, s.it, s.state);
  speak(text);
  if (URGENT.includes(kind)) {
    try {
      navigator.vibrate?.(kind === 'get-off' || kind === 'leave-now' ? [300, 120, 300] : 200);
    } catch {
      /* no vibration */
    }
    void notify(text);
  }
  return { ...s, alert: { kind, text, at: s.now } };
}

function onPosition(pos: LngLat, now: number) {
  const s = transitNav.peek();
  if (!s || s.state.phase === 'arrived') return;
  const { state, alerts } = updateTransitNav(s.it, s.state, pos, now);
  const next = raise(alerts, { ...s, state, now });
  transitNav.value = next;
  syncBusWatch(next);
  retimeBus(next.bus?.dep?.time, now);
  draw(next, pos);
  camera(next, pos);
}

// --- map ---

function legFeatures(it: TransitItinerary, from: number) {
  return it.legs.map((l, i) => ({
    type: 'Feature' as const,
    properties: { walk: l.kind === 'walk', done: i < from, color: l.kind === 'ride' ? lineColors(l.mode ?? 'bus', l.color).bg : '#1a73e8' },
    geometry: { type: 'LineString' as const, coordinates: l.geometry.length >= 2 ? l.geometry : [[l.from.lng, l.from.lat], [l.to.lng, l.to.lat]] },
  }));
}

function draw(s: TransitNav | null, pos?: LngLat) {
  if (!map?.getSource('tnav-legs')) return;
  setGeoJSON(map, 'tnav-legs', s ? { type: 'FeatureCollection', features: legFeatures(s.it, s.state.leg) } : EMPTY);
  setGeoJSON(
    map,
    'tnav-stops',
    s
      ? {
          type: 'FeatureCollection',
          features: s.it.legs
            .filter((l) => l.kind === 'ride')
            .flatMap((l) => [l.from, l.to])
            .map((p) => ({ type: 'Feature' as const, properties: { name: p.name }, geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] } })),
        }
      : EMPTY,
  );
  setGeoJSON(map, 'tnav-me', s && pos && s.simulate ? { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: pos } } : EMPTY);
}

let lastCam: { pos: LngLat; zoom: number } | null = null;
/** The last frame around you, the stop and your bus, so it moves only when one of them does. */
let busFrame = '';
/** Room for the banner on top and the card at the bottom (before they are drawn). */
const NAV_PADDING = { top: 200, bottom: 240, left: 0, right: 0 };

/**
 * The part of the map between the banner and the bottom sheet, measured: both change height
 * (your bus's card, the opened sheet), and the shell's own padding is for its side panel or
 * sheet, which are hidden while navigating.
 */
function overlayPadding() {
  if (typeof document === 'undefined') return NAV_PADDING;
  const banner = document.querySelector('.tnav-banner')?.getBoundingClientRect();
  const sheet = document.querySelector('.tnav-dock .nav-bottom')?.getBoundingClientRect();
  const box = map.getContainer().getBoundingClientRect();
  if (!banner || !sheet || !box.height) return NAV_PADDING;
  const top = Math.max(0, banner.bottom - box.top + 8);
  const bottom = Math.max(0, box.bottom - sheet.top + 8);
  // Never squeeze the map to nothing on a short screen.
  if (box.height - top - bottom < 120) return NAV_PADDING;
  return { top, bottom, left: 0, right: 0 };
}

function camera(s: TransitNav, pos: LngLat, duration = 800, force = false) {
  if (!following.peek()) return;
  // On foot close in; on a ride further out, so the stop to get off at comes into view early.
  const bus = s.bus?.dep?.vehicle;
  const rideLeg = s.bus ? s.it.legs[s.bus.leg] : undefined;
  if (bus && rideLeg && s.state.phase !== 'ride') {
    // Waiting for (or walking to) the bus: keep you, the stop and the bus in view, like Moovit.
    // ...and the road the bus takes to the stop, so you see it coming.
    const b = bboxOf([pos, [rideLeg.from.lng, rideLeg.from.lat], [bus.lng, bus.lat], ...(s.bus?.ahead ?? [])]);
    const key = b.map((x) => x.toFixed(4)).join();
    if (!force && busFrame === key) return;
    busFrame = key;
    lastCam = null;
    // The map's padding keeps the frame clear of the banner and the sheet; the camera adds its
    // own margin on top of it.
    const pad = overlayPadding();
    map.setPadding(pad);
    const cam = map.cameraForBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 40, maxZoom: 17 });
    if (cam) map.easeTo({ ...cam, padding: pad, bearing: 0, pitch: 0, duration });
    return;
  }
  busFrame = '';
  const zoom = s.state.phase === 'ride' ? (s.state.toEndM < 1200 ? 15.5 : 14) : 17;
  // Only when the view would change visibly: a map that never stops animating starves slow phones.
  if (!force && lastCam && lastCam.zoom === zoom && distance(lastCam.pos, pos) < (zoom >= 17 ? 15 : 60)) return;
  lastCam = { pos, zoom };
  const opts = { center: pos, zoom, pitch: 0, bearing: 0, padding: overlayPadding() };
  // The sped-up preview jumps instead of easing: at 4 steps a second the animations never end.
  if (s.simulate && !force) map.jumpTo(opts);
  else map.easeTo({ ...opts, duration });
}

function here(s: TransitNav): LngLat | null {
  const u = userLocation.peek();
  return u ? [u.lng, u.lat] : s.it.legs[0]?.geometry[0] ?? null;
}

function recenter() {
  following.value = true;
  const s = transitNav.peek();
  const p = s && here(s);
  if (s && p) camera(s, p, 600, true);
}

// --- preview: the journey played back quickly, the clock sped up ---

/** Where a traveller on schedule is at time `t`. */
export function positionAt(it: TransitItinerary, t: number): LngLat {
  const ms = (iso: string) => new Date(iso).getTime();
  for (let i = 0; i < it.legs.length; i++) {
    const l = it.legs[i];
    const g = l.geometry.length >= 2 ? l.geometry : ([[l.from.lng, l.from.lat], [l.to.lng, l.to.lat]] as LngLat[]);
    if (t < ms(l.start)) return g[0];
    if (t <= ms(l.end)) return along(g, (t - ms(l.start)) / Math.max(1, ms(l.end) - ms(l.start)));
  }
  const last = it.legs[it.legs.length - 1];
  return last ? [last.to.lng, last.to.lat] : [0, 0];
}

function along(g: LngLat[], f: number): LngLat {
  const target = lineLength(g) * Math.min(1, Math.max(0, f));
  let run = 0;
  for (let i = 0; i < g.length - 1; i++) {
    const d = distance(g[i], g[i + 1]);
    if (run + d >= target) {
      const k = d ? (target - run) / d : 0;
      return [g[i][0] + (g[i + 1][0] - g[i][0]) * k, g[i][1] + (g[i + 1][1] - g[i][1]) * k];
    }
    run += d;
  }
  return g[g.length - 1];
}

/** Preview speed: seconds of journey per real second (`?simrate=` speeds it up for tests). */
// Read at load: the shell's URL sync drops parameters it does not know.
const SIM_RATE = typeof location === 'undefined' ? 20 : Number(new URLSearchParams(location.search).get('simrate')) || 20;
const simRate = () => SIM_RATE;

function startSimulation(it: TransitItinerary) {
  let t = new Date(it.start).getTime() - 4 * 60_000;
  const end = new Date(it.end).getTime() + 60_000;
  const rate = simRate();
  simTimer = setInterval(() => {
    t = Math.min(end, t + rate * 250);
    const pos = positionAt(it, t);
    userLocation.value = { lng: pos[0], lat: pos[1], accuracy: 5, heading: null, speed: 1.3, timestamp: Date.now() };
    onPosition(pos, t);
    if (t >= end && simTimer) clearInterval(simTimer);
  }, 250);
}

// --- start / stop ---

function start(it: TransitItinerary, destination: Place | null, simulate: boolean) {
  const now = simulate ? new Date(it.start).getTime() - 4 * 60_000 : Date.now();
  const s: TransitNav = { it, destination, state: startTransitNav(it), alert: null, muted: !voiceOn(), simulate, now };
  batch(() => {
    transitNav.value = s;
    immersive.value = true;
    following.value = true;
    sheetOpen.value = false;
  });
  // Asked from the tap on "start", which browsers require; only used while the page is hidden.
  if (!simulate && typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission().catch(() => {});
  const first = it.legs[0];
  const ride = it.legs.find((l) => l.kind === 'ride');
  speak(first?.kind === 'walk' && ride ? `יוצאים לדרך. הלכו לתחנה ${ride.from.name}` : 'יוצאים לדרך');
  draw(s);
  const p = here(s);
  lastCam = null;
  if (p) camera(s, p, 1200, true);
  simulatingLocation.value = simulate;
  if (simulate) {
    hideLocationDot.value = true;
    startSimulation(it);
    return;
  }
  requestLocation();
  syncBusWatch(s);
  unsub = userLocation.subscribe((u) => {
    if (u) onPosition([u.lng, u.lat], Date.now());
  });
  // Times count down even when standing still at the stop.
  clockTimer = setInterval(() => {
    const u = userLocation.peek();
    if (u) onPosition([u.lng, u.lat], Date.now());
    else if (transitNav.peek()) transitNav.value = { ...transitNav.peek()!, now: Date.now() };
  }, 15_000);
}

export function stopTransitNav() {
  const s = transitNav.peek();
  if (!s) return;
  unsub?.();
  unsub = null;
  if (simTimer) clearInterval(simTimer);
  if (clockTimer) clearInterval(clockTimer);
  simTimer = clockTimer = null;
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  stopBusWatch();
  batch(() => {
    transitNav.value = null;
    immersive.value = false;
    simulatingLocation.value = false;
    hideLocationDot.value = false;
    if (s.simulate) userLocation.value = null;
  });
  draw(null);
}

// --- UI ---

const mins = (sec: number) => Math.max(0, Math.round(sec / 60));

function rideOf(s: TransitNav): TransitLeg | undefined {
  return s.it.legs.slice(s.state.leg).find((l) => l.kind === 'ride');
}

/** "בעוד 4 דק׳", "עכשיו", "לפני 2 דק׳". */
function inMinutes(sec: number): string {
  const m = Math.round(sec / 60);
  if (m > 0) return `בעוד ${m} דק׳`;
  if (m === 0) return 'עכשיו';
  return `לפני ${-m} דק׳`;
}

/** "לפני 20 שנ׳": how fresh the bus's position is. */
function agoText(iso: string | undefined, now: number): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '';
  const sec = Math.max(0, Math.round((now - t) / 1000));
  return sec < 60 ? `מיקום מלפני ${Math.max(5, Math.round(sec / 5) * 5)} שנ׳` : `מיקום מלפני ${Math.round(sec / 60)} דק׳`;
}

/**
 * Your bus, live, the way Moovit shows it: when it reaches your stop (minutes and the clock),
 * how many stops and how far it still is, how late it runs, where it came from. A tap frames it.
 */
function BusCard({ leg, bus, now, late }: { leg: TransitLeg; bus: MyBus; now: number; late?: boolean }) {
  const dep = bus.dep;
  // Not known yet, or nothing live for this trip: the shared one-liner says so.
  if (!dep) return <MyBusLine leg={leg} dep={dep} now={now} />;
  const m = Math.round((Date.parse(dep.time) - now) / 60_000);
  const delay = Math.round((Date.parse(dep.time) - Date.parse(leg.scheduledStart || leg.start)) / 60_000);
  const away = busToStopM(dep, leg);
  const facts = [
    bus.stopsAway != null ? (bus.stopsAway === 0 ? 'התחנה הבאה שלו היא שלך' : bus.stopsAway === 1 ? 'עוד תחנה אחת עד אליך' : `עוד ${bus.stopsAway} תחנות עד אליך`) : '',
    away !== null && away > 60 ? `${formatDistance(away, units.value)} מהתחנה` : '',
    delay >= 2 ? `באיחור ${delay} דק׳` : delay <= -2 ? `מקדים ${-delay} דק׳` : 'בזמן',
  ].filter(Boolean);
  const when = m <= 0 ? 'מגיע עכשיו' : m === 1 ? 'מגיע בעוד דקה' : `מגיע בעוד ${m} דק׳`;
  const show = dep.vehicle ? recenter : undefined;
  return (
    <div
      class={`tnav-bus ${late ? 'late' : ''}`}
      role={show ? 'button' : 'status'}
      tabIndex={show ? 0 : undefined}
      aria-label={`האוטובוס שלך: קו ${dep.line} ${when}, ${facts.join(', ')}${show ? '. הצגה במפה' : ''}`}
      onClick={show}
      onKeyDown={(e) => {
        if (!show || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        show();
      }}
    >
      <div class="tnav-bus-head">
        <span class="live-dot" aria-hidden="true" />
        <LineChip mode={leg.mode ?? 'bus'} line={dep.line} color={leg.color ?? dep.color} textColor={leg.textColor ?? dep.textColor} small />
        <strong>{when}</strong>
        <span class="tnav-bus-clock">{formatClock(dep.time, region.value.timeZone)}</span>
      </div>
      <div class="tnav-bus-facts">{facts.join(' · ')}</div>
      {(bus.origin || dep.vehicle) && (
        <div class="tnav-bus-from">
          {bus.origin ? `יצא מ${bus.origin}` : ''}
          {bus.origin && dep.vehicle?.at ? ' · ' : ''}
          {dep.vehicle?.at ? agoText(dep.vehicle.at, Date.now()) : ''}
          {show && <Icon name="my_location" size={14} />}
        </div>
      )}
    </div>
  );
}

function Banner({ s }: { s: TransitNav }) {
  const st = s.state;
  const leg = s.it.legs[st.leg];
  const ride = rideOf(s);
  const u = units.value;
  if (st.phase === 'arrived') {
    return (
      <div class="nav-main">
        <span class="nav-arrow">
          <Icon name="sports_score" size={40} />
        </span>
        <div>
          <div class="nav-dist">הגעתם</div>
          <div class="nav-instr">{s.destination?.name ?? 'ליעד'}</div>
        </div>
      </div>
    );
  }
  if (st.phase === 'walk') {
    const toStop = ride && leg?.to.name === ride.from.name;
    const late = st.departInS !== undefined && st.walkS !== undefined && st.departInS < st.walkS;
    return (
      <div class="nav-main">
        <span class="nav-arrow">
          <Icon name="directions_walk" size={40} />
        </span>
        <div>
          <div class="nav-dist">{formatDistance(st.toEndM, u)}</div>
          <div class="nav-instr">{toStop ? `הליכה לתחנה ${ride!.from.name}` : `הליכה אל ${s.destination?.name ?? leg?.to.name ?? 'היעד'}`}</div>
          {ride && st.departInS !== undefined && !s.bus?.dep && (
            <div class={`tnav-sub ${late ? 'late' : ''}`}>
              <LineChip mode={ride.mode ?? 'bus'} line={ride.line} color={ride.color} textColor={ride.textColor} small /> יוצא {inMinutes(st.departInS)}
              {late ? ' · כדאי למהר' : ''}
            </div>
          )}
          {ride && s.bus && s.it.legs[s.bus.leg] === ride && <BusCard leg={ride} bus={s.bus} now={s.now} late={late} />}
        </div>
      </div>
    );
  }
  if (st.phase === 'wait' && leg) {
    return (
      <div class="nav-main">
        <span class="nav-arrow">
          <Icon name="schedule" size={40} />
        </span>
        <div>
          <div class="nav-dist">{st.departInS !== undefined && st.departInS > 30 ? `${mins(st.departInS)} דק׳` : 'מגיע'}</div>
          <div class="nav-instr">
            המתינו ל<LineChip mode={leg.mode ?? 'bus'} line={leg.line} color={leg.color} textColor={leg.textColor} small />
            {leg.headsign ? ` לכיוון ${leg.headsign}` : ''}
          </div>
          <div class="tnav-sub">
            תחנה {leg.from.name}
            {leg.from.track ? ` · רציף ${leg.from.track}` : ''} · {formatClock(leg.start, region.value.timeZone)}
            {leg.realtime ? ' · זמן אמת' : ''}
          </div>
          {s.bus && s.bus.leg === st.leg && <BusCard leg={leg} bus={s.bus} now={s.now} />}
        </div>
      </div>
    );
  }
  // Riding.
  const left = st.stopsLeft ?? 0;
  return (
    <div class="nav-main">
      <span class="nav-arrow">
        <Icon name={TRANSIT_ICON[leg?.mode ?? 'bus']} size={40} />
      </span>
      <div>
        <div class="nav-dist">{left === 0 ? 'רדו כאן' : left === 1 ? 'התחנה הבאה' : `עוד ${left} תחנות`}</div>
        <div class="nav-instr">רדו ב{leg?.to.name ? `תחנה ${leg.to.name}` : 'תחנה'}</div>
        {leg && (
          <div class="tnav-sub">
            <LineChip mode={leg.mode ?? 'bus'} line={leg.line} color={leg.color} textColor={leg.textColor} small />
            {leg.headsign ? ` לכיוון ${leg.headsign}` : ''} · הגעה {formatClock(leg.end, region.value.timeZone)}
          </div>
        )}
      </div>
    </div>
  );
}

/** The bottom sheet: collapsed it shows the time left and the current part; open, every part. */
const sheetOpen = signal(false);

/** Frames one part of the journey on the map (the recenter button brings you back). */
function showLeg(s: TransitNav, i: number) {
  const l = s.it.legs[i];
  if (!l || !map) return;
  const pts: LngLat[] = l.geometry.length >= 2 ? l.geometry : [[l.from.lng, l.from.lat], [l.to.lng, l.to.lat]];
  const b = bboxOf(pts);
  following.value = false;
  sheetOpen.value = false;
  // Measured once the sheet has closed.
  requestAnimationFrame(() => {
    const pad = overlayPadding();
    map.setPadding(pad);
    const cam = map.cameraForBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 40, maxZoom: 17 });
    if (cam) map.easeTo({ ...cam, padding: pad, bearing: 0, pitch: 0, duration: 600 });
  });
}

/** The journey as a list, the current part highlighted (Google's bottom sheet); a tap shows a part. */
function Legs({ s, only }: { s: TransitNav; only?: number }) {
  const rows = s.it.legs.map((l, i) => ({ l, i })).filter(({ i }) => only === undefined || i === only);
  return (
    <ol class="tnav-legs" aria-label="שלבי הנסיעה">
      {rows.map(({ l, i }) => (
        <li key={i} class={i < s.state.leg || s.state.phase === 'arrived' ? 'done' : i === s.state.leg ? 'now' : ''}>
          <button class="tnav-leg" onClick={() => showLeg(s, i)} aria-label={`הצגה במפה: ${legText(s, l, i)}`}>
            {l.kind === 'walk' ? <Icon name="directions_walk" size={18} /> : <LineChip mode={l.mode ?? 'bus'} line={l.line} color={l.color} textColor={l.textColor} small />}
            <span class="tnav-leg-text">{legText(s, l, i)}</span>
            <span class="muted tiny">{formatClock(l.start, region.value.timeZone)}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function legText(s: TransitNav, l: TransitLeg, i: number): string {
  return l.kind === 'walk'
    ? `הליכה ${formatDistance(l.distanceM ?? lineLength(l.geometry), units.value)} אל ${i === s.it.legs.length - 1 ? s.destination?.name ?? l.to.name : l.to.name}`
    : `${l.from.name} ← ${l.to.name}${l.stops ? ` · ${l.stops} תחנות` : ''}`;
}

/** Swipe up opens the sheet, swipe down closes it (a tap on the handle toggles). */
let swipeY: number | null = null;
const onSwipeStart = (e: PointerEvent) => {
  swipeY = e.clientY;
};
const onSwipeEnd = (e: PointerEvent) => {
  if (swipeY === null) return;
  const dy = e.clientY - swipeY;
  swipeY = null;
  if (dy < -30) sheetOpen.value = true;
  else if (dy > 30) sheetOpen.value = false;
};

export function TransitOverlay() {
  const s = transitNav.value;
  if (!s) return null;
  const arrived = s.state.phase === 'arrived';
  const leftS = Math.max(0, (new Date(s.it.end).getTime() - s.now) / 1000);
  const fresh = s.alert && s.now - s.alert.at < 90_000 && !arrived;
  const open = sheetOpen.value;
  return (
    <div class="nav-overlay tnav">
      <div class="nav-banner tnav-banner" role="status" aria-live="polite">
        <Banner s={s} />
        {fresh && s.alert && <div class="tnav-alert">{s.alert.text}</div>}
      </div>
      {s.simulate && <div class="nav-preview-badge">תצוגה מקדימה</div>}
      {!userLocation.value && !s.simulate && <div class="nav-wait">ממתין ל-GPS…</div>}
      {/* The recenter button sits on top of the sheet, never over it. */}
      <div class="tnav-dock">
        {!following.value && !arrived && (
          <button class="nav-recenter tnav-recenter" onClick={recenter}>
            <Icon name="navigation" size={20} />
            מרכז מחדש
          </button>
        )}
        <div class={`nav-bottom tnav-bottom ${open ? 'open' : ''}`} onPointerDown={onSwipeStart} onPointerUp={onSwipeEnd} onPointerCancel={() => (swipeY = null)}>
          <button class="tnav-grip" aria-expanded={open} aria-label={open ? 'הסתרת שלבי הנסיעה' : 'כל שלבי הנסיעה'} onClick={() => (sheetOpen.value = !open)}>
            <span aria-hidden="true" />
          </button>
          <button
            class="icon-btn"
            aria-label={s.muted ? 'הפעלת קול' : 'השתקה'}
            onClick={() => {
              transitNav.value = { ...s, muted: !s.muted };
              if (!s.muted && typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
            }}
          >
            <Icon name={s.muted ? 'volume_off' : 'volume_up'} />
          </button>
          <div class="nav-eta">
            <strong class="nav-left">{arrived ? 'הגעתם' : `${mins(leftS)} דק׳`}</strong>
            <span class="muted">הגעה {formatClock(s.it.end, region.value.timeZone)}</span>
          </div>
          <button
            class="btn danger"
            onClick={() => {
              stopTransitNav();
              back();
            }}
          >
            {arrived ? 'סיום' : 'יציאה'}
          </button>
          <Legs s={s} only={open || arrived ? undefined : Math.min(s.state.leg, s.it.legs.length - 1)} />
          {open && <p class="nav-note">הזמנים לפי לוחות הזמנים וזמני אמת כשיש. כדאי לוודא בתחנה.</p>}
        </div>
      </div>
    </div>
  );
}

const started = new WeakSet<object>();

function TransitNavView({ view }: ViewProps<{ itinerary: TransitItinerary; destination?: Place | null; simulate?: boolean }>) {
  if (!transitNav.value && view.props?.itinerary && !started.has(view)) {
    started.add(view);
    queueMicrotask(() => start(view.props!.itinerary, view.props!.destination ?? null, !!view.props!.simulate || /[?&]simulate=1/.test(location.search)));
  }
  return null;
}

export function setupTransitNav(ctx: FeatureContext, opts: { voice: () => boolean; departures?: FetchDepartures; trip?: FetchTrip }) {
  map = ctx.map;
  voiceOn = opts.voice;
  fetchDepartures = opts.departures ?? null;
  fetchTrip = opts.trip ?? null;
  ctx.registerView('transit-nav', TransitNavView);
  ctx.registerSlot('overlay', TransitOverlay, 11);
  ctx.onStyle((m) => {
    setGeoJSON(m, 'tnav-legs', EMPTY);
    setGeoJSON(m, 'tnav-stops', EMPTY);
    setGeoJSON(m, 'tnav-me', EMPTY);
    const done = ['get', 'done'] as never;
    ensureLayer(m, { id: 'tnav-ride-casing', type: 'line', source: 'tnav-legs', filter: ['!', ['get', 'walk']] as never, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 11 } });
    ensureLayer(m, { id: 'tnav-ride', type: 'line', source: 'tnav-legs', filter: ['!', ['get', 'walk']] as never, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'] as never, 'line-width': 8, 'line-opacity': ['case', done, 0.35, 1] as never } });
    ensureLayer(m, { id: 'tnav-walk', type: 'line', source: 'tnav-legs', filter: ['get', 'walk'] as never, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#1a73e8', 'line-width': 6, 'line-dasharray': [0.1, 1.8], 'line-opacity': ['case', done, 0.35, 1] as never } });
    ensureBusPathLayers(m);
    ensureLayer(m, { id: 'tnav-stops', type: 'circle', source: 'tnav-stops', paint: { 'circle-radius': 6, 'circle-color': '#ffffff', 'circle-stroke-color': '#202124', 'circle-stroke-width': 2.5 } });
    ensureLayer(m, { id: 'tnav-stops-label', type: 'symbol', source: 'tnav-stops', layout: { 'text-field': ['get', 'name'], 'text-size': 12, 'text-offset': [0, 1.3], 'text-anchor': 'top' }, paint: { 'text-color': '#202124', 'text-halo-color': '#ffffff', 'text-halo-width': 2 } });
    ensureLayer(m, { id: 'tnav-me', type: 'circle', source: 'tnav-me', paint: { 'circle-radius': 9, 'circle-color': '#1a73e8', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } });
    const s = transitNav.peek();
    if (s) draw(s, here(s) ?? undefined);
  });
  const handUp = (e: { originalEvent?: unknown }) => {
    if (e.originalEvent && transitNav.peek() && following.peek()) following.value = false;
  };
  for (const ev of ['dragstart', 'zoomstart', 'rotatestart'] as const) ctx.map.on(ev, handUp);
  currentView.subscribe((v) => {
    if (v.kind !== 'transit-nav' && transitNav.peek()) stopTransitNav();
  });
}
