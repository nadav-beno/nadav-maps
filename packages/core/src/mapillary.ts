import { distance } from './geo.ts';
import type { BBox, LngLat } from './types.ts';

/**
 * Mapillary street-level photos (CC BY-SA 4.0, contributed by people driving and walking with a
 * camera; Google's Street View is not available to other maps). Needs a client token.
 *   Vector tiles: https://www.mapillary.com/developer/api-documentation#coverage-tiles
 *   Graph API:    https://www.mapillary.com/developer/api-documentation#image
 * Attribution: "© Mapillary" with a link, and the photographer when shown.
 */
export const MAPILLARY_GRAPH = 'https://graph.mapillary.com';

/** Coverage tiles: layers `overview` (z0-5), `sequence` (lines, z6-14) and `image` (points, z14). */
export function mapillaryTiles(token: string): string {
  return `https://tiles.mapillary.com/maps/vtp/mly1_public/2/{z}/{x}/{y}?access_token=${encodeURIComponent(token)}`;
}

export const MAPILLARY_FIELDS = 'id,thumb_256_url,thumb_1024_url,computed_geometry,geometry,captured_at,compass_angle,computed_compass_angle,is_pano,creator';

/** Images in a small box around a point (the API wants boxes well under 0.01°×0.01°). */
export function mapillaryNearUrl(token: string, at: LngLat, radiusM: number, limit = 20): string {
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.max(0.2, Math.cos((at[1] * Math.PI) / 180)));
  const bbox: BBox = [at[0] - dLng, at[1] - dLat, at[0] + dLng, at[1] + dLat];
  const q = new URLSearchParams({ access_token: token, fields: MAPILLARY_FIELDS, bbox: bbox.map((v) => v.toFixed(6)).join(','), limit: String(limit) });
  return `${MAPILLARY_GRAPH}/images?${q}`;
}

export interface StreetImage {
  id: string;
  lng: number;
  lat: number;
  /** Meters from the point asked about. */
  distanceM: number;
  thumbUrl: string;
  largeUrl?: string;
  /** ISO time the photo was taken. */
  capturedAt?: string;
  /** Which way the camera looked, degrees from north. */
  compass?: number;
  pano: boolean;
  creator?: string;
}

interface GraphImage {
  id: string;
  thumb_256_url?: string;
  thumb_1024_url?: string;
  computed_geometry?: { coordinates: LngLat };
  geometry?: { coordinates: LngLat };
  captured_at?: number;
  compass_angle?: number;
  computed_compass_angle?: number;
  is_pano?: boolean;
  creator?: { username?: string };
}

/** The Graph API's images, nearest first, with what the UI needs. */
export function parseStreetImages(data: { data?: GraphImage[] }, at: LngLat): StreetImage[] {
  const out: StreetImage[] = [];
  for (const g of data.data ?? []) {
    const c = g.computed_geometry?.coordinates ?? g.geometry?.coordinates;
    if (!g.id || !c || !g.thumb_256_url) continue;
    out.push({
      id: String(g.id),
      lng: c[0],
      lat: c[1],
      distanceM: Math.round(distance(at, c)),
      thumbUrl: g.thumb_256_url,
      ...(g.thumb_1024_url ? { largeUrl: g.thumb_1024_url } : {}),
      ...(g.captured_at ? { capturedAt: new Date(g.captured_at).toISOString() } : {}),
      ...((g.computed_compass_angle ?? g.compass_angle) !== undefined ? { compass: Math.round(g.computed_compass_angle ?? g.compass_angle!) } : {}),
      pano: !!g.is_pano,
      ...(g.creator?.username ? { creator: g.creator.username } : {}),
    });
  }
  return out.sort((a, b) => a.distanceM - b.distanceM);
}

/**
 * The photo that best shows a place: newest among the close ones, looking towards it when we know
 * which way the camera faced (a photo with the place behind it shows the wrong thing).
 */
export function bestStreetImage(list: StreetImage[], place: LngLat): StreetImage | null {
  const score = (i: StreetImage) => {
    let s = i.distanceM;
    if (i.compass !== undefined && !i.pano && i.distanceM > 3) {
      const toPlace = (Math.atan2(place[0] - i.lng, place[1] - i.lat) * 180) / Math.PI;
      const off = Math.abs(((((i.compass - toPlace) % 360) + 540) % 360) - 180);
      s += off > 100 ? 60 : off / 4;
    }
    if (i.pano) s -= 10;
    const age = i.capturedAt ? (Date.now() - Date.parse(i.capturedAt)) / (365 * 86400_000) : 5;
    return s + Math.min(10, age) * 3;
  };
  let best: StreetImage | null = null;
  for (const i of list) if (!best || score(i) < score(best)) best = i;
  return best;
}
