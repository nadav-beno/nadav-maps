/**
 * Enforcement cameras from OpenStreetMap for the road alerts in navigation: speed cameras
 * (highway=speed_camera nodes) and enforcement relations (type=enforcement: maxspeed,
 * traffic_signals, average_speed), plus what the road itself has: railway level crossings
 * (railway=level_crossing) and speed bumps (traffic_calming=bump/hump/table/cushion nodes),
 * written as `<out>/cameras.json` (CameraFile in packages/core/src/road-alerts.ts). Input is OPL from
 *
 *   osmium tags-filter x.osm.pbf n/highway=speed_camera r/type=enforcement n/railway=level_crossing \
 *     n/traffic_calming=bump,hump,table,cushion,speed_bump,speed_hump -o cams.osm.pbf
 *   osmium cat cams.osm.pbf -f opl -o cams.opl
 *
 * (tags-filter keeps the members of the relations, and the nodes of member ways, so every
 * position we need is in the file). See build-all.sh.
 *
 * Wiki: https://wiki.openstreetmap.org/wiki/Relation:enforcement and Tag:highway=speed_camera.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { bearing, distance } from '../../packages/core/src/geo.ts';
import type { CameraFile, RoadAlertKind } from '../../packages/core/src/road-alerts.ts';
import type { LngLat } from '../../packages/core/src/types.ts';

interface OplNode {
  id: number;
  p: LngLat;
  tags: Record<string, string>;
}
interface OplWay {
  id: number;
  nodes: number[];
}
interface OplRelation {
  id: number;
  tags: Record<string, string>;
  members: { type: 'n' | 'w' | 'r'; ref: number; role: string }[];
}

/** OPL escapes anything unusual as %<hex>% (Unicode code point). */
function unescape(s: string): string {
  return s.replace(/%([0-9a-fA-F]+)%/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)));
}

function parseTags(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!s) return out;
  for (const kv of s.split(',')) {
    const i = kv.indexOf('=');
    if (i > 0) out[unescape(kv.slice(0, i))] = unescape(kv.slice(i + 1));
  }
  return out;
}

export function parseOpl(text: string): { nodes: Map<number, OplNode>; ways: Map<number, OplWay>; relations: OplRelation[] } {
  const nodes = new Map<number, OplNode>();
  const ways = new Map<number, OplWay>();
  const relations: OplRelation[] = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    const fields = new Map<string, string>();
    const parts = line.split(' ');
    for (const f of parts.slice(1)) fields.set(f[0], f.slice(1));
    const id = Number(parts[0].slice(1));
    if (line[0] === 'n') {
      const x = Number(fields.get('x')), y = Number(fields.get('y'));
      if (!fields.get('x') || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      nodes.set(id, { id, p: [x, y], tags: parseTags(fields.get('T') ?? '') });
    } else if (line[0] === 'w') {
      const refs = (fields.get('N') ?? '').split(',').filter(Boolean).map((r) => Number(r.slice(1)));
      ways.set(id, { id, nodes: refs });
    } else if (line[0] === 'r') {
      const members = (fields.get('M') ?? '')
        .split(',')
        .filter(Boolean)
        .map((m) => {
          const at = m.indexOf('@');
          return { type: m[0] as 'n' | 'w' | 'r', ref: Number(m.slice(1, at)), role: unescape(m.slice(at + 1)) };
        });
      relations.push({ id, tags: parseTags(fields.get('T') ?? ''), members });
    }
  }
  return { nodes, ways, relations };
}

/** "90", "90 km/h" -> 90; "50 mph" -> 80; anything else -> undefined. */
export function parseMaxspeed(v: string | undefined): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(km\/h|kmh|mph)?\s*$/i.exec(v ?? '');
  if (!m) return undefined;
  const n = Number(m[1]) * (m[2]?.toLowerCase() === 'mph' ? 1.609 : 1);
  return n > 0 && n < 200 ? Math.round(n) : undefined;
}

const ENFORCEMENT_KIND: Record<string, RoadAlertKind> = {
  maxspeed: 'speed_camera',
  traffic_signals: 'red_light_camera',
  average_speed: 'average_speed',
};

/** traffic_calming values that make you slow down on the spot (not chicanes, islands or chokers). */
const BUMPS = new Set(['bump', 'hump', 'table', 'cushion', 'speed_bump', 'speed_hump']);

const round = (p: LngLat): LngLat => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6];

export function buildCameras(text: string, built: string, source?: string): CameraFile {
  const { nodes, ways, relations } = parseOpl(text);
  /** A member's position: a node's, or a way's first (`end` = last) node. */
  const at = (m: OplRelation['members'][number] | undefined, end = false): LngLat | undefined => {
    if (!m) return undefined;
    if (m.type === 'n') return nodes.get(m.ref)?.p;
    if (m.type === 'w') {
      const w = ways.get(m.ref);
      const id = w && (end ? w.nodes[w.nodes.length - 1] : w.nodes[0]);
      return id !== undefined ? nodes.get(id)?.p : undefined;
    }
    return undefined;
  };
  const cameras: CameraFile['cameras'] = [];
  const devices = new Set<number>();
  for (const r of relations) {
    const kind = ENFORCEMENT_KIND[r.tags.enforcement ?? ''];
    if (r.tags.type !== 'enforcement' || !kind) continue;
    const device = r.members.find((m) => m.role === 'device');
    const fromM = r.members.find((m) => m.role === 'from');
    const toM = r.members.find((m) => m.role === 'to');
    if (device?.type === 'n') devices.add(device.ref);
    const dev = at(device);
    const from = at(fromM);
    const to = at(toM, true);
    const maxspeed = parseMaxspeed(r.tags.maxspeed) ?? (device?.type === 'n' ? parseMaxspeed(nodes.get(device.ref)?.tags.maxspeed) : undefined);
    if (kind === 'average_speed') {
      const start = from ?? dev;
      if (!start || !to || distance(start, to) < 100) continue;
      cameras.push({ id: `osm:r${r.id}`, k: kind, p: round(start), e: round(to), ...(maxspeed ? { s: maxspeed } : {}), h: Math.round(bearing(start, to)) });
      continue;
    }
    const p = from ?? dev;
    if (!p) continue;
    // Traffic passes `from` and then meets the device: that is the direction it applies to.
    const h = from && dev && distance(from, dev) > 5 ? Math.round(bearing(from, dev)) : undefined;
    cameras.push({ id: `osm:r${r.id}`, k: kind, p: round(p), ...(maxspeed ? { s: maxspeed } : {}), ...(h !== undefined ? { h } : {}) });
  }
  for (const n of nodes.values()) {
    // Road features: both ways, no limit.
    if (n.tags.railway === 'level_crossing') {
      cameras.push({ id: `osm:n${n.id}`, k: 'rail_crossing', p: round(n.p) });
      continue;
    }
    if (BUMPS.has(n.tags.traffic_calming ?? '')) {
      cameras.push({ id: `osm:n${n.id}`, k: 'speed_bump', p: round(n.p) });
      continue;
    }
    if (n.tags.highway !== 'speed_camera' || devices.has(n.id)) continue;
    // A node's `direction` is often the way the camera looks, not the way traffic goes: warn both ways.
    const maxspeed = parseMaxspeed(n.tags.maxspeed);
    cameras.push({ id: `osm:n${n.id}`, k: 'speed_camera', p: round(n.p), ...(maxspeed ? { s: maxspeed } : {}) });
  }
  cameras.sort((a, b) => a.id.localeCompare(b.id));
  return { v: 1, built, ...(source ? { source } : {}), cameras };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = arg('input');
  const out = arg('out');
  if (!input || !out) {
    console.error('usage: cameras.ts --input cams.opl --out dir/cameras.json [--built ISO] [--source URL]');
    process.exit(2);
  }
  const file = buildCameras(readFileSync(input, 'utf8'), arg('built') ?? new Date().toISOString(), arg('source'));
  writeFileSync(out, JSON.stringify(file));
  const byKind: Record<string, number> = {};
  for (const c of file.cameras) byKind[c.k] = (byKind[c.k] ?? 0) + 1;
  console.log(JSON.stringify({ cameras: file.cameras.length, byKind }));
}
