import { describe, expect, it } from 'vitest';
import { estimateBytes, formatBytes, offlineTileKey, offlineZoom, tileCount, tileRange, tilesIn, tileUrl } from './offline.ts';
import type { BBox } from './types.ts';

const telAviv: BBox = [34.74, 32.03, 34.85, 32.13];
const israel: BBox = [34.2, 29.45, 35.95, 33.35];

describe('offline areas', () => {
  it('finds the tiles that cover an area', () => {
    expect(tileRange(telAviv, 0)).toEqual({ x0: 0, x1: 0, y0: 0, y1: 0 });
    // Tel Aviv at zoom 14 sits around x 9775, y 6640.
    const r = tileRange(telAviv, 14);
    expect(r.x0).toBeGreaterThan(9760);
    expect(r.x1).toBeLessThan(9790);
    expect(r.y0).toBeLessThan(r.y1);
    expect([...tilesIn(telAviv, 0, 14)].length).toBe(tileCount(telAviv, 0, 14));
  });

  it('saves a city at street level and a country less deep', () => {
    expect(offlineZoom(telAviv)).toBe(14);
    const z = offlineZoom(israel)!;
    expect(z).toBeGreaterThanOrEqual(11);
    expect(z).toBeLessThan(14);
    expect(offlineZoom([-20, -40, 60, 40])).toBeNull();
    expect(estimateBytes(telAviv, 14)).toBeGreaterThan(1e6);
  });

  it('caches tiles without the tile set version', () => {
    expect(offlineTileKey('https://tiles.openfreemap.org/planet/20251001_001001_pt/14/9786/6636.pbf')).toBe('https://offline.invalid/omt/14/9786/6636');
    expect(offlineTileKey('https://tiles.openfreemap.org/planet')).toBeNull();
    expect(tileUrl('https://t/{z}/{x}/{y}.pbf', 3, 4, 5)).toBe('https://t/3/4/5.pbf');
    expect(formatBytes(12_400_000)).toBe('12 MB');
    expect(formatBytes(1_400_000_000)).toBe('1.4 GB');
  });
});
