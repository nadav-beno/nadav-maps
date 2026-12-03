import { describe, expect, it } from 'vitest';
import { buildCameras, parseMaxspeed, parseOpl } from './cameras.ts';

// The shape `osmium cat -f opl` writes (version/changeset/time/user fields included).
const OPL = [
  'n1 v1 dV c1 t2024-01-01T00:00:00Z i1 uA Thighway=speed_camera,maxspeed=90 x34.8 y32.1',
  'n2 v1 dV c1 t2024-01-01T00:00:00Z i1 uA Thighway=speed_camera x34.81 y32.1',
  'n3 v1 dV c1 t2024-01-01T00:00:00Z i1 uA T x34.8 y32.099',
  'n4 v1 dV c1 t2024-01-01T00:00:00Z i1 uA T x34.7 y32',
  'n5 v1 dV c1 t2024-01-01T00:00:00Z i1 uA T x34.72 y32',
  'n6 v1 dV c1 t2024-01-01T00:00:00Z i1 uA T x34.75 y32',
  'w7 v1 dV c1 t2024-01-01T00:00:00Z i1 uA T Nn5,n6',
  'r10 v1 dV c1 t2024-01-01T00:00:00Z i1 uA Ttype=enforcement,enforcement=maxspeed Mn1@device,n3@from',
  'r11 v1 dV c1 t2024-01-01T00:00:00Z i1 uA Ttype=enforcement,enforcement=average_speed,maxspeed=80 Mn4@from,w7@to',
  'r12 v1 dV c1 t2024-01-01T00:00:00Z i1 uA Ttype=enforcement,enforcement=check Mn2@device',
  'r13 v1 dV c1 t2024-01-01T00:00:00Z i1 uA Ttype=enforcement,enforcement=traffic_signals,name=%5d9%%5e8% Mn2@device',
].join('\n');

describe('cameras from OSM', () => {
  it('parses OPL with escapes', () => {
    const { nodes, ways, relations } = parseOpl(OPL);
    expect(nodes.get(1)?.tags).toEqual({ highway: 'speed_camera', maxspeed: '90' });
    expect(ways.get(7)?.nodes).toEqual([5, 6]);
    expect(relations.find((r) => r.id === 13)?.tags.name).toBe('יר');
  });

  it('builds point cameras, directions, average-speed sections and red-light cameras', () => {
    const f = buildCameras(OPL, '2026-01-01T00:00:00Z', 'test');
    expect(f.cameras).toEqual([
      { id: 'osm:r10', k: 'speed_camera', p: [34.8, 32.099], s: 90, h: 0 },
      { id: 'osm:r11', k: 'average_speed', p: [34.7, 32], e: [34.75, 32], s: 80, h: 90 },
      { id: 'osm:r13', k: 'red_light_camera', p: [34.81, 32.1] },
    ]);
  });

  it('adds railway level crossings and speed bumps, both ways', () => {
    const extra = [
      OPL,
      'n20 v1 dV c1 t2024-01-01T00:00:00Z i1 uA Trailway=level_crossing x34.9 y32.2',
      'n21 v1 dV c1 t2024-01-01T00:00:00Z i1 uA Ttraffic_calming=hump x34.91 y32.2',
      'n22 v1 dV c1 t2024-01-01T00:00:00Z i1 uA Ttraffic_calming=island x34.92 y32.2',
    ].join('\n');
    const f = buildCameras(extra, '2026-01-01T00:00:00Z');
    expect(f.cameras.filter((c) => c.id.startsWith('osm:n2'))).toEqual([
      { id: 'osm:n20', k: 'rail_crossing', p: [34.9, 32.2] },
      { id: 'osm:n21', k: 'speed_bump', p: [34.91, 32.2] },
    ]);
  });

  it('reads speed limits', () => {
    expect(parseMaxspeed('90')).toBe(90);
    expect(parseMaxspeed('50 mph')).toBe(80);
    expect(parseMaxspeed('signals')).toBeUndefined();
  });
});
