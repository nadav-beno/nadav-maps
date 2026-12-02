import { describe, expect, it } from 'vitest';
import { formatStars, isReviewable, normalizeSummary, parseTakeoutReviews, tagsFor } from './reviews.ts';

describe('parseTakeoutReviews', () => {
  it('reads the current GeoJSON shape', () => {
    const json = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [34.7741, 32.0787] },
          properties: {
            date: '2024-05-01T10:00:00.000Z',
            five_star_rating_published: 5,
            google_maps_url: 'http://maps.google.com/?cid=1',
            location: { address: 'דיזנגוף 100, תל אביב', country_code: 'IL', name: 'קפה דוגמה' },
            review_text_published: '  קפה מעולה  ',
          },
        },
        // No stars (a question answered, not a review): skipped.
        { type: 'Feature', geometry: { type: 'Point', coordinates: [34.8, 32.1] }, properties: { location: { name: 'X' } } },
        // Unknown position: skipped.
        { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { five_star_rating_published: 4, location: { name: 'Y' } } },
      ],
    };
    expect(parseTakeoutReviews(json)).toEqual([
      { name: 'קפה דוגמה', address: 'דיזנגוף 100, תל אביב', lng: 34.7741, lat: 32.0787, stars: 5, body: 'קפה מעולה', date: '2024-05-01T10:00:00.000Z' },
    ]);
  });

  it('reads the older shape', () => {
    const json = {
      features: [
        {
          geometry: { coordinates: [0, 0] },
          properties: {
            Published: '2019-03-02T08:00:00Z',
            'Star Rating': 3,
            'Review Comment': 'OK',
            Location: { 'Business Name': 'Old Place', Address: 'Somewhere', 'Geo Coordinates': { Latitude: '31.5', Longitude: '35.1' } },
          },
        },
      ],
    };
    expect(parseTakeoutReviews(json)).toEqual([{ name: 'Old Place', address: 'Somewhere', lng: 35.1, lat: 31.5, stars: 3, body: 'OK', date: '2019-03-02T08:00:00.000Z' }]);
  });

  it('rejects files that are not a reviews export', () => {
    expect(() => parseTakeoutReviews({ hello: 1 })).toThrow('format');
  });
});

describe('normalizeSummary', () => {
  it('cleans what the server sends', () => {
    const s = normalizeSummary({
      count: 4,
      avg: 4.25,
      hist: [0, 0, 1, 1, 2],
      tags: { tasty: 3, nope: 9, friendly: 1 },
      reviews: [
        { id: 'a', stars: 5, tags: ['tasty', 'bad'], body: ' יופי ', created_at: '2026-12-01', source: 'app', mine: true },
        { id: 'b', stars: 9 },
      ],
    });
    expect(s.avg).toBe(4.25);
    expect(s.tags).toEqual([['tasty', 3], ['friendly', 1]]);
    expect(s.reviews).toEqual([{ id: 'a', stars: 5, tags: ['tasty'], body: 'יופי', created_at: '2026-12-01', source: 'app', mine: true }]);
  });

  it('copes with nothing', () => {
    expect(normalizeSummary(null)).toEqual({ count: 0, avg: null, hist: [0, 0, 0, 0, 0], tags: [], reviews: [] });
  });
});

describe('helpers', () => {
  it('formats like Google', () => {
    expect(formatStars(4.25)).toBe('4.3');
    expect(formatStars(5)).toBe('5.0');
  });

  it('offers "tasty" only for food', () => {
    expect(tagsFor({ key: 'amenity', value: 'restaurant' })).toContain('tasty');
    expect(tagsFor({ key: 'shop', value: 'hardware' })).not.toContain('tasty');
  });

  it('rates businesses, not pins or streets', () => {
    expect(isReviewable({ id: 'ovt:1' })).toBe(true);
    expect(isReviewable({ id: 'osm:n1', category: { key: 'amenity', value: 'cafe' } })).toBe(true);
    expect(isReviewable({ id: 'osm:w1', category: { key: 'highway', value: 'residential' } })).toBe(false);
    expect(isReviewable({ id: 'pt:34.7,32.1' })).toBe(false);
    expect(isReviewable({ id: 'osm:n2', category: { key: 'amenity', value: 'bench' } })).toBe(false);
  });
});
