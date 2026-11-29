import { expect, test, type Page } from '@playwright/test';
import { stubNetwork } from './stubs.ts';

/**
 * "Your bus" in a transit trip, like Moovit: the live arrival of the exact trip the plan takes,
 * on the option, in the steps, on the map, and while navigating to the stop.
 */

// The fixture's boarding stop for line 18 (transit-fixture.ts STOP_A), and the trip's origin.
const STOP_A = { lat: 32.0779, lon: 34.7752 };
const START = { latitude: 32.0787, longitude: 34.7741 };
const SHOTS = process.env.SHOTS;

const py = (t: number) => `${new Date(t + 2 * 3600_000).toISOString().slice(0, 19).replace('T', ' ')}+02:00`;

/** curlbus at the boarding stop: line 18 five minutes away with its GPS position, and another line. */
async function stubStop(page: Page, asked: string[]) {
  await page.route('https://curlbus.app/**', (r) => {
    const url = new URL(r.request().url());
    asked.push(url.pathname);
    const cors = { 'access-control-allow-origin': '*' };
    if (url.pathname === '/nearby') return r.fulfill({ json: [{ code: '21400', name: { HE: 'דיזנגוף/ארלוזורוב' }, distance: 20, location: STOP_A }], headers: cors });
    const now = Date.now();
    const visit = (line: string, inS: number, extra: Record<string, unknown> = {}) => ({
      timestamp: py(now - 15_000),
      stop_code: '21400',
      line_name: line,
      eta: py(now + inS * 1000),
      vehicle_ref: null,
      location: null,
      static_info: { route: { destination: { name: { HE: 'תחנה מרכזית' } }, agency: { name: { HE: 'דן' } } } },
      ...extra,
    });
    return r.fulfill({
      json: { errors: null, visits: { '21400': [visit('18', 330, { vehicle_ref: '7701355', location: { lat: 32.0815, lon: 34.7705 } }), visit('5', 120)] } },
      headers: cors,
    });
  });
}

test.beforeEach(async ({ page, context }) => {
  await stubNetwork(page);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(START);
});

test('your bus: live arrival on the option and the steps, the bus on the map, and in navigation', async ({ page }, info) => {
  test.setTimeout(60_000);
  const asked: string[] = [];
  await stubStop(page, asked);
  await page.goto('./?route=me;34.7918,32.0745&mode=transit');
  const first = page.locator('.transit-option').first();
  await expect(first).toContainText('18');
  // Line 18's own trip, not line 5 which comes sooner: its time, and how far the bus is.
  const live = first.locator('.my-bus');
  await expect(live).toContainText(/18 מגיע בעוד [56] דק׳/, { timeout: 15_000 });
  await expect(live).toContainText('מהתחנה');
  expect(asked).toContain('/nearby');
  // The bus is on the map, with its line number.
  const onMap = () =>
    page.evaluate(() => {
      const map = (window as unknown as { map: { getSource(id: string): unknown; querySourceFeatures(id: string): { properties: { line: string } }[] } }).map;
      return map.getSource('dir-bus') ? map.querySourceFeatures('dir-bus').map((f) => f.properties.line) : [];
    });
  await expect.poll(onMap).toContain('18');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${info.project.name}-1-options.png` });
  // Tapping the live line frames the bus and the stop.
  await live.click();
  // The steps show it under the ride, and the start button stays in reach below them.
  await first.click();
  await expect(page.locator('.tr-steps .my-bus')).toContainText('18 מגיע');
  await expect(page.locator('.route-actions').getByRole('button', { name: 'יציאה לדרך' })).toBeInViewport();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${info.project.name}-2-steps.png` });
  // Navigating: walking to the stop, the banner follows the real bus.
  await page.locator('.route-actions').getByRole('button', { name: 'יציאה לדרך' }).click();
  const banner = page.locator('.tnav-banner');
  await expect(banner).toContainText('הליכה לתחנה דיזנגוף/ארלוזורוב');
  await expect(banner.locator('.my-bus')).toContainText(/18 מגיע בעוד [56] דק׳/, { timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => {
    const map = (window as unknown as { map: { getSource(id: string): unknown; querySourceFeatures(id: string): unknown[] } }).map;
    return map.getSource('tnav-bus') ? map.querySourceFeatures('tnav-bus').length : 0;
  })).toBeGreaterThan(0);
  if (SHOTS) {
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-3-nav.png` });
  }
  await page.getByRole('button', { name: 'יציאה' }).click();
  await expect(banner).toHaveCount(0);
});

test('your bus: says so plainly when the feed has nothing for that trip', async ({ page }) => {
  await page.route('https://curlbus.app/**', (r) => {
    const cors = { 'access-control-allow-origin': '*' };
    if (new URL(r.request().url()).pathname === '/nearby') return r.fulfill({ json: [{ code: '21400', distance: 20, location: STOP_A }], headers: cors });
    return r.fulfill({ json: { errors: null, visits: { '21400': [] } }, headers: cors });
  });
  await page.goto('./?route=me;34.7918,32.0745&mode=transit');
  await expect(page.locator('.transit-option').first().locator('.my-bus.none')).toContainText('לפי לוח הזמנים', { timeout: 15_000 });
});
