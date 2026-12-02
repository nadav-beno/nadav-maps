import { computed, signal } from '@preact/signals';
import { DEFAULT_REGION, type Region } from '../region.ts';
import type { Place } from '../types.ts';
import type { Units } from '../format.ts';
import { DEFAULT_PROVIDERS, type ProviderConfig } from '../config.ts';
import { load, save } from './storage.ts';
import { isNight } from '../nav.ts';

/** A screen in the side panel / bottom sheet. Features register a component per `kind`. */
export interface View {
  kind: string;
  props?: Record<string, unknown>;
}

export type SheetSize = 'peek' | 'half' | 'full';
/** 'sun': light by day, dark from sunset to sunrise where you are; 'system': follow the phone. */
export type ThemePref = 'sun' | 'system' | 'light' | 'dark';

export interface UserLocation {
  lng: number;
  lat: number;
  accuracy: number;
  heading?: number | null;
  speed?: number | null;
  timestamp: number;
}

const systemDark =
  typeof matchMedia === 'function' ? signal(matchMedia('(prefers-color-scheme: dark)').matches) : signal(false);
if (typeof matchMedia === 'function') {
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => (systemDark.value = e.matches));
}

/**
 * Until 2026-12 "אוטומטי" meant following the phone ('system'). It now means day/night by the
 * sun, so a stored 'system' from before that (no 'theme2' marker) moves to 'sun' once.
 */
function initialTheme(): ThemePref {
  const stored = load<ThemePref | null>('theme', null);
  if (!load('theme2', false)) {
    save('theme2', true);
    if (stored === null || stored === 'system') return 'sun';
  }
  return stored ?? 'sun';
}
export const theme = signal<ThemePref>(initialTheme());
theme.subscribe((v) => save('theme', v));
/** Set by navigation at night (auto night mode) to darken the map whatever the theme. */
export const forceDark = signal(false);

/** Ticks every minute so the day/night theme follows the clock. */
const minute = signal(Date.now());
if (typeof setInterval === 'function') setInterval(() => (minute.value = Date.now()), 60_000);
/** Night where you are (your location, else the region's centre): sun more than 2° below the horizon. */
export const nightNow = computed(() => {
  const at = new Date(minute.value);
  const u = userLocation.value;
  const [lng, lat] = u ? [u.lng, u.lat] : region.value.center;
  return isNight(lng, lat, at);
});
export const isDark = computed(() => {
  if (forceDark.value) return true;
  const t = theme.value;
  return t === 'sun' ? nightNow.value : t === 'system' ? systemDark.value : t === 'dark';
});

/**
 * Incognito: while on, nothing the user does is remembered on the device (search history,
 * recent places and routes, timeline). Saved lists still work when asked for explicitly.
 */
export const incognito = signal<boolean>(load('incognito', false));
incognito.subscribe((v) => save('incognito', v));

export const unitsPref = signal<Units | 'auto'>(load<Units | 'auto'>('units', 'auto'));
unitsPref.subscribe((v) => save('units', v));

/** Base map look, chosen in the layers sheet. */
export type MapTypePref = 'default' | 'bright' | 'satellite' | 'terrain';
export const mapType = signal<MapTypePref>(load<MapTypePref>('mapType', 'default'));
mapType.subscribe((v) => save('mapType', v));
export interface MapLayers {
  transit: boolean;
  bike: boolean;
  buildings3d: boolean;
}
/**
 * Until 2026-12 live vehicles came with the transit layer, and turning live transit on also turned
 * that layer on for good, so for many it never went off. Start everyone once with it off.
 */
function loadMapLayers(): Partial<MapLayers> {
  const saved = load<Partial<MapLayers>>('mapLayers', {});
  if (load('mapLayersV2', false)) return saved;
  save('mapLayersV2', true);
  return { ...saved, transit: false };
}
export const mapLayers = signal<MapLayers>({ transit: false, bike: false, buildings3d: true, ...loadMapLayers() });
mapLayers.subscribe((v) => save('mapLayers', v));
/**
 * Live buses and trains on the map. Off at every launch: on only when asked for (menu, layers
 * sheet, or "where is this bus now" on a stop), and off again from the map button. Navigation
 * draws your own bus itself, whatever this says.
 */
export const liveTransit = signal(false);

/** Region under the map center, updated by the shell. */
export const region = signal<Region>(DEFAULT_REGION);
/** Data provider URLs in use (set by the shell from env). */
export const providers = signal<ProviderConfig>(DEFAULT_PROVIDERS);
export const units = computed<Units>(() => (unitsPref.value === 'auto' ? region.value.units : unitsPref.value));

/** View stack: the last entry is what the panel shows. Empty = home. */
export const viewStack = signal<View[]>([]);
export const currentView = computed<View>(() => viewStack.value[viewStack.value.length - 1] ?? { kind: 'home' });

export const sheet = signal<SheetSize>('peek');
export const selectedPlace = signal<Place | null>(null);
export const userLocation = signal<UserLocation | null>(null);
/** True while a route preview drives `userLocation` (not where the user really is). */
export const simulatingLocation = signal(false);
export const toastMessage = signal<{ text: string; action?: { label: string; run: () => void } } | null>(null);
/** Inside another site's iframe (?embed=1): the shell shows only the map and the card. */
export const embedded = signal(false);
/** Full-screen modes (navigation) hide the regular chrome. */
export const immersive = signal(false);
/** True while navigation draws its own arrow for the user; the location feature hides its dot. */
export const hideLocationDot = signal(false);
/**
 * Which way the phone points (degrees from north, smoothed), set by the location feature from
 * the compass; null without a compass or before motion access. `accuracy` in degrees when known.
 */
export const compassHeading = signal<{ heading: number; accuracy: number | null } | null>(null);

/** Bumped when a feature needs the user's location; the location feature starts GPS. */
export const locationRequests = signal(0);
/** Why the last location request failed (set by the location feature), so screens can say so. */
export const locationError = signal<'denied' | 'unavailable' | 'timeout' | null>(null);

/**
 * Offline world map (bundled countries and cities). The shell sets `basemapOffline` when the
 * vector tiles can't load; a feature sets `offlineMapOnly` to show the world map instead of
 * the normal one (flight mode). Either one shows it.
 */
export const basemapOffline = signal(false);
export const offlineMapOnly = signal(false);
