/**
 * Where the "satellite" map type's photos come from.
 *
 * - With an ArcGIS key (`SATELLITE_KEY`, free ArcGIS Location Platform account, 2M basemap tiles a
 *   month): Esri World Imagery, sub-metre aerial and satellite photos to zoom 19, where houses,
 *   cars and road markings show. Esri's terms require the key and the credit line below.
 * - Without one: Sentinel-2 cloudless 2016 by EOX (CC BY 4.0, no account), 10 m a pixel, so it
 *   stops getting sharper around zoom 14 and looks soft closer in.
 */

/** Esri World Imagery through ArcGIS Location Platform (needs `?token=`). */
export const ESRI_IMAGERY_URL = 'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

export interface SatelliteSource {
  /** XYZ template. */
  tiles: string;
  /** The deepest zoom the service has real tiles for (MapLibre enlarges beyond it). */
  maxzoom: number;
  attribution: string;
  /** Sharp enough to see single buildings. */
  detailed: boolean;
}

const EOX_CREDIT = '<a href="https://s2maps.eu" target="_blank">Sentinel-2 cloudless</a> by EOX (Copernicus Sentinel data 2016)';
const ESRI_CREDIT = 'Powered by <a href="https://www.esri.com" target="_blank">Esri</a> | Esri, Maxar, Earthstar Geographics, and the GIS User Community';

/** The satellite source for a configured template and ArcGIS key, or null when satellite is off. */
export function satelliteSource(url: string | undefined, key?: string): SatelliteSource | null {
  if (!url) return null;
  const k = key?.trim();
  if (k) return { tiles: `${ESRI_IMAGERY_URL}?token=${encodeURIComponent(k)}`, maxzoom: 19, attribution: ESRI_CREDIT, detailed: true };
  if (url.includes('arcgis')) return { tiles: url, maxzoom: 19, attribution: ESRI_CREDIT, detailed: true };
  if (url.includes('eox.at')) return { tiles: url, maxzoom: 15, attribution: EOX_CREDIT, detailed: false };
  return { tiles: url, maxzoom: 19, attribution: '', detailed: true };
}

/**
 * Raster tile size for the screen: on a sharp (2x/3x) phone screen a 256-pixel tile is drawn at
 * 512 or more device pixels and looks soft, so ask for half-size tiles, i.e. one zoom level deeper.
 */
export function satelliteTileSize(devicePixelRatio: number): 128 | 256 {
  return devicePixelRatio >= 1.5 ? 128 : 256;
}
