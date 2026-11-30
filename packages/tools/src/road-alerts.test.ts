import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PROVIDERS, type CameraFile } from '@nm/core';
import { createToolClient } from './client.ts';
import { resetRoadAlerts } from './providers/road-alerts.ts';
import { roadAlerts } from './tools/index.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// Ayalon-ish, south to north.
const route: [number, number][] = [[34.79, 32.05], [34.79, 32.06], [34.79, 32.07], [34.79, 32.08]];

const CAMERAS: CameraFile = {
  v: 1,
  built: '2026-11-30T00:00:00Z',
  cameras: [
    { id: 'osm:n1', k: 'speed_camera', p: [34.79, 32.075], s: 90 },
    { id: 'osm:r2', k: 'speed_camera', p: [34.79, 32.055], s: 90, h: 180 },
    { id: 'osm:n3', k: 'speed_camera', p: [34.9, 32.075] },
  ],
};

const REPORTS = [
  { id: 'a1', kind: 'police', lng: 34.7901, lat: 32.065, heading: null, created_at: '2026-11-30T10:00:00Z', ups: 2 },
  { id: 'a2', kind: 'nonsense', lng: 34.79, lat: 32.066, heading: null, created_at: '2026-11-30T10:00:00Z', ups: 0 },
];

const HERE = {
  results: [
    { location: { shape: { links: [{ points: [{ lat: 32.0605, lng: 34.79 }] }] } }, incidentDetails: { id: 'x', type: 'accident', criticality: 'major', description: { value: 'תאונה' } } },
    { location: { shape: { links: [{ points: [{ lat: 32.07, lng: 34.79 }] }] } }, incidentDetails: { id: 'y', type: 'congestion', criticality: 'minor' } },
  ],
};

afterEach(resetRoadAlerts);

describe('road_alerts', () => {
  it('merges cameras, drivers reports and incidents along the route, in order', async () => {
    const seen: { url: string; body?: string; apikey?: string }[] = [];
    const fetcher = (async (u: string | URL | Request, init?: RequestInit) => {
      const url = String(u);
      seen.push({ url, body: init?.body as string | undefined, apikey: (init?.headers as Record<string, string> | undefined)?.apikey });
      if (url.endsWith('/il/cameras.json')) return json(CAMERAS);
      if (url.includes('/rest/v1/rpc/road_reports_in')) return json(REPORTS);
      if (url.includes('hereapi.com')) return json(HERE);
      return json({}, 404);
    }) as typeof fetch;
    const client = createToolClient({ ...DEFAULT_PROVIDERS, geodataUrl: 'https://maps.test/data/', peopleUrl: 'https://sb.test', peopleKey: 'pk', hereKey: 'h' }, 'he', fetcher);
    const r = await client.call(roadAlerts, { geometry: route });
    expect(r.sources).toEqual({ cameras: 'ok', reports: 'ok', incidents: 'ok' });
    // osm:r2 enforces southbound traffic only; osm:n3 is off the road; the jam is not an alert.
    expect(r.alerts.map((a) => `${a.kind}:${a.id}`)).toEqual(['accident:here:x', 'police:report:a1', 'speed_camera:osm:n1']);
    expect(r.alerts[2].maxspeed).toBe(90);
    expect(r.alerts[1].confirmations).toBe(2);
    const rpc = seen.find((s) => s.url.includes('road_reports_in'))!;
    expect(rpc.apikey).toBe('pk');
    expect(JSON.parse(rpc.body!)).toMatchObject({ p_west: expect.any(Number), p_north: expect.any(Number) });
  });

  it('works with whatever is set up, and says what was not', async () => {
    const fetcher = (async (u: string | URL | Request) => (String(u).endsWith('cameras.json') ? json(CAMERAS) : json({}, 500))) as typeof fetch;
    const r = await createToolClient({ ...DEFAULT_PROVIDERS, geodataUrl: 'https://maps.test/data/', peopleUrl: 'https://sb.test', peopleKey: 'pk', hereKey: '', tomtomKey: '' }, 'he', fetcher).call(roadAlerts, { geometry: route });
    expect(r.sources).toEqual({ cameras: 'ok', reports: 'error', incidents: 'off' });
    expect(r.alerts.map((a) => a.id)).toEqual(['osm:n1']);
  });
});
