import { describe, expect, it } from 'vitest';
import { bestStreetImage, mapillaryNearUrl, mapillaryTiles, parseStreetImages } from './mapillary.ts';

describe('mapillary', () => {
  it('builds the coverage tiles and a small box query', () => {
    expect(mapillaryTiles('MLY|1|a')).toBe('https://tiles.mapillary.com/maps/vtp/mly1_public/2/{z}/{x}/{y}?access_token=MLY%7C1%7Ca');
    const u = new URL(mapillaryNearUrl('t', [34.78, 32.08], 50));
    const [w, s, e, n] = u.searchParams.get('bbox')!.split(',').map(Number);
    expect(e - w).toBeLessThan(0.002);
    expect(n - s).toBeLessThan(0.001);
    expect(u.searchParams.get('fields')).toContain('thumb_256_url');
  });

  it('reads images nearest first and picks one that looks at the place', () => {
    const at: [number, number] = [34.78, 32.08];
    const list = parseStreetImages(
      {
        data: [
          { id: '1', thumb_256_url: 'a', computed_geometry: { coordinates: [34.7801, 32.0799] }, captured_at: Date.parse('2025-01-01'), computed_compass_angle: 200 },
          { id: '2', thumb_256_url: 'b', geometry: { coordinates: [34.7802, 32.0799] }, captured_at: Date.parse('2025-01-01'), compass_angle: 330 },
          { id: '3', computed_geometry: { coordinates: [34.78, 32.08] } },
        ],
      },
      at,
    );
    expect(list.map((i) => i.id)).toEqual(['1', '2']);
    expect(list[0].capturedAt).toBe('2025-01-01T00:00:00.000Z');
    // Photo 1 faces away (south-west) from the place, photo 2 faces it (north-west).
    expect(bestStreetImage(list, at)?.id).toBe('2');
  });
});
