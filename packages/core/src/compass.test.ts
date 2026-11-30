import { describe, expect, it } from 'vitest';
import { beamSpread, headingFrom, smoothHeading, turnBetween } from './compass.ts';

describe('compass', () => {
  it('reads the iPhone heading as is', () => {
    expect(headingFrom({ webkitCompassHeading: 90, alpha: 10, absolute: false })).toBe(90);
  });
  it('turns Android alpha (counter-clockwise) into a clockwise heading', () => {
    expect(headingFrom({ alpha: 90, absolute: true })).toBe(270);
    expect(headingFrom({ alpha: 0, absolute: true })).toBe(0);
  });
  it('ignores a relative alpha and a missing or unknown reading', () => {
    expect(headingFrom({ alpha: 90, absolute: false })).toBeNull();
    expect(headingFrom({ alpha: null, absolute: true })).toBeNull();
    expect(headingFrom({ webkitCompassHeading: -1, alpha: null, absolute: false })).toBeNull();
  });
  it('adds the screen rotation of a phone held sideways', () => {
    expect(headingFrom({ webkitCompassHeading: 350, alpha: null, absolute: false }, 90)).toBe(80);
    expect(headingFrom({ alpha: 90, absolute: true }, -90)).toBe(180);
  });
  it('turns the short way round', () => {
    expect(turnBetween(350, 10)).toBe(20);
    expect(turnBetween(10, 350)).toBe(-20);
    const s = smoothHeading(355, 5);
    expect(s > 355 || s < 5).toBe(true);
    expect(smoothHeading(null, 370)).toBe(10);
  });
  it('follows a big turn quickly and damps jitter', () => {
    expect(smoothHeading(0, 90)).toBeCloseTo(63);
    expect(smoothHeading(0, 10)).toBeCloseTo(3);
  });
  it('widens the beam when the compass is unsure', () => {
    expect(beamSpread(10)).toBe('narrow');
    expect(beamSpread(25)).toBe('mid');
    expect(beamSpread(45)).toBe('wide');
    expect(beamSpread(null)).toBe('mid');
    expect(beamSpread(-1)).toBe('mid');
  });
});
