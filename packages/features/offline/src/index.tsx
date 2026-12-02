import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  estimateBytes,
  formatBytes,
  geodataRegionAt,
  GLYPH_RANGES,
  isPlacesSource,
  OFFLINE_CACHE,
  offlineTileKey,
  offlineZoom,
  tileCount,
  tilesIn,
  tileUrl,
  type BBox,
  type LngLat,
} from '@nm/core';
import { back, defineFeature, EMPTY, ensureLayer, Icon, load, open, providers, save, setGeoJSON, toast, type ViewProps } from '@nm/core/app';
import { reverseGeocode, tools } from '@nm/tools';

/**
 * Offline maps, like Google's: download the area on the screen (base map tiles, label fonts and, in
 * regions with our own places file, the businesses) so the map works with no connection: abroad,
 * in a tunnel, in the desert. The service worker (apps/web/public/sw.js) answers from this cache.
 */

export interface OfflineArea {
  id: string;
  name: string;
  bbox: BBox;
  maxZ: number;
  tiles: number;
  bytes: number;
  at: number;
  /** Whole files saved with the area (our places PMTiles). */
  files: string[];
}

const areas = signal<OfflineArea[]>(load<OfflineArea[]>('offline:areas', []));
areas.subscribe((v) => save('offline:areas', v));

/** The download in progress. */
const job = signal<{ name: string; done: number; total: number; bytes: number; failed: number } | null>(null);
let abort: AbortController | null = null;
/** Picking an area: the frame on the map follows the view. */
const picking = signal(false);
const pick = signal<{ bbox: BBox; maxZ: number | null; tiles: number; bytes: number; name: string; files: { url: string; bytes: number }[] } | null>(null);
const storage = signal<{ usage: number; quota: number } | null>(null);

let map: MapLibreMap;

/** Tells the service worker a saved file changed (it keeps the last one in memory). */
function swChanged() {
  try {
    navigator.serviceWorker?.controller?.postMessage('offline-changed');
  } catch {
    /* no service worker */
  }
}

const supported = () => typeof caches !== 'undefined' && 'serviceWorker' in navigator;

/** The base map's tile URL template, its TileJSON URL, the glyphs template and the fonts the labels use. */
function basemap(): { template: string; tilejson: string | null; glyphs: string | null; fonts: string[] } | null {
  const style = map.getStyle();
  const want = providers.peek().vectorTiles;
  const id = Object.entries(style.sources ?? {}).find(([, s]) => s.type === 'vector' && 'url' in s && s.url === want)?.[0];
  const src = id ? (map.getSource(id) as unknown as { tiles?: string[] } | undefined) : undefined;
  const template = src?.tiles?.[0];
  if (!template) return null;
  const fonts = new Set<string>();
  for (const l of style.layers ?? []) {
    const f = (l as { layout?: { 'text-font'?: unknown } }).layout?.['text-font'];
    if (Array.isArray(f) && f.every((x) => typeof x === 'string')) fonts.add(f.join(','));
  }
  if (!fonts.size) fonts.add('Noto Sans Regular');
  return { template, tilejson: want || null, glyphs: style.glyphs ?? null, fonts: [...fonts] };
}

/** Our own places file for the region the area is in (Israel), with its size. */
async function placeFiles(bbox: BBox): Promise<{ url: string; bytes: number }[]> {
  const center: LngLat = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
  const r = geodataRegionAt(center);
  if (!r) return [];
  const out: { url: string; bytes: number }[] = [];
  for (const [id, s] of Object.entries(map.getStyle().sources ?? {})) {
    if (!isPlacesSource(id) || !('url' in s) || typeof s.url !== 'string') continue;
    const url = s.url.replace(/^pmtiles:\/\//, '');
    if (!url.includes(`/${r.geodata.id}/places.pmtiles`)) continue;
    let bytes = 50e6;
    try {
      const head = await fetch(url, { method: 'HEAD' });
      bytes = Number(head.headers.get('content-length')) || bytes;
    } catch {
      /* the estimate stays */
    }
    out.push({ url, bytes });
  }
  return out;
}

function viewBBox(): BBox {
  const b = map.getBounds();
  // A little inside the screen edges: the frame shows what will be saved.
  const w = b.getWest(), e = b.getEast(), s = b.getSouth(), n = b.getNorth();
  const dx = (e - w) * 0.06, dy = (n - s) * 0.06;
  return [w + dx, s + dy, e - dx, n - dy];
}

function drawFrame(b: BBox | null) {
  if (!map.getSource('offline-frame')) return;
  setGeoJSON(
    map,
    'offline-frame',
    b
      ? { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]] } }
      : EMPTY,
  );
}

let pickSeq = 0;
async function updatePick() {
  if (!picking.peek()) return;
  const bbox = viewBBox();
  drawFrame(bbox);
  const seq = ++pickSeq;
  const maxZ = offlineZoom(bbox);
  const tiles = maxZ === null ? tileCount(bbox, 0, 10) : tileCount(bbox, 0, maxZ);
  pick.value = { bbox, maxZ, tiles, bytes: maxZ === null ? 0 : estimateBytes(bbox, maxZ), name: pick.peek()?.name ?? '', files: pick.peek()?.files ?? [] };
  const center: LngLat = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
  const [files, place] = await Promise.all([placeFiles(bbox), tools().call(reverseGeocode, { lng: center[0], lat: center[1] }).catch(() => null)]);
  if (seq !== pickSeq || !pick.peek()) return;
  const town = place?.address?.split(',').map((x) => x.trim()).filter(Boolean).pop();
  pick.value = { ...pick.peek()!, files, name: town || place?.name || 'האזור שבחרתי' };
}

async function refreshStorage() {
  try {
    const e = await navigator.storage?.estimate?.();
    if (e?.quota) storage.value = { usage: e.usage ?? 0, quota: e.quota };
  } catch {
    /* no estimate */
  }
}

/** Fetch and file everything for an area, six at a time; already saved tiles are skipped. */
async function download(name: string, bbox: BBox, maxZ: number, files: { url: string; bytes: number }[], replaceId?: string) {
  const bm = basemap();
  if (!bm) return toast('המפה עוד לא נטענה. נסו שוב בעוד רגע.');
  if (job.peek()) return toast('הורדה אחרת עדיין רצה');
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* the browser decides */
  }
  const cache = await caches.open(OFFLINE_CACHE);
  abort = new AbortController();
  const sig = abort.signal;
  const items: { url: string; key: string; whole?: boolean }[] = [];
  for (const [z, x, y] of tilesIn(bbox, 0, maxZ)) {
    const url = tileUrl(bm.template, z, x, y);
    items.push({ url, key: offlineTileKey(url) ?? url });
  }
  if (bm.tilejson) items.push({ url: bm.tilejson, key: bm.tilejson });
  if (bm.glyphs) for (const f of bm.fonts) for (const r of GLYPH_RANGES) {
    // As the browser will ask for it (MapLibre puts the font names in as they are).
    const url = new URL(bm.glyphs.replace('{fontstack}', f).replace('{range}', r), location.href).href;
    items.push({ url, key: url });
  }
  for (const f of files) items.push({ url: f.url, key: f.url, whole: true });
  job.value = { name, done: 0, total: items.length, bytes: 0, failed: 0 };
  let next = 0;
  let bytes = 0;
  let failed = 0;
  const worker = async () => {
    while (next < items.length && !sig.aborted) {
      const it = items[next++];
      try {
        const have = !it.whole && (await cache.match(it.key));
        if (!have) {
          const res = await fetch(it.url, { signal: sig, mode: 'cors' });
          if (!res.ok) throw new Error(String(res.status));
          const blob = await res.blob();
          bytes += blob.size;
          await cache.put(it.key, new Response(blob, { headers: { 'content-type': res.headers.get('content-type') ?? 'application/octet-stream' } }));
        }
      } catch {
        if (sig.aborted) return;
        failed++;
      }
      const j = job.peek();
      if (j) job.value = { ...j, done: j.done + 1, bytes, failed };
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  const cancelled = sig.aborted;
  job.value = null;
  abort = null;
  if (cancelled) {
    toast('ההורדה בוטלה');
    return;
  }
  const area: OfflineArea = {
    id: replaceId ?? `a${Date.now().toString(36)}`,
    name,
    bbox,
    maxZ,
    tiles: tileCount(bbox, 0, maxZ),
    bytes: bytes || estimateBytes(bbox, maxZ),
    at: Date.now(),
    files: files.map((f) => f.url),
  };
  areas.value = [area, ...areas.peek().filter((a) => a.id !== area.id)];
  swChanged();
  void refreshStorage();
  toast(failed > items.length * 0.05 ? `${name} ירד חלקית (${failed} חלקים חסרים). נסו "עדכון" כשהחיבור טוב יותר.` : `${name} זמין עכשיו גם בלי אינטרנט`, undefined, 6000);
}

/** Removes an area's tiles, except those another saved area still needs. */
async function removeArea(a: OfflineArea) {
  areas.value = areas.peek().filter((x) => x.id !== a.id);
  try {
    const cache = await caches.open(OFFLINE_CACHE);
    const bm = basemap();
    const keep = new Set<string>();
    for (const o of areas.peek()) for (const [z, x, y] of tilesIn(o.bbox, 0, o.maxZ)) keep.add(`${z}/${x}/${y}`);
    for (const [z, x, y] of tilesIn(a.bbox, 0, a.maxZ)) if (!keep.has(`${z}/${x}/${y}`)) await cache.delete(`https://offline.invalid/omt/${z}/${x}/${y}`);
    const stillUsed = new Set(areas.peek().flatMap((o) => o.files));
    for (const f of a.files) if (!stillUsed.has(f)) await cache.delete(f);
    // Nothing left: fonts and the tile index go too.
    if (!areas.peek().length && bm) await caches.delete(OFFLINE_CACHE);
  } catch {
    /* storage gone already */
  }
  swChanged();
  void refreshStorage();
  toast(`${a.name} נמחק מהמכשיר`);
}

function startPick() {
  picking.value = true;
  pick.value = null;
  void updatePick();
}

function stopPick() {
  picking.value = false;
  pick.value = null;
  drawFrame(null);
}

function detail(z: number): string {
  return z >= 14 ? 'כל הרחובות והשמות' : z >= 13 ? 'רחובות ראשיים, ערים וכבישים' : 'ערים וכבישים ראשיים';
}

function ago(at: number): string {
  const d = Math.round((Date.now() - at) / 86400_000);
  return d < 1 ? 'היום' : d === 1 ? 'אתמול' : `לפני ${d} ימים`;
}

function OfflineView(_: ViewProps) {
  useEffect(() => {
    void refreshStorage();
    return () => stopPick();
  }, []);
  const j = job.value;
  const p = pick.value;
  const st = storage.value;
  return (
    <div class="view offline-view">
      <header class="view-header">
        <button class="icon-btn" aria-label="חזרה" onClick={back}>
          <Icon name="arrow_back" />
        </button>
        <h2>מפות אופליין</h2>
      </header>
      {!supported() ? (
        <p class="note warn small">הדפדפן הזה לא שומר מפות לשימוש בלי אינטרנט. נסו בכרום או בספארי מעודכנים.</p>
      ) : (
        <>
          <p class="muted small">
            מורידים אזור, והמפה שלו עובדת גם בלי אינטרנט: רחובות, שמות{' '}
            {geodataRegionAt(map.getCenter().toArray() as LngLat) ? 'ועסקים' : ''}. ניווט שכבר התחיל ממשיך גם בלי קליטה; חיפוש וחישוב מסלול חדש צריכים חיבור.
          </p>
          {j ? (
            <section class="offline-job" aria-live="polite">
              <strong>מוריד את {j.name}…</strong>
              <progress max={j.total} value={j.done} aria-label="התקדמות ההורדה" />
              <span class="muted small">
                {Math.round((j.done / Math.max(1, j.total)) * 100)}% · {formatBytes(j.bytes)} · השאירו את האפליקציה פתוחה עד הסוף
              </span>
              <button class="btn" onClick={() => abort?.abort()}>
                ביטול
              </button>
            </section>
          ) : picking.value ? (
            <section class="offline-pick">
              <p class="small">הזיזו והגדילו את המפה כך שהאזור שתרצו יהיה בתוך המסגרת.</p>
              {p &&
                (p.maxZ === null ? (
                  <p class="note warn small">האזור גדול מדי. התקרבו קצת (עד בערך מדינה בגודל ישראל).</p>
                ) : (
                  <div class="offline-pick-info">
                    <strong>{p.name || '…'}</strong>
                    <span class="muted small">
                      בערך {formatBytes(p.bytes + p.files.reduce((s, f) => s + f.bytes, 0))} · {detail(p.maxZ)}
                      {p.files.length ? ' · כולל עסקים' : ''}
                    </span>
                  </div>
                ))}
              <div class="row-actions">
                <button class="btn primary" disabled={!p || p.maxZ === null} onClick={() => p && p.maxZ !== null && (stopPick(), void download(p.name || 'האזור שבחרתי', p.bbox, p.maxZ, p.files))}>
                  <Icon name="download" size={20} /> הורדה
                </button>
                <button class="btn" onClick={stopPick}>
                  ביטול
                </button>
              </div>
            </section>
          ) : (
            <button class="btn primary big offline-new" onClick={startPick}>
              <Icon name="download_for_offline" size={20} /> הורדת אזור מהמפה
            </button>
          )}
          <h3 class="section-title">האזורים שלי</h3>
          {!areas.value.length ? (
            <p class="muted small">עוד לא הורדתם אזורים.</p>
          ) : (
            <ul class="list offline-list">
              {areas.value.map((a) => (
                <li key={a.id} class="list-item offline-area">
                  <Icon name="offline_pin" />
                  <span class="li-body">
                    <span class="li-title">{a.name}</span>
                    <span class="li-sub">
                      {formatBytes(a.bytes)} · עודכן {ago(a.at)}
                    </span>
                  </span>
                  <button
                    class="icon-btn small"
                    aria-label={`הצגת ${a.name} במפה`}
                    onClick={() => map.fitBounds([[a.bbox[0], a.bbox[1]], [a.bbox[2], a.bbox[3]]], { padding: 30, duration: 600 })}
                  >
                    <Icon name="map" size={20} />
                  </button>
                  <button class="icon-btn small" aria-label={`עדכון ${a.name}`} disabled={!!j} onClick={() => void placeFiles(a.bbox).then((f) => download(a.name, a.bbox, a.maxZ, f, a.id))}>
                    <Icon name="refresh" size={20} />
                  </button>
                  <button class="icon-btn small" aria-label={`מחיקת ${a.name}`} disabled={!!j} onClick={() => void removeArea(a)}>
                    <Icon name="delete" size={20} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {st && (
            <p class="muted tiny offline-storage">
              <Icon name="storage" size={14} /> בשימוש {formatBytes(st.usage)} מתוך {formatBytes(st.quota)} שהדפדפן מקצה לאתר
            </p>
          )}
        </>
      )}
    </div>
  );
}

export default defineFeature({
  id: 'offline',
  title: 'מפות אופליין',
  description: 'הורדת אזורים מהמפה לשימוש בלי אינטרנט.',
  enabledByDefault: true,
  setup(ctx) {
    map = ctx.map;
    ctx.registerView('offline', OfflineView);
    ctx.registerMenuItem({ id: 'offline', label: 'מפות אופליין', icon: 'download_for_offline', order: 45, run: () => open({ kind: 'offline', props: { url: { panel: 'offline' } } }) });
    ctx.onStyle((m) => {
      setGeoJSON(m, 'offline-frame', EMPTY);
      ensureLayer(m, { id: 'offline-frame-fill', type: 'fill', source: 'offline-frame', paint: { 'fill-color': '#1a73e8', 'fill-opacity': 0.06 } });
      ensureLayer(m, { id: 'offline-frame', type: 'line', source: 'offline-frame', paint: { 'line-color': '#1a73e8', 'line-width': 3, 'line-dasharray': [2, 1] } });
      if (picking.peek()) drawFrame(pick.peek()?.bbox ?? null);
    });
    ctx.map.on('moveend', () => void updatePick());
    if (ctx.initialUrl.panel === 'offline') setTimeout(() => open({ kind: 'offline', props: { url: { panel: 'offline' } } }), 0);
  },
});
