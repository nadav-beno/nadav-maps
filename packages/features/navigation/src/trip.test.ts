import { describe, expect, it } from 'vitest';
import { addFix, isOver, newTrip, summarize } from './trip.ts';

describe('trip summary', () => {
  it('adds up the drive and skips GPS jumps and poor fixes', () => {
    let t = newTrip(0);
    // ~940 m east every 60 s (~56 km/h), then one wild jump, then a poor fix.
    t = addFix(t, [34.78, 32], 0, 15, 5);
    t = addFix(t, [34.79, 32], 60_000, 16, 5);
    t = addFix(t, [34.8, 32], 120_000, 25, 5);
    t = addFix(t, [35.8, 32], 121_000, 20, 5);
    t = addFix(t, [34.81, 32], 180_000, 15, 200);
    const s = summarize(t, 10 * 60_000);
    expect(s.km).toBeCloseTo(1.9, 1);
    expect(s.minutes).toBe(10);
    expect(s.avgKmh).toBeGreaterThan(50);
    expect(s.avgKmh).toBeLessThan(62);
    expect(s.maxKmh).toBe(90);
  });

  it('says nothing about average speed for a tiny trip', () => {
    expect(summarize(addFix(newTrip(0), [34.78, 32], 0, 3, 5), 60_000).avgKmh).toBeNull();
  });

  it('knows when we are over the limit, with a little hysteresis', () => {
    expect(isOver(50 / 3.6, 50, false)).toBe(false);
    expect(isOver(56 / 3.6, 50, false)).toBe(true);
    expect(isOver(53 / 3.6, 50, true)).toBe(true);
    expect(isOver(53 / 3.6, 50, false)).toBe(false);
    expect(isOver(80 / 3.6, null, false)).toBe(false);
  });
});
