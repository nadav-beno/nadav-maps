import { expect, test, type Page } from '@playwright/test';
import { stubNetwork } from './stubs.ts';
import { adsbAreaResponse } from './flight-fixture.ts';

/**
 * Request budget: how many calls one person's typical session sends to the live feeds. In
 * production every one of these is a call to our relay, a Supabase Edge Function with a free cap
 * of 500,000 a month for the whole project, so these numbers decide how many people the app can
 * serve for free. A change that polls more often fails here before it reaches the bill.
 * Time runs on Playwright's fake clock, so a quarter of an hour takes seconds.
 */

const cors = { 'access-control-allow-origin': '*' };

/** Moves the page's clock forward in small steps, letting answers arrive in between. */
async function spend(page: Page, ms: number, step = 8000) {
  for (let t = 0; t < ms; t += step) {
    await page.clock.fastForward(step);
    await page.waitForTimeout(25);
  }
}

test.beforeEach(async ({ page }) => {
  await stubNetwork(page);
});

test('budget: live flights left open and untouched for 15 minutes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the budget is the same on every device');
  test.setTimeout(240_000);
  let calls = 0;
  await page.route('https://api.adsb.lol/**', (r) => {
    calls++;
    return r.fulfill({ json: { ...adsbAreaResponse(), now: Date.now() }, headers: cors });
  });
  // A small window: every clock step redraws the map, and this test must not slow down the
  // tests that run beside it on a CI runner with software WebGL.
  await page.setViewportSize({ width: 480, height: 360 });
  await page.clock.install();
  await page.goto('./?panel=flights#9/32.05/34.75');
  await expect(page.locator('.live-status')).toContainText('adsb.lol', { timeout: 20_000 });
  calls = 0;
  // Steps as long as the waits we expect, so a slow CI runner renders the map as few times as possible.
  await spend(page, 2 * 60_000, 8000);
  await spend(page, 8 * 60_000, 24_000);
  await spend(page, 5 * 60_000, 60_000);
  // Every 8 s for 15 minutes would be ~112 calls; an untouched map slows down after 2 minutes
  // (24 s), and after 10 minutes nearly stops (2 min).
  console.log(`budget: flights, 15 min untouched = ${calls} calls`);
  expect(calls).toBeGreaterThan(10);
  expect(calls).toBeLessThanOrEqual(50);

  // Moving the map brings the normal pace back at once.
  calls = 0;
  await page.evaluate(() => (window as unknown as { map: { panBy(o: number[], opts: object): void } }).map.panBy([40, 0], { animate: false }));
  await spend(page, 64_000, 8000);
  expect(calls).toBeGreaterThanOrEqual(6);
});
