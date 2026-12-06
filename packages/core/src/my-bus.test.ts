import { describe, expect, it } from 'vitest';
import { addToTrail, applyLiveDeparture, busAheadAt, busPathToStop, tripPositionAt, matchDeparture, myBusRefreshMs, nextRideIndex, normLine } from './my-bus.ts';
import type { Departure, TransitItinerary, TransitLeg } from './types.ts';

const T0 = Date.parse('2026-11-29T08:00:00Z');
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const STOP = { name: 'דיזנגוף סנטר', lng: 34.7746, lat: 32.0754 };
const ride: TransitLeg = {
  kind: 'ride',
  mode: 'bus',
  line: '18',
  from: STOP,
  to: { name: 'עזריאלי', lng: 34.79, lat: 32.075 },
  start: iso(6),
  end: iso(16),
  scheduledStart: iso(6),
  scheduledEnd: iso(16),
  realtime: false,
  geometry: [],
};
const walk = (s: number, e: number): TransitLeg => ({ ...ride, kind: 'walk', line: undefined, start: iso(s), end: iso(e), scheduledStart: iso(s), scheduledEnd: iso(e) });
const it_: TransitItinerary = { start: iso(0), end: iso(20), durationS: 1200, transfers: 0, walkM: 300, legs: [walk(0, 5), ride, walk(16, 20)] };
const dep = (line: string, min: number, stop = STOP, extra: Partial<Departure> = {}): Departure => ({
  stop,
  mode: 'bus',
  line,
  headsign: '',
  time: iso(min),
  scheduledTime: iso(min),
  realtime: true,
  cancelled: false,
  ...extra,
});

describe('my bus', () => {
  it('normalises line names', () => {
    expect(normLine(' 18 ')).toBe('18');
    expect(normLine('18א')).toBe(normLine('18א'));
  });

  it('picks the same line at the same stop, nearest the planned time', () => {
    const d = matchDeparture(ride, [dep('5', 6), dep('18', 30), dep('18', 9), dep('18', 1)]);
    expect(d?.time).toBe(iso(9));
  });

  it('ignores other stops, cancelled trips and far-off times', () => {
    const far = { ...STOP, lng: 34.8 };
    expect(matchDeparture(ride, [dep('18', 6, far), dep('18', 6, STOP, { cancelled: true }), dep('18', 45)])).toBeNull();
  });

  it('re-times the ride by its live arrival', () => {
    const live = applyLiveDeparture(it_, 1, dep('18', 9));
    expect(live.legs[1].start).toBe(iso(9));
    expect(live.legs[1].end).toBe(iso(19));
    expect(live.legs[1].realtime).toBe(true);
    expect(live.legs[0]).toBe(it_.legs[0]);
    expect(nextRideIndex(live)).toBe(1);
    expect(nextRideIndex(live, 2)).toBe(-1);
  });
});

describe('busPathToStop', () => {
  // A straight street east: first stop, the bus, two stops, your stop, then on.
  const g: [number, number][] = [[34.77, 32.07], [34.775, 32.07], [34.78, 32.07], [34.785, 32.07], [34.79, 32.07]];
  const trip = {
    geometry: g,
    stops: [
      { name: 'מסוף', lng: 34.77, lat: 32.07 },
      { name: 'א', lng: 34.776, lat: 32.07 },
      { name: 'ב', lng: 34.779, lat: 32.07 },
      { name: 'שלך', lng: 34.785, lat: 32.07 },
      { name: 'סוף', lng: 34.79, lat: 32.07 },
    ],
  };
  it('splits the path at the bus and counts the stops before yours', () => {
    const r = busPathToStop(trip, [34.7735, 32.0701], [34.785, 32.0701])!;
    expect(r.origin).toBe('מסוף');
    expect(r.stopsAway).toBe(2);
    expect(r.past[0]).toEqual(g[0]);
    expect(r.ahead[0][0]).toBeCloseTo(34.7735, 4);
    expect(r.ahead[r.ahead.length - 1][0]).toBeCloseTo(34.785, 4);
    expect(r.ahead.every(([x]) => x >= 34.7735 - 1e-9 && x <= 34.785 + 1e-9)).toBe(true);
  });
  it('has nothing ahead once the bus is past the stop', () => {
    expect(busPathToStop(trip, [34.788, 32.07], [34.785, 32.07])!.ahead).toEqual([]);
  });
  it('gives up when the bus or the stop is off the path, or there is no path', () => {
    expect(busPathToStop(trip, [34.78, 32.09], [34.785, 32.07])).toBeNull();
    expect(busPathToStop(trip, [34.775, 32.07], [34.785, 32.09])).toBeNull();
    expect(busPathToStop(null, [34.775, 32.07], [34.785, 32.07])).toBeNull();
  });
});

describe('addToTrail', () => {
  it('keeps new positions, drops repeats and old ones', () => {
    let t = addToTrail([], [34.77, 32.07]);
    t = addToTrail(t, [34.77, 32.07]);
    expect(t).toHaveLength(1);
    for (let i = 1; i <= 5; i++) t = addToTrail(t, [34.77 + i * 0.001, 32.07], 3);
    expect(t).toHaveLength(3);
    expect(t[2][0]).toBeCloseTo(34.775, 6);
  });
});

describe('myBusRefreshMs', () => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  const leg = { kind: 'ride', line: '18', start: '2026-12-05T10:40:00Z', from: { lng: 0, lat: 0 } } as unknown as TransitLeg;
  const dep = (min: number) => ({ time: new Date(now + min * 60_000).toISOString() }) as Departure;
  it('follows the bus closely only when it is near', () => {
    expect(myBusRefreshMs(dep(5), leg, now)).toBe(20_000);
    expect(myBusRefreshMs(dep(-1), leg, now)).toBe(20_000);
    expect(myBusRefreshMs(dep(20), leg, now)).toBe(45_000);
    expect(myBusRefreshMs(dep(60), leg, now)).toBe(90_000);
  });
  it('uses the planned time until the feed has the trip', () => {
    expect(myBusRefreshMs(null, leg, now)).toBe(90_000);
  });
});

describe('your bus keeps moving on its route', () => {
  // A straight road east, about 950 m long.
  const road: [number, number][] = [[34.77, 32.07], [34.775, 32.07], [34.78, 32.07]];
  const t = Date.parse('2026-12-06T10:00:00Z');

  it('drives on from its last fix toward your stop, to arrive when predicted', () => {
    // Fix now, arrival in 2 minutes: half way after one minute.
    const half = busAheadAt(road, t, t + 120_000, t + 60_000);
    expect(half.at[0]).toBeCloseTo(34.775, 3);
    expect(half.rest[0]).toEqual(half.at);
    expect(half.rest.at(-1)).toEqual(road[2]);
    // Never past the stop, and still where it was seen at the moment of the fix.
    expect(busAheadAt(road, t, t + 120_000, t + 10 * 60_000).at[0]).toBeCloseTo(34.78, 6);
    expect(busAheadAt(road, t, t + 120_000, t).at).toEqual(road[0]);
  });

  it('never assumes a town bus faster than 45 km/h, even when it is said to be due', () => {
    // Due now: in 20 s it covers at most 250 m, about 0.0026° here.
    const p = busAheadAt(road, t, t, t + 20_000);
    expect(p.at[0] - 34.77).toBeGreaterThan(0.002);
    expect(p.at[0] - 34.77).toBeLessThan(0.0028);
  });

  it('with no live position, puts the bus on its road by the timetable and its delay', () => {
    const trip = {
      geometry: road,
      stops: [
        { name: 'א', lng: 34.77, lat: 32.07, time: new Date(t).toISOString() },
        { name: 'ב', lng: 34.78, lat: 32.07, time: new Date(t + 4 * 60_000).toISOString() },
      ],
    };
    expect(tripPositionAt(trip, t - 60_000)?.[0]).toBeCloseTo(34.77, 5);
    expect(tripPositionAt(trip, t + 2 * 60_000)?.[0]).toBeCloseTo(34.775, 3);
    // Two minutes late: at t+2 it is only leaving its first stop.
    expect(tripPositionAt(trip, t + 2 * 60_000, 2 * 60_000)?.[0]).toBeCloseTo(34.77, 4);
    expect(tripPositionAt(trip, t + 10 * 60_000)).toBeNull();
    expect(tripPositionAt(null, t)).toBeNull();
  });
});
