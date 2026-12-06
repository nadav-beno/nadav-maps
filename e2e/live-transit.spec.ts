import { expect, test } from '@playwright/test';
import { stubCurlbus, stubNetwork } from './stubs.ts';
import { curlbusNearby, curlbusVisits } from './curlbus-fixture.ts';
import { strideLocations, strideRoutes } from './vehicles-fixture.ts';

test.beforeEach(async ({ page }) => {
  await stubNetwork(page);
});

type MapLike = {
  getSource(id: string): unknown;
  querySourceFeatures(id: string): { properties: Record<string, unknown> }[];
  project(p: [number, number]): { x: number; y: number };
  getCanvas(): HTMLCanvasElement;
};

const vehicles = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const map = (window as unknown as { map: MapLike }).map;
    if (!map.getSource('live-vehicles')) return [];
    return [...new Set(map.querySourceFeatures('live-vehicles').map((f) => String(f.properties.line)))].sort();
  });

test('live transit: GPS buses and a moving tram appear when turned on, and a bus opens its card', async ({ page }) => {
  test.setTimeout(90_000);
  const stride: string[] = [];
  page.on('request', (r) => r.url().includes('open-bus-stride-api') && stride.push(r.url()));
  // Centred a little west so bus 18 is not under the left column of map buttons on phones.
  await page.goto('./#15/32.076/34.7805');
  await page.getByRole('button', { name: 'שכבות' }).click();
  await page.getByRole('button', { name: 'תחבורה ציבורית', exact: true }).click();
  // The transit lines alone show no vehicles: live transit is its own switch.
  await page.waitForTimeout(1000);
  expect(stride).toEqual([]);
  await page.getByRole('button', { name: 'הצגת תחבורה בזמן אמת' }).click();
  // Two GPS buses (lines 18, 25) and the light rail from Transitous; the timetable bus is dropped where GPS exists.
  await expect.poll(() => vehicles(page), { timeout: 15_000 }).toEqual(['18', '25', 'R']);
  expect(stride.some((u) => u.includes('/siri_vehicle_locations/list'))).toBe(true);

  // Tap bus 18 where the map draws it, centred so the map buttons on the left (layers, planes, ships, weather) can't cover it.
  await page.getByRole('region', { name: 'לוח מידע' }).getByRole('button', { name: 'חזרה' }).click();
  await page.evaluate(() => (window as unknown as { map: { jumpTo(o: { center: [number, number] }): void } }).map.jumpTo({ center: [34.779, 32.0775] }));
  await expect.poll(() => vehicles(page)).toContain('18');
  // Tap where the map draws bus 18 right now (it glides between fixes), again if a slow runner
  // let it move between reading its place and the tap.
  const heading = page.getByRole('heading', { name: /לכיוון ת\. מרכזית בת ים/ });
  await expect(async () => {
    const pt = await page.evaluate(() => {
      const map = (window as unknown as { map: MapLike }).map;
      const bus = map.querySourceFeatures('live-vehicles').find((f) => String(f.properties.line) === '18') as
        | { geometry?: { coordinates?: [number, number] } }
        | undefined;
      const p = map.project(bus?.geometry?.coordinates ?? [34.779, 32.0775]);
      const r = map.getCanvas().getBoundingClientRect();
      return { x: r.left + p.x, y: r.top + p.y };
    });
    await page.mouse.click(pt.x, pt.y);
    await expect(heading).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByText('מיקום GPS שהאוטובוס דיווח')).toBeVisible();
  await expect(page.getByText('דן', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'עקבו אחרי הרכב' }).click();
  await expect(page.getByRole('button', { name: 'מפסיקים לעקוב' })).toHaveAttribute('aria-pressed', 'true');
});

test('live transit: a slow GPS feed does not hold the map back, and the GPS buses replace the estimates when they come', async ({ page }) => {
  test.setTimeout(90_000);
  // Open Bus answers only when the test lets it, like a slow Stride.
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('https://open-bus-stride-api.hasadna.org.il/**', async (r) => {
    const path = new URL(r.request().url()).pathname;
    const cors = { 'access-control-allow-origin': '*' };
    if (path === '/siri_vehicle_locations/list') {
      await held;
      return r.fulfill({ json: strideLocations(), headers: cors });
    }
    if (path === '/gtfs_routes/list') return r.fulfill({ json: strideRoutes(), headers: cors });
    return r.fulfill({ status: 404, body: '', headers: cors });
  });
  await page.goto('./#15/32.076/34.7805');
  await page.getByRole('button', { name: 'תפריט' }).click();
  await page.getByRole('button', { name: 'תחבורה ציבורית בזמן אמת' }).click();
  // The light rail from Transitous shows without waiting for Open Bus.
  await expect.poll(() => vehicles(page), { timeout: 10_000 }).toContain('R');
  // Open Bus still quiet after a few seconds: Transitous's timetable bus stands in.
  await expect.poll(() => vehicles(page), { timeout: 10_000 }).toEqual(['5', 'R']);
  // The GPS buses arrive and take the estimate's place.
  release();
  await expect.poll(() => vehicles(page), { timeout: 15_000 }).toEqual(['18', '25', 'R']);
});

test('live transit is off at launch, even for someone who had it on, and the map button turns it off', async ({ page }) => {
  // Three loads and live vehicles: phone runners in CI need longer than the default 30 s.
  test.setTimeout(90_000);
  const live: string[] = [];
  page.on('request', (r) => (r.url().includes('open-bus-stride-api') || r.url().includes('/map/trips')) && live.push(r.url()));
  // Saved before live transit had its own switch: the transit layer was left on for good.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('nm:mapLayers', JSON.stringify({ transit: true, bike: false, buildings3d: true }));
      sessionStorage.setItem('seeded', '1');
    }
  });
  await page.goto('./#15/32.076/34.783');
  await expect(page.getByRole('button', { name: 'שכבות' })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(live).toEqual([]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nm:mapLayers') ?? '{}').transit)).toBe(false);
  await expect(page.getByRole('button', { name: 'הסתרת תחבורה בזמן אמת' })).toHaveCount(0);

  // Turned on from the menu: vehicles come, and a map button turns them off again.
  await page.getByRole('button', { name: 'תפריט' }).click();
  await page.getByRole('button', { name: 'תחבורה ציבורית בזמן אמת' }).click();
  await expect.poll(() => vehicles(page), { timeout: 15_000 }).toContain('18');
  await page.getByRole('button', { name: 'הסתרת תחבורה בזמן אמת' }).click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { map: MapLike }).map.getSource('live-vehicles'))).toBe(false);
  await expect(page.getByRole('button', { name: 'הסתרת תחבורה בזמן אמת' })).toHaveCount(0);

  // Not remembered: a reload starts with it off.
  live.length = 0;
  await page.reload();
  await expect(page.getByRole('button', { name: 'שכבות' })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(live).toEqual([]);
});

test('live arrivals: a stop shows when each bus arrives, and the bus can be shown on the map', async ({ page }) => {
  test.setTimeout(90_000);
  const asked: string[] = [];
  await stubCurlbus(page, asked);
  await page.goto('./#16/32.0779/34.7752');
  await page.getByRole('button', { name: 'תפריט' }).click();
  await page.getByRole('button', { name: 'יציאות קרובות' }).click();
  const rows = page.locator('.departure');
  // Live predictions (SIRI via curlbus) for the buses; the passed bus is gone.
  await expect(rows.first().locator('.line-chip')).toContainText('18');
  await expect(rows.first()).toContainText('לכיוון ת. מרכזית בת ים');
  await expect(rows.first().locator('.dep-time')).toHaveClass(/live/);
  await expect(rows.first().locator('.dep-time')).toContainText(/בעוד [23] דק׳/);
  await expect(rows.filter({ hasText: 'מסוף רדינג, תל אביב יפו' })).toHaveCount(1);
  expect(asked.some((u) => u.startsWith('/nearby?'))).toBe(true);
  expect(asked).toContain('/21330+21331');
  // Bus 18 reported where it is: tap to see it on the map, with its arrival at the stop.
  await rows.first().getByRole('button', { name: 'איפה קו 18 עכשיו' }).click();
  await expect(page.getByText(/מגיע לדיזנגוף סנטר בעוד [23] דק׳/)).toBeVisible();
  await expect.poll(() => vehicles(page), { timeout: 15_000 }).toContain('18');
  // That turned live transit on only for this bus: closing its card turns it off again.
  await page.getByRole('region', { name: 'לוח מידע' }).getByRole('button', { name: 'חזרה' }).click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { map: MapLike }).map.getSource('live-vehicles'))).toBe(false);
});

test('live arrivals go through the relay when one is set (curlbus has no CORS)', async ({ page }) => {
  const relayed: { url: string }[] = [];
  await page.route('https://relay.test/flights', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } });
    const body = r.request().postDataJSON() as { url: string };
    relayed.push(body);
    const u = new URL(body.url);
    const json = u.pathname === '/nearby' ? curlbusNearby() : curlbusVisits();
    return r.fulfill({ json, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto('./?flightsrelay=https://relay.test/flights#16/32.0779/34.7752');
  await page.getByRole('button', { name: 'תפריט' }).click();
  await page.getByRole('button', { name: 'יציאות קרובות' }).click();
  await expect(page.locator('.departure').first().locator('.line-chip')).toContainText('18');
  expect(relayed.map((b) => b.url)).toContain('https://curlbus.app/21330+21331');
  expect(relayed.some((b) => b.url.startsWith('https://curlbus.app/nearby?'))).toBe(true);
});
