import { describe, expect, it } from 'vitest';
import { applyLiveDeparture, matchDeparture, nextRideIndex, normLine } from './my-bus.ts';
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
