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
  // The transit layer is on, as for someone who rides buses: navigation still hides the others.
  await page.addInitScript(() => localStorage.setItem('nm:mapLayers', JSON.stringify({ transit: true })));
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(START);
});

test('your bus: live arrival on the option and the steps, and the bus on the map', async ({ page }, info) => {
  test.slow();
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
});

test('your bus in navigation: only it, prominent, with its road; the sheet opens and the recenter button stays clear', async ({ page }, info) => {
  // Many steps on a phone viewport; slow CI runners need more than the tripled default.
  test.setTimeout(180_000);
  await stubStop(page, []);
  await page.goto('./?route=me;34.7918,32.0745&mode=transit');
  const first = page.locator('.transit-option').first();
  await expect(first.locator('.my-bus')).toContainText('18 מגיע', { timeout: 15_000 });
  await first.click();
  // Navigating: walking to the stop, the banner follows the real bus.
  const stride: string[] = [];
  page.on('request', (r) => r.url().includes('open-bus-stride-api') && stride.push(r.url()));
  await page.locator('.route-actions').getByRole('button', { name: 'יציאה לדרך' }).click();
  const banner = page.locator('.tnav-banner');
  await expect(banner).toContainText('הליכה לתחנה דיזנגוף/ארלוזורוב');
  // Your bus, big: when it reaches your stop, how many stops it still makes, where it came from.
  const card = banner.locator('.tnav-bus');
  await expect(card).toContainText(/מגיע בעוד [56] דק׳/, { timeout: 15_000 });
  await expect(card).toContainText('עוד תחנה אחת עד אליך');
  await expect(card).toContainText('יצא ממסוף רדינג');
  // On the map: one pulsing pin with its minutes, the road ahead to the stop and the road behind.
  await expect(page.locator('.tnav-mybus')).toHaveCount(1);
  await expect(page.locator('.tnav-mybus-body')).toContainText('18');
  await expect(page.locator('.tnav-mybus-eta')).toContainText(/[56] דק׳/);
  const pathLen = (id: string) =>
    page.evaluate((src) => {
      const map = (window as unknown as { map: { getSource(id: string): { serialize(): { data: { geometry?: { coordinates: unknown[] } } } } | undefined } }).map;
      return map.getSource(src)?.serialize().data.geometry?.coordinates.length ?? 0;
    }, id);
  await expect.poll(() => pathLen('tnav-bus-ahead')).toBeGreaterThan(2);
  await expect.poll(() => pathLen('tnav-bus-past')).toBeGreaterThan(2);
  // No other live buses while navigating, and none fetched (the transit layer is on).
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { map: { getSource(id: string): unknown } }).map.getSource('live-vehicles'))).toBe(false);
  const strideBefore = stride.length;
  if (SHOTS) {
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-3-nav.png` });
  }
  // The sheet: collapsed shows the current part; it opens to every part, a part shows on the map,
  // and the recenter button then sits above the sheet, not over it.
  const sheet = page.locator('.tnav-bottom');
  await expect(sheet.locator('.tnav-leg')).toHaveCount(1);
  await page.getByRole('button', { name: 'כל שלבי הנסיעה' }).click();
  await expect(sheet.locator('.tnav-leg')).toHaveCount(3);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${info.project.name}-4-sheet.png` });
  await sheet.locator('.tnav-leg').nth(1).click();
  const recenter = page.getByRole('button', { name: 'מרכז מחדש' });
  await expect(recenter).toBeVisible();
  const [rb, sb] = await Promise.all([recenter.boundingBox(), sheet.boundingBox()]);
  expect(rb!.y + rb!.height).toBeLessThanOrEqual(sb!.y + 1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${info.project.name}-5-recenter.png` });
  await recenter.click();
  await expect(recenter).toHaveCount(0);
  expect(stride.length).toBe(strideBefore);
  await page.getByRole('button', { name: 'יציאה', exact: true }).click();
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
