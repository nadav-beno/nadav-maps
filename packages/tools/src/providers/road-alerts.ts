import {
  alertsOnRoute,
  camerasToAlerts,
  cumulativeM,
  incidentAlertKind,
  regionAt,
  routeBBox,
  routeBoxes,
  trafficProvider,
  ROAD_ALERT_KINDS,
  type AlertOnRoute,
  type BBox,
  type CameraFile,
  type LngLat,
  type RoadAlert,
  type RoadAlertKind,
} from '@nm/core';
import { getJson, ProviderError, type ToolContext } from '../define.ts';
import { hereIncidents } from './here.ts';
import { localgeoFileUrl } from './localgeo.ts';
import { tomtomIncidents, type TrafficIncident } from './tomtom.ts';

/** How each source did: 'ok', 'off' (not configured here) or 'error'. */
export type SourceState = 'ok' | 'off' | 'error';

export interface RoadAlerts {
  /** Alerts on the route, in the order you reach them. */
  alerts: AlertOnRoute[];
  sources: { cameras: SourceState; reports: SourceState; incidents: SourceState };
}

/** One row of public.road_reports_in (supabase/migrations/20261130000000_road_reports.sql). */
export interface ReportRow {
  id: string;
  kind: string;
  lng: number;
  lat: number;
  heading: number | null;
  created_at: string;
  ups: number;
}

const cameraFiles = new Map<string, { at: number; value: Promise<CameraFile | null> }>();
const CAMERAS_TTL = 6 * 3600_000;

/** For tests. */
export function resetRoadAlerts(): void {
  cameraFiles.clear();
}

async function cameras(ctx: ToolContext, bbox: BBox): Promise<RoadAlert[] | null> {
  const url = localgeoFileUrl(ctx, [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2], 'cameras.json');
  if (!url) return null;
  let hit = cameraFiles.get(url);
  if (!hit || Date.now() - hit.at > CAMERAS_TTL) {
    const value = getJson<CameraFile>({ ...ctx, signal: undefined }, url, {}, 'geodata', 10000).catch((e) => {
      if (e instanceof ProviderError && e.status === 404) return null;
      cameraFiles.delete(url);
      throw e;
    });
    hit = { at: Date.now(), value };
    cameraFiles.set(url, hit);
  }
  const file = await hit.value;
  return file ? camerasToAlerts(file, bbox) : [];
}

export function parseReport(r: ReportRow): RoadAlert | null {
  if (!(r.kind in ROAD_ALERT_KINDS) || !Number.isFinite(r.lng) || !Number.isFinite(r.lat)) return null;
  return {
    id: `report:${r.id}`,
    kind: r.kind as RoadAlertKind,
    source: 'report',
    point: [r.lng, r.lat],
    ...(r.heading !== null && r.heading !== undefined ? { heading: r.heading } : {}),
    reportedAt: r.created_at,
    confirmations: r.ups ?? 0,
  };
}

async function reports(ctx: ToolContext, boxes: BBox[]): Promise<RoadAlert[] | null> {
  const { peopleUrl, peopleKey } = ctx.config;
  if (!peopleUrl || !peopleKey) return null;
  const out = new Map<string, RoadAlert>();
  // The SQL function takes boxes up to 3° by 3°: one call for most routes, a few for long ones.
  const parts = boxes.length === 1 ? boxes : merge(boxes, 3);
  for (const [w, s, e, n] of parts) {
    const rows = await getJson<ReportRow[]>(
      ctx,
      `${peopleUrl}/rest/v1/rpc/road_reports_in`,
      { method: 'POST', headers: { apikey: peopleKey, 'content-type': 'application/json' }, body: JSON.stringify({ p_west: w, p_south: s, p_east: e, p_north: n }) },
      'reports',
      8000,
    );
    for (const r of rows ?? []) {
      const a = parseReport(r);
      if (a) out.set(a.id, a);
    }
  }
  return [...out.values()];
}

/** Consecutive boxes joined while the union stays within `maxDeg`. */
function merge(boxes: BBox[], maxDeg: number): BBox[] {
  const out: BBox[] = [];
  for (const b of boxes) {
    const last = out[out.length - 1];
    if (last) {
      const u: BBox = [Math.min(last[0], b[0]), Math.min(last[1], b[1]), Math.max(last[2], b[2]), Math.max(last[3], b[3])];
      if (u[2] - u[0] <= maxDeg && u[3] - u[1] <= maxDeg) {
        out[out.length - 1] = u;
        continue;
      }
    }
    out.push(b);
  }
  return out;
}

export function incidentToAlert(i: TrafficIncident, provider: 'here' | 'tomtom'): RoadAlert | null {
  const kind = incidentAlertKind(i.type);
  if (!kind || !i.point) return null;
  return { id: `${provider}:${i.id}`, kind, source: provider, point: i.point as LngLat, text: i.description };
}

async function incidents(ctx: ToolContext, geometry: LngLat[]): Promise<RoadAlert[] | null> {
  const choice = trafficProvider(regionAt(geometry[0]), ctx.config);
  if (!choice) return null;
  // HERE takes 1° by 1°; TomTom 10,000 km² (a bit less than 1° by 1° at Israel's latitude).
  const boxes = routeBoxes(geometry, choice.id === 'here' ? 1 : 0.9, 4);
  const lists = await Promise.all(boxes.map((b) => (choice.id === 'here' ? hereIncidents(ctx, b, 100) : tomtomIncidents(ctx, b, 100))));
  const out = new Map<string, RoadAlert>();
  for (const list of lists) for (const i of list) {
    const a = incidentToAlert(i, choice.id);
    if (a) out.set(a.id, a);
  }
  return [...out.values()];
}

/**
 * Everything worth a warning along a route: cameras, drivers' reports, official incidents.
 * A source that fails or isn't set up is reported in `sources` and the others still count.
 */
export async function roadAlertsAlong(ctx: ToolContext, geometry: LngLat[]): Promise<RoadAlerts> {
  const bbox = routeBBox(geometry, 100)!;
  const boxes = routeBoxes(geometry, 1, 40);
  const [cams, reps, incs] = await Promise.allSettled([cameras(ctx, bbox), reports(ctx, boxes), incidents(ctx, geometry)]);
  const state = (r: PromiseSettledResult<RoadAlert[] | null>): SourceState => (r.status === 'rejected' ? 'error' : r.value === null ? 'off' : 'ok');
  const all = [cams, reps, incs].flatMap((r) => (r.status === 'fulfilled' && r.value ? r.value : []));
  return {
    alerts: alertsOnRoute(all, geometry, cumulativeM(geometry)),
    sources: { cameras: state(cams), reports: state(reps), incidents: state(incs) },
  };
}
