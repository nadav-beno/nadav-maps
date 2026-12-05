import { describe, expect, it } from 'vitest';
import { idlePollMs, tabTimeWorthAsking } from './poll.ts';

describe('idlePollMs', () => {
  it('keeps the normal pace while the map is in use or a vehicle is followed', () => {
    expect(idlePollMs(8000, 30_000)).toBe(8000);
    expect(idlePollMs(8000, 30 * 60_000, true)).toBe(8000);
  });
  it('slows down on an untouched map, then nearly stops', () => {
    expect(idlePollMs(8000, 3 * 60_000)).toBe(24_000);
    expect(idlePollMs(30_000, 3 * 60_000)).toBe(60_000);
    expect(idlePollMs(8000, 15 * 60_000)).toBe(120_000);
  });
});

describe('tabTimeWorthAsking', () => {
  it('skips walking and cycling times for long trips only', () => {
    expect(tabTimeWorthAsking('walk', 3)).toBe(true);
    expect(tabTimeWorthAsking('walk', 40)).toBe(false);
    expect(tabTimeWorthAsking('bike', 40)).toBe(true);
    expect(tabTimeWorthAsking('bike', 90)).toBe(false);
    expect(tabTimeWorthAsking('car', 900)).toBe(true);
    expect(tabTimeWorthAsking('transit', 900)).toBe(true);
  });
});
