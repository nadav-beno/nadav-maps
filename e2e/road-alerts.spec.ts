import { expect, test, type Page, type Route } from '@playwright/test';
import { stubNetwork } from './stubs.ts';

/** Our Supabase project, faked: anonymous sign-in and the road_report_* SQL functions. */
const SB = 'https://roads.test';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

// On the stubbed route (ROUTE_LINE in stubs.ts): a speed camera on the second stretch, police on the last.
const CAMERAS = { v: 1, built: '2026-11-30T00:00:00Z', cameras: [{ id: 'osm:n1', k: 'speed_camera', p: [34.782, 32.07725], s: 50 }] };
const REPORTS = [{ id: '6f1c', kind: 'police', lng: 34.788, lat: 32.07562, heading: null, created_at: new Date(Date.now() - 5 * 60_000).toISOString(), ups: 3 }];

async function stubRoads(page: Page) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  await page.route('**/data/il/cameras.json', (r) => r.fulfill({ json: CAMERAS }));
  await page.route(`${SB}/**`, async (r: Route) => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    if (url.pathname === '/auth/v1/signup') return r.fulfill({ json: { access_token: 'tok', refresh_token: 'ref', expires_in: 3600, user: { id: 'u-me' } }, headers: cors });
    const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
    if (!m) return r.fulfill({ status: 404, body: '', headers: cors });
    const args = (req.postDataJSON() ?? {}) as Record<string, unknown>;
    calls.push({ fn: m[1], args });
    if (m[1] === 'road_reports_in') return r.fulfill({ json: REPORTS, headers: cors });
    if (m[1] === 'road_report_add') return r.fulfill({ json: 'new-id', headers: cors });
    return r.fulfill({ json: null, headers: cors });
  });
  return calls;
}

test.use({ geolocation: { latitude: 32.0787, longitude: 34.7741 }, permissions: ['geolocation'] });

test.beforeEach(async ({ page }) => {
  await stubNetwork(page);
});

test('road alerts: a speed camera and police ahead are announced while driving', async ({ page }) => {
  test.setTimeout(90_000);
  const calls = await stubRoads(page);
  await page.goto(`./?people=${SB}&route=me;34.7918,32.0745&mode=car`);
  // The preview drives the route by itself.
  await page.getByRole('button', { name: 'תצוגה מקדימה' }).click();
  const alert = page.locator('.nav-alert');
  await expect(alert).toContainText('מצלמת מהירות', { timeout: 40_000 });
  await expect(alert.getByLabel('מהירות מותרת 50')).toBeVisible();
  await expect(alert).toContainText('שוטרים', { timeout: 40_000 });
  await expect(alert).toContainText('3 אישרו');
  expect(calls.some((c) => c.fn === 'road_reports_in')).toBe(true);
  await page.getByRole('button', { name: 'יציאה', exact: true }).click();
  await expect(alert).toBeHidden();
});

test('road alerts: reporting police sends where you are; alert kinds can be turned off', async ({ page }) => {
  test.setTimeout(90_000);
  const calls = await stubRoads(page);
  await page.goto(`./?people=${SB}&route=me;34.7918,32.0745&mode=car`);
  await page.getByRole('button', { name: /יציאה לדרך/ }).click();
  await expect(page.locator('.nav-banner')).toBeVisible();
  await page.getByRole('button', { name: 'דיווח על הדרך' }).click();
  await page.getByRole('dialog', { name: 'דיווח על הדרך' }).getByRole('button', { name: 'שוטרים' }).click();
  await expect(page.getByText('תודה! הדיווח על שוטרים יוצג לנהגים אחרים')).toBeVisible();
  const add = calls.find((c) => c.fn === 'road_report_add')!;
  expect(add.args).toMatchObject({ p_kind: 'police' });
  expect(add.args.p_lng as number).toBeCloseTo(34.7741, 3);
  expect(add.args.p_lat as number).toBeCloseTo(32.0787, 3);

  await page.getByRole('button', { name: 'הגדרות ניווט' }).click();
  const police = page.getByLabel('התראות על שוטרים וניידות');
  await expect(police).toBeChecked();
  await police.uncheck();
  expect(await page.evaluate(() => localStorage.getItem('nm:nav:alerts'))).toContain('"police":false');
});
