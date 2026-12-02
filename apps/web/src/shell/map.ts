import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { effect, signal } from '@preact/signals';
import { REGIONS, regionAt, satelliteTileSize as satelliteTileSizeFor, type BBox, type ProviderConfig, type UrlState } from '@nm/core';
import mlcontour from 'maplibre-contour';
import { basemapOffline, isDark, load, mapLayers, mapType, region, save, toast, worldUrl } from '@nm/core/app';
import { dispatchClick, dispatchLongPress, runStyleHooks } from './registry.ts';
import { addBasemapImages, addMissingImage } from './basemap/images.ts';
import { buildStyle } from './basemap/style.ts';
import { archiveExists, placesSourceUrl } from './basemap/places-source.ts';
import { setupOfflineWorld } from './basemap/offline.ts';

// MapLibre 6 ships its web worker as a separate file; let Vite serve it.
maplibregl.setWorkerUrl(workerUrl);

/** Contour lines for the terrain map type, computed in the browser from the elevation tiles. */
function contourTiles(terrain: string): string {
  if (!terrain) return '';
  const dem = new mlcontour.DemSource({ url: terrain, encoding: 'terrarium', maxzoom: 13, worker: true });
  dem.setupMaplibre(maplibregl as never);
  return dem.contourProtocolUrl({
    thresholds: { 10: [100, 500], 12: [50, 250], 13: [20, 100], 15: [10, 50] },
    contourLayer: 'contours',
    elevationKey: 'ele',
    levelKey: 'level',
  });
}

/**
 * Our own places tiles (scripts/places) for regions with geodata, once we know the file exists.
 * The last answer is remembered so the map starts with the right sources (no restyle on launch).
 */
function localPlaces(cfg: ProviderConfig) {
  const all = cfg.geodataUrl
    ? REGIONS.filter((r) => r.geodata && r.bbox).map((r) => ({ region: r.geodata!.id, file: new URL(`${cfg.geodataUrl}${r.geodata!.id}/places.pmtiles`, location.href).href, bbox: r.bbox as BBox }))
    : [];
  const known = signal<string[]>(load<string[]>('places:local', []).filter((id) => all.some((r) => r.region === id)));
  void Promise.all(all.map(async (r) => ((await archiveExists(r.file)) ? r.region : null))).then((found) => {
    const ids = found.filter((x): x is string => !!x);
    save('places:local', ids);
    if (ids.join() !== known.peek().join()) known.value = ids;
  });
  return () => all.filter((r) => known.value.includes(r.region)).map((r) => ({ region: r.region, url: placesSourceUrl(r.file), bbox: r.bbox }));
}

export function createMap(container: HTMLElement, cfg: ProviderConfig, initial: UrlState): maplibregl.Map {
  const r = initial.view ? regionAt(initial.view.center) : region.value;
  const theme = () => (isDark.value ? 'dark' : 'light');
  // Satellite always uses the dark-palette images (light labels over the photo); bright is always light.
  const imageThemeOf = (): 'light' | 'dark' => (mapType.value === 'satellite' ? 'dark' : mapType.value === 'bright' ? 'light' : theme());
  const contours = contourTiles(cfg.terrain);
  const satelliteTileSize = satelliteTileSizeFor(globalThis.devicePixelRatio || 1);
  const sources = { ...cfg, places: placesSourceUrl(cfg.places), contours, satelliteTileSize };
  const local = localPlaces(cfg);
  const style = () => {
    const l = mapLayers.value;
    return buildStyle(theme(), { ...sources, localPlaces: local() }, 'he', { mapType: mapType.value, buildings3d: l.buildings3d, transit: l.transit, bike: l.bike });
  };
  const map = new maplibregl.Map({
    container,
    style: style(),
    center: initial.view?.center ?? r.center,
    zoom: initial.view?.zoom ?? r.zoom,
    bearing: initial.view?.bearing ?? 0,
    pitch: initial.view?.pitch ?? 0,
    attributionControl: { compact: true },
    maxPitch: 70,
    // We draw our own controls; MapLibre's keyboard handler stays on for + and - keys.
    cooperativeGestures: false,
    fadeDuration: 150,
    locale: {
      'NavigationControl.ZoomIn': 'התקרבות',
      'NavigationControl.ZoomOut': 'התרחקות',
      'NavigationControl.ResetBearing': 'צפון למעלה',
      'GeolocateControl.FindMyLocation': 'המיקום שלי',
      'AttributionControl.ToggleAttribution': 'קרדיטים',
    },
  });
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
  // Credits start folded behind the (i) button so they don't cover the map on phones.
  const fold = () => container.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show');
  map.once('load', fold);
  map.once('idle', fold);
  // MapLibre re-opens them when a new source brings new credits (e.g. switching map type).
  map.on('styledata', () => setTimeout(fold, 0));
  // If the base map can't load (offline, server down), say so and offer a retry.
  // Only the tile index (TileJSON) failing means no map at all; single tiles failing is routine.
  const tileIndex = new RegExp(`${cfg.vectorTiles.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![/\\w])`);
  let shownOffline = false;
  const retry = () => {
    shownOffline = false;
    map.setStyle(style(), { diff: false });
  };
  // Tiles failing (no network on a plane) switch on the bundled world map underneath.
  let tileFailures = 0;
  const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
  basemapOffline.value = !online();
  map.on('error', (e) => {
    const msg = String((e.error as Error | undefined)?.message ?? '');
    if (tileIndex.test(msg)) {
      basemapOffline.value = true;
      if (!shownOffline) {
        shownOffline = true;
        toast('אין חיבור למפה. מוצגת מפת עולם בסיסית.', { label: 'ניסיון חוזר', run: retry }, 15000);
      }
    } else if ((e as { sourceId?: string }).sourceId === 'omt' && ++tileFailures >= 2) basemapOffline.value = true;
  });
  map.on('sourcedata', (e) => {
    if (e.sourceId === 'omt' && e.tile && online()) {
      tileFailures = 0;
      basemapOffline.value = false;
    }
  });
  addEventListener('offline', () => (basemapOffline.value = true));
  addEventListener('online', () => {
    tileFailures = 0;
    basemapOffline.value = false;
    if (shownOffline) retry();
  });
  worldUrl.value = `${import.meta.env.BASE_URL}offline/world-1.json`;
  const addWorld = setupOfflineWorld(map, imageThemeOf);
  map.on('style.load', () => {
    addBasemapImages(map, imageTheme());
    addWorld(map);
    runStyleHooks(map);
  });
  const imageTheme = imageThemeOf;
  map.on('styleimagemissing', (e) => addMissingImage(map, imageTheme(), e.id));

  // Theme switch = new base style; features re-add their layers in their style hooks.
  let first = true;
  effect(() => {
    const next = style();
    if (first) {
      first = false;
      return;
    }
    // A full reload (no diff) so 'style.load' fires and features re-add their layers.
    map.setStyle(next, { diff: false });
  });

  map.on('moveend', () => {
    const c = map.getCenter();
    const r2 = regionAt([c.lng, c.lat]);
    if (r2.id !== region.value.id) region.value = r2;
  });

  // Click: pass rendered features under the pointer to features, highest priority first.
  map.on('click', (e) => {
    const pad = 6;
    const features = map.queryRenderedFeatures([
      [e.point.x - pad, e.point.y - pad],
      [e.point.x + pad, e.point.y + pad],
    ]);
    dispatchClick(e, features);
  });

  // Long press (touch) / right click (mouse) drops a pin.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start: { x: number; y: number } | undefined;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  map.on('touchstart', (e) => {
    if (e.originalEvent.touches.length !== 1) return cancel();
    start = { x: e.point.x, y: e.point.y };
    const ll = e.lngLat;
    timer = setTimeout(() => dispatchLongPress({ lng: ll.lng, lat: ll.lat }), 550);
  });
  map.on('touchmove', (e) => {
    if (start && Math.hypot(e.point.x - start.x, e.point.y - start.y) > 10) cancel();
  });
  map.on('touchend', cancel);
  map.on('touchcancel', cancel);
  map.on('movestart', cancel);
  map.on('contextmenu', (e) => dispatchLongPress({ lng: e.lngLat.lng, lat: e.lngLat.lat }));

  return map;
}
