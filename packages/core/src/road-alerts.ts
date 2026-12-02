import { bearing, distance, inBBox, snapToLine } from './geo.ts';
import type { BBox, LngLat } from './types.ts';

/**
 * Waze-style alerts on the road ahead: enforcement cameras (from OpenStreetMap, built into
 * `data/<region>/cameras.json` by scripts/geodata/cameras.ts), what drivers report (our own
 * `road_reports` table, supabase/migrations/20261130000000_road_reports.sql) and official
 * incidents (HERE / TomTom, when a key is set). Pure helpers here; the UI is in the
 * navigation feature, the data in the `road_alerts` tool.
 */

export type RoadAlertKind =
  | 'speed_camera'
  | 'red_light_camera'
  | 'average_speed'
  | 'mobile_camera'
  | 'police'
  | 'accident'
  | 'hazard'
  | 'stopped_vehicle'
  | 'closure'
  | 'roadworks'
  | 'rail_crossing'
  | 'speed_bump';

/** `road`: what the road itself has (railway crossings, speed bumps), from OpenStreetMap. */
export type RoadAlertGroup = 'cameras' | 'police' | 'hazards' | 'road';

export interface RoadAlertKindInfo {
  label: string;
  /** What the voice says before "in 500 meters". */
  spoken: string;
  /** Material Symbols name (must be listed in scripts/gen-icons.mjs). */
  icon: string;
  color: string;
  group: RoadAlertGroup;
  /** Drivers can report it from the navigation screen. */
  reportable: boolean;
  /** How long a driver's report stays up unless others confirm it, minutes. */
  ttlMin: number;
}

export const ROAD_ALERT_KINDS: Record<RoadAlertKind, RoadAlertKindInfo> = {
  speed_camera: { label: 'מצלמת מהירות', spoken: 'מצלמת מהירות', icon: 'photo_camera', color: '#d93025', group: 'cameras', reportable: true, ttlMin: 60 * 24 * 365 },
  red_light_camera: { label: 'מצלמת רמזור', spoken: 'מצלמת רמזור', icon: 'traffic', color: '#d93025', group: 'cameras', reportable: false, ttlMin: 60 * 24 * 365 },
  average_speed: { label: 'מצלמת ממוצע', spoken: 'קטע אכיפת מהירות ממוצעת', icon: 'speed', color: '#d93025', group: 'cameras', reportable: false, ttlMin: 60 * 24 * 365 },
  mobile_camera: { label: 'מצלמה ניידת', spoken: 'מצלמה ניידת', icon: 'videocam', color: '#d93025', group: 'police', reportable: true, ttlMin: 60 },
  police: { label: 'שוטרים', spoken: 'שוטרים', icon: 'local_police', color: '#1a73e8', group: 'police', reportable: true, ttlMin: 60 },
  accident: { label: 'תאונה', spoken: 'תאונה', icon: 'car_crash', color: '#d93025', group: 'hazards', reportable: true, ttlMin: 120 },
  hazard: { label: 'מפגע בדרך', spoken: 'מפגע בדרך', icon: 'warning', color: '#e37400', group: 'hazards', reportable: true, ttlMin: 180 },
  stopped_vehicle: { label: 'רכב עומד בשוליים', spoken: 'רכב עומד', icon: 'car_repair', color: '#e37400', group: 'hazards', reportable: true, ttlMin: 60 },
  closure: { label: 'כביש חסום', spoken: 'כביש חסום', icon: 'block', color: '#9e1c1a', group: 'hazards', reportable: true, ttlMin: 12 * 60 },
  roadworks: { label: 'עבודות בכביש', spoken: 'עבודות בכביש', icon: 'construction', color: '#e37400', group: 'hazards', reportable: false, ttlMin: 12 * 60 },
  rail_crossing: { label: 'מעבר מסילת רכבת', spoken: 'מעבר מסילת רכבת', icon: 'railway_alert', color: '#b06000', group: 'road', reportable: false, ttlMin: 60 * 24 * 365 },
  speed_bump: { label: 'במפר', spoken: 'במפר', icon: 'road', color: '#5f6368', group: 'road', reportable: false, ttlMin: 60 * 24 * 365 },
};

export const ROAD_ALERT_KIND_IDS = Object.keys(ROAD_ALERT_KINDS) as RoadAlertKind[];

/** The kinds a driver can report, in the order the report panel shows them. */
export const REPORTABLE_KINDS: RoadAlertKind[] = ['police', 'mobile_camera', 'accident', 'hazard', 'stopped_vehicle', 'closure', 'speed_camera'];

export type RoadAlertSource = 'osm' | 'report' | 'here' | 'tomtom';

export interface RoadAlert {
  /** "osm:n123", "report:<uuid>", "here:<id>". */
  id: string;
  kind: RoadAlertKind;
  source: RoadAlertSource;
  /** Where to warn about: the camera, or where an average-speed section starts. */
  point: LngLat;
  /** Where an average-speed section ends. */
  end?: LngLat;
  /** Speed limit the camera enforces, km/h. */
  maxspeed?: number;
  /** Direction of travel it applies to, degrees (absent = both ways). */
  heading?: number;
  /** Extra text (an official incident's description). */
  text?: string;
  /** A driver's report: when it was made (ISO) and how many others said it's still there. */
  reportedAt?: string;
  confirmations?: number;
}

export interface AlertOnRoute extends RoadAlert {
  /** Meters from the start of the route to the alert. */
  alongM: number;
  /** Meters from the route to the alert. */
  offM: number;
  /** Average-speed sections: meters from the start of the route to the section's end. */
  endAlongM?: number;
}

/** Meters from the start of the line to each vertex. */
export function cumulativeM(geometry: LngLat[]): number[] {
  const cum = [0];
  for (let i = 1; i < geometry.length; i++) cum.push(cum[i - 1] + distance(geometry[i - 1], geometry[i]));
  return cum;
}

/** Smallest angle between two headings, degrees. */
export function headingDiff(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

/**
 * The alerts that lie on a route (within `corridorM` of the line, and facing our way when the
 * alert has a direction), ordered by where they are along it. `cum` = cumulative meters per vertex.
 */
export function alertsOnRoute(alerts: RoadAlert[], geometry: LngLat[], cum: number[], corridorM = 35): AlertOnRoute[] {
  if (geometry.length < 2) return [];
  const out: AlertOnRoute[] = [];
  for (const a of alerts) {
    const snap = snapToLine(a.point, geometry, 0);
    // Bumps and crossings sit on the road itself: a tight corridor keeps the side street's out.
    if (snap.distanceM > (ROAD_ALERT_KINDS[a.kind]?.group === 'road' ? Math.min(corridorM, 12) : corridorM)) continue;
    const i = snap.index;
    if (a.heading !== undefined && i < geometry.length - 1 && headingDiff(a.heading, bearing(geometry[i], geometry[i + 1])) > 60) continue;
    const alongM = cum[i] + distance(geometry[i], snap.point);
    let endAlongM: number | undefined;
    if (a.end) {
      const e = snapToLine(a.end, geometry, i);
      // The section must be driven start to end on this route.
      if (e.distanceM > corridorM) continue;
      endAlongM = cum[e.index] + distance(geometry[e.index], e.point);
      if (endAlongM <= alongM) continue;
    }
    out.push({ ...a, alongM, offM: snap.distanceM, ...(endAlongM !== undefined ? { endAlongM } : {}) });
  }
  return out.sort((x, y) => x.alongM - y.alongM);
}

/**
 * How far ahead to warn: about 20 s at the current speed, between 250 m and 900 m (cameras 300 m+).
 * Speed bumps and railway crossings are close and many: about 8 s, 80 m to 300 m.
 */
export function warnDistanceM(kind: RoadAlertKind, speedMs: number | null | undefined): number {
  const v = speedMs && speedMs > 0 ? speedMs : 14;
  if (ROAD_ALERT_KINDS[kind].group === 'road') return Math.round(Math.min(300, Math.max(80, v * 8)));
  const min = ROAD_ALERT_KINDS[kind].group === 'cameras' ? 300 : 250;
  return Math.round(Math.min(900, Math.max(min, v * 20)));
}

/** The next alert ahead of `doneM` that the user wants to hear about (groups not in `muted`). */
export function nextAlertAhead(list: AlertOnRoute[], doneM: number, muted: ReadonlySet<RoadAlertGroup> = new Set()): AlertOnRoute | null {
  for (const a of list) {
    if (muted.has(ROAD_ALERT_KINDS[a.kind].group)) continue;
    if (a.alongM >= doneM - 5) return a;
  }
  return null;
}

/** Inside an average-speed section right now. */
export function sectionAt(list: AlertOnRoute[], doneM: number): AlertOnRoute | null {
  return list.find((a) => a.kind === 'average_speed' && a.endAlongM !== undefined && doneM >= a.alongM && doneM <= a.endAlongM) ?? null;
}

/**
 * Speak this alert? Speed bumps only when driving fast enough to matter (over 35 km/h): in town
 * they come every block and the card is enough. Everything else is spoken.
 */
export function speaksAlert(kind: RoadAlertKind, speedMs: number | null | undefined): boolean {
  return kind !== 'speed_bump' || (speedMs ?? 0) * 3.6 > 35;
}

/** "מצלמת מהירות בעוד 400 מטר, מהירות מותרת 90". */
export function spokenAlert(a: Pick<RoadAlert, 'kind' | 'maxspeed'>, aheadM: number): string {
  const info = ROAD_ALERT_KINDS[a.kind];
  const m = aheadM >= 1000 ? `${(Math.round(aheadM / 100) / 10).toString()} קילומטר` : `${Math.max(50, Math.round(aheadM / 50) * 50)} מטר`;
  const limit = a.maxspeed && info.group === 'cameras' ? `, מהירות מותרת ${a.maxspeed}` : '';
  return `${info.spoken} בעוד ${m}${limit}`;
}

/** km/h from meters and milliseconds; null before 10 seconds. */
export function averageKmh(meters: number, ms: number): number | null {
  if (ms < 10_000 || meters < 0) return null;
  return Math.round((meters / (ms / 1000)) * 3.6);
}

/** The route's bounding box padded by `padM`. */
export function routeBBox(geometry: LngLat[], padM = 100): BBox | null {
  if (!geometry.length) return null;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of geometry) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  const dLat = padM / 111_320;
  const dLng = padM / (111_320 * Math.max(0.2, Math.cos(((s + n) / 2) * (Math.PI / 180))));
  return [w - dLng, s - dLat, e + dLng, n + dLat];
}

/**
 * Boxes that cover the route, each at most `maxDeg` wide and tall (HERE incidents take 1° by 1°):
 * the route cut into consecutive pieces, each piece's own padded box. At most `maxBoxes`, from the start.
 */
export function routeBoxes(geometry: LngLat[], maxDeg = 1, maxBoxes = 6, padM = 100): BBox[] {
  const boxes: BBox[] = [];
  let start = 0;
  while (start < geometry.length - 1 && boxes.length < maxBoxes) {
    let end = start + 1;
    let box = routeBBox(geometry.slice(start, end + 1), padM)!;
    while (end < geometry.length - 1) {
      const next = routeBBox(geometry.slice(start, end + 2), padM)!;
      if (next[2] - next[0] > maxDeg || next[3] - next[1] > maxDeg) break;
      box = next;
      end++;
    }
    boxes.push(box);
    start = end;
  }
  return boxes;
}

/** An official incident category (INCIDENT_CATEGORIES ids in tomtom.ts) as an alert kind; null = not worth a warning. */
export function incidentAlertKind(type: string): RoadAlertKind | null {
  switch (type) {
    case 'accident':
      return 'accident';
    case 'road_closed':
      return 'closure';
    case 'road_works':
    case 'lane_closed':
      return 'roadworks';
    case 'broken_down_vehicle':
      return 'stopped_vehicle';
    case 'dangerous_conditions':
    case 'ice':
    case 'flooding':
    case 'fog':
      return 'hazard';
    default:
      return null;
  }
}

/** The compact camera file (`cameras.json`) the geodata build writes. */
export interface CameraFile {
  v: 1;
  built: string;
  source?: string;
  cameras: { id: string; k: RoadAlertKind; p: LngLat; e?: LngLat; s?: number; h?: number }[];
}

export function camerasToAlerts(file: CameraFile, bbox?: BBox): RoadAlert[] {
  const out: RoadAlert[] = [];
  for (const c of file.cameras ?? []) {
    if (!ROAD_ALERT_KINDS[c.k] || !Array.isArray(c.p)) continue;
    if (bbox && !inBBox(c.p, bbox) && !(c.e && inBBox(c.e, bbox))) continue;
    out.push({
      id: c.id,
      kind: c.k,
      source: 'osm',
      point: c.p,
      ...(c.e ? { end: c.e } : {}),
      ...(c.s ? { maxspeed: c.s } : {}),
      ...(c.h !== undefined ? { heading: c.h } : {}),
    });
  }
  return out;
}
