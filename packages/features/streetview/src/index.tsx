import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { bestStreetImage, formatDistance, mapillaryTiles, type LngLat, type Place, type StreetImage } from '@nm/core';
import { back, defineFeature, EMPTY, ensureLayer, Icon, load, open, providers, registerLayerSection, save, setGeoJSON, units, type ViewProps } from '@nm/core/app';
import { streetImagery, tools } from '@nm/tools';

/**
 * Street-level photos ("תמונות רחוב"), our answer to Street View: Mapillary's open photos (CC BY-SA),
 * taken by people driving and walking with a camera. A coverage layer (green lines where there are
 * photos), the best photo of a place on its card, and a 360° viewer you can walk along the street in.
 * Needs a Mapillary client token (VITE_MAPILLARY_TOKEN); without one nothing shows.
 */

const hasToken = () => !!providers.peek().mapillaryToken;

/** The coverage layer, remembered on the device. */
const layerOn = signal<boolean>(load<boolean>('streetview:layer', false));
layerOn.subscribe((v) => save('streetview:layer', v));

/** Where the viewer is (shown as a pin with the direction on the map). */
const viewerAt = signal<{ at: LngLat; bearing: number } | null>(null);

const GREEN = '#05cb63';
const LAYERS = ['mly-overview', 'mly-seq', 'mly-img'];
let map: MapLibreMap;

function drawCoverage(m: MapLibreMap) {
  const token = providers.peek().mapillaryToken;
  const on = layerOn.peek() && !!token;
  if (!on) {
    for (const id of LAYERS) if (m.getLayer(id)) m.removeLayer(id);
    if (m.getSource('mly')) m.removeSource('mly');
    return;
  }
  if (!m.getSource('mly'))
    m.addSource('mly', { type: 'vector', tiles: [mapillaryTiles(token)], minzoom: 0, maxzoom: 14, attribution: '<a href="https://www.mapillary.com" target="_blank" rel="noopener">© Mapillary</a>' });
  ensureLayer(m, { id: 'mly-overview', type: 'circle', source: 'mly', 'source-layer': 'overview', maxzoom: 6, paint: { 'circle-radius': 2, 'circle-color': GREEN, 'circle-opacity': 0.6 } });
  ensureLayer(m, {
    id: 'mly-seq',
    type: 'line',
    source: 'mly',
    'source-layer': 'sequence',
    minzoom: 6,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': GREEN, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1, 14, 3, 18, 6], 'line-opacity': 0.75 },
  });
  ensureLayer(m, {
    id: 'mly-img',
    type: 'circle',
    source: 'mly',
    'source-layer': 'image',
    minzoom: 15,
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 2.5, 19, 6], 'circle-color': GREEN, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1 },
  });
}

function drawViewerPin(m: MapLibreMap) {
  if (!m.getSource('street-pin')) return;
  const v = viewerAt.peek();
  setGeoJSON(m, 'street-pin', v ? { type: 'Feature', properties: { bearing: v.bearing }, geometry: { type: 'Point', coordinates: v.at } } : EMPTY);
}

function openStreet(image: string | null, at: LngLat) {
  open({ kind: 'street', props: { image, at, url: { panel: 'street', at } } });
}

// ---------- the layers sheet ----------

function StreetLayerSection() {
  if (!providers.value.mapillaryToken) return null;
  return (
    <>
      <h3 class="section-title">תמונות רחוב</h3>
      <div class="layer-grid">
        <button class="layer-opt" aria-pressed={layerOn.value} onClick={() => (layerOn.value = !layerOn.peek())}>
          <span class="layer-thumb street-thumb">
            <Icon name="streetview" size={22} />
          </span>
          תמונות רחוב
        </button>
      </div>
      {layerOn.value && <p class="muted small">הקווים הירוקים הם רחובות שצולמו. הקישו עליהם כדי להיכנס לתמונה.</p>}
    </>
  );
}

// ---------- the place card ----------

const cache = new Map<string, StreetImage | null>();

function when(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
}

function StreetSection({ place }: { place: Place }) {
  const [best, setBest] = useState<StreetImage | null | undefined>(cache.get(place.id));
  const token = providers.value.mapillaryToken;
  useEffect(() => {
    if (!token) return;
    if (cache.has(place.id)) return setBest(cache.get(place.id));
    let live = true;
    setBest(undefined);
    tools()
      .call(streetImagery, { lng: place.lng, lat: place.lat, radius: 60, limit: 12 })
      .then((list) => bestStreetImage(list, [place.lng, place.lat]))
      .catch(() => null)
      .then((b) => {
        cache.set(place.id, b);
        if (live) setBest(b);
      });
    return () => {
      live = false;
    };
  }, [place.id, token]);
  if (!token || !best) return null;
  return (
    <section class="place-section street-section" aria-label="תמונות רחוב">
      <button class="street-card" onClick={() => openStreet(best.id, [place.lng, place.lat])}>
        <img src={best.largeUrl ?? best.thumbUrl} alt={`תמונת רחוב ליד ${place.name}`} loading="lazy" referrerpolicy="no-referrer" />
        <span class="street-card-label">
          <Icon name={best.pano ? '360' : 'streetview'} size={18} />
          תמונות רחוב
          {best.capturedAt && <span class="tiny">· {when(best.capturedAt)}</span>}
        </span>
        <span class="street-credit tiny">© Mapillary{best.creator ? ` · ${best.creator}` : ''}</span>
      </button>
    </section>
  );
}

// ---------- the viewer ----------

interface StreetProps {
  image: string | null;
  at: LngLat;
}

type MlyViewer = {
  remove(): void;
  moveTo(id: string): Promise<unknown>;
  on(ev: string, fn: (e: { image?: { id: string; lngLat: { lng: number; lat: number }; capturedAt: number; compassAngle?: number; creatorUsername?: string } }) => void): void;
  getBearing(): Promise<number>;
};

const status = signal<{ loading: boolean; error?: string; capturedAt?: number; creator?: string; distanceM?: number }>({ loading: true });

function StreetView({ view }: ViewProps<StreetProps>) {
  const box = useRef<HTMLDivElement>(null);
  const props = view.props;
  useEffect(() => {
    const token = providers.peek().mapillaryToken;
    if (!box.current || !props) return;
    if (!token) {
      status.value = { loading: false, error: 'תמונות רחוב לא הוגדרו באתר הזה.' };
      return;
    }
    let viewer: MlyViewer | null = null;
    let alive = true;
    status.value = { loading: true };
    (async () => {
      let id = props.image;
      let dist: number | undefined;
      if (!id) {
        const list = await tools().call(streetImagery, { lng: props.at[0], lat: props.at[1], radius: 150, limit: 10 }).catch(() => []);
        const best = bestStreetImage(list, props.at);
        id = best?.id ?? null;
        dist = best?.distanceM;
      }
      if (!alive) return;
      if (!id) {
        status.value = { loading: false, error: 'אין כאן תמונות רחוב. נסו מקום אחר על אחד הקווים הירוקים.' };
        return;
      }
      const [{ Viewer }] = await Promise.all([import('mapillary-js'), import('mapillary-js/dist/mapillary.css')]);
      if (!alive || !box.current) return;
      viewer = new Viewer({ accessToken: token, container: box.current, imageId: id, component: { cover: false } }) as unknown as MlyViewer;
      viewer.on('image', (e) => {
        const im = e.image;
        if (!im) return;
        const at: LngLat = [im.lngLat.lng, im.lngLat.lat];
        viewerAt.value = { at, bearing: im.compassAngle ?? 0 };
        status.value = { loading: false, capturedAt: im.capturedAt, creator: im.creatorUsername, distanceM: dist };
        dist = undefined;
        map?.easeTo({ center: at, duration: 400 });
      });
      viewer.on('bearing', () => {
        void viewer?.getBearing().then((b) => {
          const v = viewerAt.peek();
          if (v) viewerAt.value = { ...v, bearing: b };
        });
      });
    })().catch(() => {
      if (alive) status.value = { loading: false, error: 'לא הצלחנו לטעון את תמונות הרחוב. בדקו את החיבור ונסו שוב.' };
    });
    return () => {
      alive = false;
      viewer?.remove();
      viewerAt.value = null;
    };
  }, [props?.at?.[0], props?.at?.[1]]);
  const st = status.value;
  return (
    <div class="street-view" role="dialog" aria-label="תמונות רחוב">
      <div class="street-canvas" ref={box} />
      {st.loading && !st.error && (
        <div class="street-msg">
          <span class="spinner" />
        </div>
      )}
      {st.error && (
        <div class="street-msg">
          <Icon name="streetview" size={36} />
          <p>{st.error}</p>
        </div>
      )}
      <button class="icon-btn street-close" aria-label="סגירה" onClick={back}>
        <Icon name="close" />
      </button>
      <div class="street-info small">
        {st.capturedAt && <span>צולם ב{when(new Date(st.capturedAt).toISOString())}</span>}
        {st.distanceM !== undefined && st.distanceM > 15 && <span>התמונה הקרובה ביותר, במרחק {formatDistance(st.distanceM, units.value)}</span>}
        <span>
          <a href="https://www.mapillary.com" target="_blank" rel="noopener">
            © Mapillary
          </a>
          {st.creator ? ` · ${st.creator}` : ''} · CC BY-SA
        </span>
      </div>
    </div>
  );
}

export default defineFeature({
  id: 'streetview',
  title: 'תמונות רחוב',
  description: 'תמונות מגובה הרחוב (Mapillary) על המפה ובכרטיס המקום, עם צפייה ב-360°.',
  enabledByDefault: true,
  setup(ctx) {
    map = ctx.map;
    ctx.registerView('street', StreetView, { hideTop: true });
    registerLayerSection({ id: 'streetview', order: 20, Component: StreetLayerSection });
    ctx.registerPlaceSection({ id: 'streetview', order: 15, Component: StreetSection });
    ctx.onStyle((m) => {
      drawCoverage(m);
      setGeoJSON(m, 'street-pin', EMPTY);
      ensureLayer(m, { id: 'street-pin-cone', type: 'symbol', source: 'street-pin', layout: { 'text-field': '▲', 'text-size': 22, 'text-rotate': ['get', 'bearing'], 'text-rotation-alignment': 'map', 'text-allow-overlap': true, 'text-offset': [0, -0.9] }, paint: { 'text-color': GREEN, 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 } });
      ensureLayer(m, { id: 'street-pin', type: 'circle', source: 'street-pin', paint: { 'circle-radius': 7, 'circle-color': GREEN, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } });
      drawViewerPin(m);
    });
    layerOn.subscribe(() => drawCoverage(ctx.map));
    providers.subscribe(() => drawCoverage(ctx.map));
    viewerAt.subscribe(() => drawViewerPin(ctx.map));
    // A tap on a green line or dot opens the photo there.
    ctx.onMapClick((e) => {
      if (!layerOn.peek() || !hasToken()) return;
      // Lines are thin: look a few pixels around the tap.
      const { x, y } = e.point;
      const layers = LAYERS.filter((id) => ctx.map.getLayer(id));
      const [f] = layers.length ? ctx.map.queryRenderedFeatures([[x - 10, y - 10], [x + 10, y + 10]], { layers }) : [];
      if (!f) return;
      const p = f.properties as { id?: number | string; image_id?: number | string };
      const id = f.layer.id === 'mly-img' ? p.id : p.image_id;
      openStreet(id !== undefined ? String(id) : null, [e.lngLat.lng, e.lngLat.lat]);
      return true;
    }, 60);
    const u = ctx.initialUrl;
    if (u.panel === 'street' && u.at) setTimeout(() => openStreet(null, u.at!), 0);
  },
});
