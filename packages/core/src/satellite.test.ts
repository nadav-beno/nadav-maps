import { describe, expect, it } from 'vitest';
import { ESRI_IMAGERY_URL, satelliteSource, satelliteTileSize } from './satellite.ts';

const EOX = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg';

describe('satelliteSource', () => {
  it('is off without a template', () => {
    expect(satelliteSource('', 'k')).toBeNull();
  });
  it('uses Sentinel-2 to zoom 15 without a key', () => {
    const s = satelliteSource(EOX)!;
    expect(s.tiles).toBe(EOX);
    expect(s.maxzoom).toBe(15);
    expect(s.detailed).toBe(false);
  });
  it('switches to Esri World Imagery with a key', () => {
    const s = satelliteSource(EOX, ' a b ')!;
    expect(s.tiles).toBe(`${ESRI_IMAGERY_URL}?token=a%20b`);
    expect(s.maxzoom).toBe(19);
    expect(s.attribution).toContain('Esri');
    expect(s.detailed).toBe(true);
  });
});

describe('satelliteTileSize', () => {
  it('asks for one zoom deeper on sharp screens', () => {
    expect(satelliteTileSize(1)).toBe(256);
    expect(satelliteTileSize(2)).toBe(128);
    expect(satelliteTileSize(3)).toBe(128);
  });
});
