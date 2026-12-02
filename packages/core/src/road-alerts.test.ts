import { describe, expect, it } from 'vitest';
import { alertsOnRoute, cumulativeM, averageKmh, camerasToAlerts, headingDiff, incidentAlertKind, nextAlertAhead, routeBoxes, sectionAt, speaksAlert, spokenAlert, warnDistanceM, type RoadAlert } from './road-alerts.ts';
import type { LngLat } from './types.ts';

// A straight road going east along latitude 32, about 940 m per 0.01°.
const road: LngLat[] = [[34.78, 32], [34.79, 32], [34.8, 32], [34.81, 32]];
const cum = cumulativeM(road);

const cam = (id: string, point: LngLat, extra: Partial<RoadAlert> = {}): RoadAlert => ({ id, kind: 'speed_camera', source: 'osm', point, ...extra });

describe('road alerts', () => {
  it('keeps alerts on the route, in order, and drops ones off it or facing the other way', () => {
    const list = alertsOnRoute(
      [
        cam('far', [34.795, 32.01]),
        cam('b', [34.805, 32.0001]),
        cam('a', [34.785, 32]),
        cam('east', [34.79, 32], { heading: 85 }),
        cam('west', [34.8, 32], { heading: 265 }),
      ],
      road,
      cum,
    );
    expect(list.map((a) => a.id)).toEqual(['a', 'east', 'b']);
    expect(list[0].alongM).toBeGreaterThan(400);
    expect(list[0].alongM).toBeLessThan(550);
  });

  it('measures average-speed sections and knows when we are inside one', () => {
    const [s] = alertsOnRoute([{ id: 'avg', kind: 'average_speed', source: 'osm', point: [34.785, 32], end: [34.805, 32], maxspeed: 90 }], road, cum);
    expect(s.endAlongM! - s.alongM).toBeGreaterThan(1800);
    expect(sectionAt([s], s.alongM + 100)?.id).toBe('avg');
    expect(sectionAt([s], s.endAlongM! + 10)).toBeNull();
    // Driven the other way, the section does not count.
    expect(alertsOnRoute([{ id: 'x', kind: 'average_speed', source: 'osm', point: [34.805, 32], end: [34.785, 32] }], road, cum)).toEqual([]);
  });

  it('picks the next alert ahead, skipping muted groups', () => {
    const list = alertsOnRoute([cam('cam', [34.785, 32]), { id: 'p', kind: 'police', source: 'report', point: [34.795, 32] }], road, cum);
    expect(nextAlertAhead(list, 0)?.id).toBe('cam');
    expect(nextAlertAhead(list, 0, new Set(['cameras']))?.id).toBe('p');
    expect(nextAlertAhead(list, 5000)).toBeNull();
  });

  it('warns earlier when driving faster, within limits', () => {
    expect(warnDistanceM('speed_camera', 5)).toBe(300);
    expect(warnDistanceM('police', 25)).toBe(500);
    expect(warnDistanceM('police', 60)).toBe(900);
  });

  it('keeps bumps and crossings to the road itself, warns about them close, speaks bumps only when fast', () => {
    const bump = (id: string, point: LngLat): RoadAlert => ({ id, kind: 'speed_bump', source: 'osm', point });
    // 20 m off the line (a side street): a camera would count, a bump does not.
    expect(alertsOnRoute([bump('side', [34.79, 32.00018]), bump('on', [34.795, 32.00003])], road, cum).map((a) => a.id)).toEqual(['on']);
    expect(warnDistanceM('speed_bump', 5)).toBe(80);
    expect(warnDistanceM('rail_crossing', 25)).toBe(200);
    expect(speaksAlert('speed_bump', 8)).toBe(false);
    expect(speaksAlert('speed_bump', 15)).toBe(true);
    expect(speaksAlert('rail_crossing', 5)).toBe(true);
  });

  it('says it in Hebrew with the limit', () => {
    expect(spokenAlert({ kind: 'speed_camera', maxspeed: 90 }, 480)).toBe('מצלמת מהירות בעוד 500 מטר, מהירות מותרת 90');
    expect(spokenAlert({ kind: 'police' }, 1240)).toBe('שוטרים בעוד 1.2 קילומטר');
  });

  it('helpers', () => {
    expect(headingDiff(350, 10)).toBe(20);
    expect(averageKmh(1000, 40_000)).toBe(90);
    expect(averageKmh(100, 5000)).toBeNull();
    expect(incidentAlertKind('accident')).toBe('accident');
    expect(incidentAlertKind('jam')).toBeNull();
    const long: LngLat[] = [[34, 31], [34.6, 31.5], [35.2, 32], [35.8, 32.6]];
    const boxes = routeBoxes(long);
    expect(boxes.length).toBeGreaterThan(1);
    for (const [w, s, e, n] of boxes) expect(Math.max(e - w, n - s)).toBeLessThanOrEqual(1);
    expect(camerasToAlerts({ v: 1, built: 'x', cameras: [{ id: 'osm:n1', k: 'speed_camera', p: [34.8, 32], s: 90 }, { id: 'osm:n2', k: 'speed_camera', p: [10, 10] }] }, [34, 31, 35, 33])).toEqual([
      { id: 'osm:n1', kind: 'speed_camera', source: 'osm', point: [34.8, 32], maxspeed: 90 },
    ]);
  });
});
