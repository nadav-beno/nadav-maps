import type { BBox } from './types.ts';

/**
 * Offline maps (Google's "download an area"): which map tiles cover an area, how many there are
 * and roughly how big, and the cache key the service worker files them under. Pure helpers; the
 * download screen is the `offline` feature and the serving is apps/web/public/sw.js.
 */

/** The cache the downloaded areas live in (the service worker keeps it across updates). */
export const OFFLINE_CACHE = 'offline-maps-v1';

/** Tile x/y range covering a box at zoom z (Web Mercator, like every web map). */
export function tileRange(bbox: BBox, z: number): { x0: number; x1: number; y0: number; y1: number } {
  const n = 2 ** z;
  const lat = (v: number) => Math.max(-85.0511, Math.min(85.0511, v));
  const x = (lng: number) => Math.min(n - 1, Math.max(0, Math.floor(((lng + 180) / 360) * n)));
  const y = (la: number) => {
    const r = (lat(la) * Math.PI) / 180;
    return Math.min(n - 1, Math.max(0, Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)));
  };
  return { x0: x(bbox[0]), x1: x(bbox[2]), y0: y(bbox[3]), y1: y(bbox[1]) };
}

export function tileCount(bbox: BBox, minZ: number, maxZ: number): number {
  let total = 0;
  for (let z = minZ; z <= maxZ; z++) {
    const r = tileRange(bbox, z);
    total += (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
  }
  return total;
}

/** Every tile [z, x, y] covering the box from minZ to maxZ. */
export function* tilesIn(bbox: BBox, minZ: number, maxZ: number): Generator<[number, number, number]> {
  for (let z = minZ; z <= maxZ; z++) {
    const r = tileRange(bbox, z);
    for (let x = r.x0; x <= r.x1; x++) for (let y = r.y0; y <= r.y1; y++) yield [z, x, y];
  }
}

/** Most tiles one area may take (~ 300 MB of vector tiles at the most). */
export const MAX_AREA_TILES = 8000;
/** The base map's vector tiles stop at 14; the map draws closer zooms from them. */
export const OFFLINE_MAX_ZOOM = 14;

/**
 * The deepest zoom an area can be saved at within the tile budget: a city gets street level (14),
 * a whole country gets roads and towns (12 or so). Null = too big even at zoom 10.
 */
export function offlineZoom(bbox: BBox, budget = MAX_AREA_TILES): number | null {
  for (let z = OFFLINE_MAX_ZOOM; z >= 10; z--) if (tileCount(bbox, 0, z) <= budget) return z;
  return null;
}

/** Average bytes per vector tile, by how deep it is (measured on OpenFreeMap over Israel). */
export function estimateBytes(bbox: BBox, maxZ: number): number {
  let bytes = 0;
  for (let z = 0; z <= maxZ; z++) bytes += tileCount(bbox, z, z) * (z >= 13 ? 38_000 : z >= 10 ? 55_000 : 70_000);
  return bytes;
}

/** "{z}/{x}/{y}" in a tile URL template, filled in. */
export function tileUrl(template: string, z: number, x: number, y: number): string {
  return template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

/**
 * The key a base map tile is cached under, without the tile set's version, so a tile saved last
 * month still answers after the provider publishes a new planet version
 * (https://tiles.openfreemap.org/planet/20251001_001001_pt/14/9786/6636.pbf -> …/omt/14/9786/6636).
 * Null = not a tile URL.
 */
export function offlineTileKey(url: string): string | null {
  const m = /\/(\d{1,2})\/(\d+)\/(\d+)\.(pbf|mvt)(\?|$)/.exec(url);
  return m ? `https://offline.invalid/omt/${m[1]}/${m[2]}/${m[3]}` : null;
}

/** Unicode ranges (of 256) the labels need: Latin, Hebrew, Arabic, punctuation, Hebrew presentation forms. */
export const GLYPH_RANGES = ['0-255', '256-511', '1280-1535', '1536-1791', '8192-8447', '64256-64511'];

/** A friendly size: "12 MB", "1.4 GB". */
export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${Math.max(1, Math.round(n / 1e6))} MB`;
  return `${Math.max(1, Math.round(n / 1e3))} KB`;
}
