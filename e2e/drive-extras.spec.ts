import { expect, test, type Page } from '@playwright/test';
import { encodePolyline } from '../packages/core/src/polyline.ts';
import { ROUTE_LINE, stubNetwork } from './stubs.ts';

/**
 * Round 7 (from Waze and Google Maps): the drive summary, my car on the map and the voice, the
 * overspeed chime, railway crossings and speed bumps, a faster way with live traffic, when to
 * leave, street-level photos (Mapillary) and offline maps.
 */

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPhfDwAEhgIAAOCzvQAAAABJRU5ErkJggg==', 'base64');

test.use({ geolocation: { latitude: 32.0787, longitude: 34.7741 }, permissions: ['geolocation'] });

test.beforeEach(async ({ page }) => {
  await stubNetwork(page);
});

/**
 * A railway crossing in the middle of the route's second stretch, about 750 m in: the preview
 * (25 m/s) warns about it some 25 s after it starts, well inside the time a slow runner allows.
 */
async function stubRoadFeatures(page: Page) {
  const mid: [number, number] = [(ROUTE_LINE[1][0] + ROUTE_LINE[2][0]) / 2, (ROUTE_LINE[1][1] + ROUTE_LINE[2][1]) / 2];
  await page.route('**/data/il/cameras.json', (r) => r.fulfill({ json: { v: 1, built: '2026-12-01T00:00:00Z', cameras: [{ id: 'osm:n9', k: 'rail_crossing', p: mid }] } }));
}

test('drive: a railway crossing is announced, speeding chimes, and the arrival card sums up the drive', async ({ page }) => {
  // The whole route (1.7 km) takes the preview about 70 s.
  test.setTimeout(180_000);
  await stubRoadFeatures(page);
  await page.goto('./?route=me;34.7918,32.0745&mode=car');
  // The preview drives at 90 km/h where the limit is 50.
  await page.getByRole('button', { name: 'תצוגה מקדימה' }).click();
  await expect(page.locator('.nav-alert')).toContainText('מעבר מסילת רכבת', { timeout: 90_000 });
  expect(await page.evaluate(() => (window as unknown as { nmChimes?: number }).nmChimes ?? 0)).toBeGreaterThan(0);
  const summary = page.getByRole('region', { name: 'סיכום הנסיעה' });
  await expect(summary).toBeVisible({ timeout: 90_000 });
  await expect(summary).toContainText('מרחק');
  await expect(summary).toContainText('מהירות מרבית');
  await expect(summary).toContainText('עברת את המהירות המותרת');
  await expect(summary).toContainText('התרענו לך');
});

test('navigation settings: my car, the voice and the chime are remembered', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'תפריט' }).click();
  await page.getByRole('button', { name: 'הגדרות ניווט' }).click();
  await page.getByRole('button', { name: 'ג׳יפ' }).click();
  await expect(page.getByRole('button', { name: 'ג׳יפ' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('מהירות דיבור').selectOption('1.15');
  await page.getByLabel('צפצוף כשעוברים את המהירות המותרת').uncheck();
  await page.getByLabel('התראות על מעברי רכבת ובמפרים').uncheck();
  const saved = await page.evaluate(() => [localStorage.getItem('nm:nav:settings'), localStorage.getItem('nm:nav:alerts')]);
  expect(saved[0]).toContain('"vehicle":"jeep"');
  expect(saved[0]).toContain('"voiceRate":1.15');
  expect(saved[0]).toContain('"speedChime":false');
  expect(saved[1]).toContain('"road":false');
});

/** Valhalla: a 15-minute route and, via the north, a longer one; HERE: the northern way is much faster now. */
async function stubSlowRoute(page: Page) {
  const north: [number, number][] = [ROUTE_LINE[0], [34.7745, 32.083], [34.79, 32.083], ROUTE_LINE[3]];
  const trip = (line: [number, number][], s: number) => ({
    legs: [{ shape: encodePolyline(line, 6), maneuvers: [{ type: 1, street_names: ['דיזנגוף'], length: 1, time: s / 2, begin_shape_index: 0 }, { type: 10, street_names: ['ז׳בוטינסקי'], length: 1, time: s / 2, begin_shape_index: 1 }, { type: 4, length: 0, time: 0, begin_shape_index: line.length - 1 }] }],
    summary: { length: 2, time: s },
  });
  await page.route('https://valhalla1.openstreetmap.de/route', (r) => {
    if ((r.request().postData() ?? '').includes('"format":"osrm"')) return r.fulfill({ json: { routes: [] } });
    return r.fulfill({ json: { trip: trip(ROUTE_LINE, 900), alternates: [{ trip: trip(north, 1000) }] } });
  });
  const asked: string[] = [];
  await page.route('https://router.hereapi.com/v8/routes**', (r) => {
    const url = new URL(r.request().url());
    asked.push(url.search);
    const viaNorth = url.searchParams.getAll('via').some((v) => Number(v.split(',')[0]) > 32.081);
    const duration = viaNorth ? 600 : 1500;
    return r.fulfill({ json: { routes: [{ id: 'r', sections: [{ id: 's', type: 'vehicle', summary: { duration, length: 2000, baseDuration: 800, typicalDuration: 1000 } }] }] }, headers: cors });
  });
  return asked;
}

test('traffic: a faster way is offered while driving, and taking it switches the route', async ({ page }) => {
  test.setTimeout(90_000);
  const asked = await stubSlowRoute(page);
  await page.goto('./?here=test&route=me;34.7918,32.0745&mode=car');
  await page.getByRole('button', { name: 'תצוגה מקדימה' }).click();
  const offer = page.getByRole('dialog', { name: 'דרך מהירה יותר' });
  await expect(offer).toBeVisible({ timeout: 40_000 });
  await expect(offer).toContainText('חוסכת 15 דק׳');
  await expect(page.locator('.nav-note')).toContainText('HERE');
  // The nav sheet re-renders every second while driving, which a busy runner can turn into a
  // button that never looks "stable" to a pointer click; the tap itself is what we test here.
  await offer.getByRole('button', { name: 'מעבר' }).dispatchEvent('click');
  await expect(offer).toBeHidden();
  // The line ahead is now the northern way (declining would have kept the first one).
  const northern = () =>
    page.evaluate(() => {
      type Src = { serialize(): { data: { geometry?: { coordinates: [number, number][] } } } };
      const map = (window as unknown as { map: { getSource(id: string): Src | undefined } }).map;
      return (map.getSource('nav-route')?.serialize().data.geometry?.coordinates ?? []).some((c) => Math.abs(c[1] - 32.083) < 1e-4);
    });
  await expect.poll(northern, { timeout: 15_000 }).toBe(true);
  expect(asked.length).toBeGreaterThan(2);
});

test('when to leave: arriving by a time gives the time to leave, with traffic', async ({ page }) => {
  await page.goto('./?here=test&route=me;34.7918,32.0745&mode=car');
  await page.getByRole('button', { name: 'מתי לצאת כדי להגיע בזמן?' }).click();
  const planner = page.getByRole('region', { name: 'מתי לצאת' });
  await expect(planner.getByRole('status')).toContainText('צאו עד');
  await expect(planner).toContainText('בתנועה הצפויה');
  await expect(planner.getByRole('button', { name: 'תזכורת ביומן' })).toBeVisible();
  // An arrival in a few minutes: leave now.
  const soon = new Date(Date.now() + 3 * 60_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  await planner.locator('input[type="datetime-local"]').fill(soon);
  await expect(planner.getByRole('status')).toContainText('כדאי לצאת עכשיו');
});

/** Mapillary: two photos near Azrieli (one looking at it), coverage tiles empty. */
async function stubMapillary(page: Page) {
  const asked: string[] = [];
  await page.route('https://graph.mapillary.com/**', (r) => {
    asked.push(r.request().url());
    const t = Date.parse('2025-06-01');
    return r.fulfill({
      json: {
        data: [
          { id: '111', thumb_256_url: 'https://scontent.mly.test/a.jpg', thumb_1024_url: 'https://scontent.mly.test/a-1024.jpg', computed_geometry: { type: 'Point', coordinates: [34.7917, 32.0744] }, captured_at: t, computed_compass_angle: 40, is_pano: false, creator: { username: 'dana' } },
          { id: '222', thumb_256_url: 'https://scontent.mly.test/b.jpg', computed_geometry: { type: 'Point', coordinates: [34.7915, 32.0742] }, captured_at: t, computed_compass_angle: 220, is_pano: false },
        ],
      },
      headers: cors,
    });
  });
  await page.route('https://scontent.mly.test/**', (r) => r.fulfill({ body: PIXEL, contentType: 'image/png' }));
  await page.route('https://tiles.mapillary.com/**', (r) => r.fulfill({ status: 204, body: '', headers: cors }));
  return asked;
}

test('street view: a street photo on the place card opens the viewer; the layer can be turned on', async ({ page }) => {
  const asked = await stubMapillary(page);
  await page.goto('./?mapillary=test&place=osm:n2002#17/32.0745/34.7918');
  const card = page.getByRole('region', { name: 'תמונות רחוב' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('© Mapillary · dana');
  expect(asked.some((u) => u.includes('/images?') && u.includes('access_token=test'))).toBe(true);
  await card.getByRole('button').click();
  const viewer = page.getByRole('dialog', { name: 'תמונות רחוב' });
  await expect(viewer).toBeVisible();
  await expect(viewer).toContainText('© Mapillary');
  await viewer.getByRole('button', { name: 'סגירה' }).click();
  await expect(viewer).toBeHidden();

  await page.getByRole('button', { name: 'שכבות' }).click();
  await page.getByRole('button', { name: 'תמונות רחוב' }).click();
  await expect(page.getByText('הקווים הירוקים הם רחובות שצולמו')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('nm:streetview:layer'))).toBe('true');
});

test('street view: nothing shows without a token', async ({ page }) => {
  await page.goto('./?place=osm:n2002#17/32.0745/34.7918');
  await expect(page.getByRole('heading', { name: 'עזריאלי' }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'תמונות רחוב' })).toHaveCount(0);
});

test('offline maps: the area on the map downloads and is listed', async ({ page }) => {
  test.setTimeout(60_000);
  await page.route('https://tiles.openfreemap.org/fonts/**', (r) => r.fulfill({ body: Buffer.alloc(8), contentType: 'application/x-protobuf' }));
  await page.goto('./#15/32.0787/34.7741');
  await page.getByRole('button', { name: 'תפריט' }).click();
  await page.getByRole('button', { name: 'מפות אופליין' }).click();
  await page.getByRole('button', { name: 'הורדת אזור מהמפה' }).click();
  await expect(page.locator('.offline-pick-info')).toContainText('כל הרחובות והשמות');
  await page.getByRole('button', { name: 'הורדה' }).click();
  await expect(page.locator('.offline-area')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByText('זמין עכשיו גם בלי אינטרנט')).toBeVisible();
  const saved = await page.evaluate(async () => {
    const c = await caches.open('offline-maps-v1');
    const keys = (await c.keys()).map((r) => r.url);
    return { tiles: keys.filter((k) => k.startsWith('https://offline.invalid/omt/')).length, z14: keys.some((k) => k.includes('/omt/14/')), index: keys.includes('https://tiles.openfreemap.org/planet') };
  });
  expect(saved.tiles).toBeGreaterThan(14);
  expect(saved.z14).toBe(true);
  expect(saved.index).toBe(true);
  // Deleting it empties the cache.
  await page.getByRole('button', { name: /^מחיקת / }).click();
  await expect(page.locator('.offline-area')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => caches.has('offline-maps-v1'))).toBe(false);
});

test.describe('offline maps: the service worker', () => {
  test.use({ serviceWorkers: 'allow' });

  test('answers saved tiles and byte ranges of a saved places file without a connection', async ({ page, context, baseURL }) => {
    test.skip(test.info().project.name !== 'desktop', 'one browser is enough');
    await page.goto('./');
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
      return !!reg.active;
    });
    const file = `${baseURL}data/il/places.pmtiles`;
    await page.evaluate(async (file) => {
      const c = await caches.open('offline-maps-v1');
      await c.put('https://offline.invalid/omt/14/9775/6640', new Response('TILE'));
      await c.put(file, new Response(new Uint8Array(Array.from({ length: 100 }, (_, i) => i))));
    }, file);
    await context.setOffline(true);
    const got = await page.evaluate(async (file) => {
      const tile = await fetch('https://tiles.openfreemap.org/planet/20990101_000000_pt/14/9775/6640.pbf').then((r) => r.text());
      const res = await fetch(file, { headers: { Range: 'bytes=10-19' } });
      return { tile, status: res.status, range: res.headers.get('content-range'), bytes: [...new Uint8Array(await res.arrayBuffer())] };
    }, file);
    await context.setOffline(false);
    expect(got.tile).toBe('TILE');
    expect(got.status).toBe(206);
    expect(got.range).toBe('bytes 10-19/100');
    expect(got.bytes).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  });
});
