import { expect, test, type Page, type Route } from '@playwright/test';
import { stubNetwork } from './stubs.ts';

/** Our Supabase project, faked: anonymous accounts, the Google round trip, and the api_* functions. */
const SB = 'https://acct.test';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

const PLANS = [
  { id: 'free', name: 'חינם (לא מסחרי)', monthlyCalls: 1000, perMinute: 10, tools: Array(22).fill('t'), priceUsd: 0, commercial: false, forSale: false, priceId: '' },
  { id: 'starter', name: 'Starter', monthlyCalls: 50000, perMinute: 60, tools: Array(9).fill('t'), priceUsd: 19, commercial: true, forSale: false, priceId: '' },
  { id: 'pro', name: 'Pro', monthlyCalls: 500000, perMinute: 300, tools: Array(9).fill('t'), priceUsd: 99, commercial: true, forSale: false, priceId: '' },
];

async function stubAccounts(page: Page) {
  const calls: { fn: string; token: string; args: Record<string, unknown> }[] = [];
  let keys: { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null }[] = [];
  await page.route(`${SB}/**`, async (r: Route) => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const token = (req.headers()['authorization'] ?? '').replace('Bearer ', '');
    if (url.pathname === '/auth/v1/user/identities/authorize') {
      // Google would ask, then send the person back with the session in the hash.
      const back = new URL(url.searchParams.get('redirect_to')!);
      back.hash = 'access_token=g-tok&refresh_token=g-ref&expires_in=3600&token_type=bearer';
      calls.push({ fn: 'link', token, args: {} });
      return r.fulfill({ json: { url: `${SB}/google?to=${encodeURIComponent(back.toString())}` }, headers: cors });
    }
    if (url.pathname === '/google') return r.fulfill({ status: 302, headers: { location: url.searchParams.get('to')! } });
    if (url.pathname === '/auth/v1/user') {
      return r.fulfill({ json: { id: 'u-people', email: 'dana@example.com', user_metadata: { full_name: 'דנה כהן' } }, headers: cors });
    }
    const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
    if (!m) return r.fulfill({ status: 404, body: '', headers: cors });
    const args = (req.postDataJSON() ?? {}) as Record<string, unknown>;
    calls.push({ fn: m[1], token, args });
    if (m[1] === 'account_handover_start') return r.fulfill({ json: `code-${token}`, headers: cors });
    if (m[1] === 'account_handover_finish') return r.fulfill({ json: { reviews: 2, reports: 0 }, headers: cors });
    if (m[1] === 'api_plans_list') return r.fulfill({ json: PLANS, headers: cors });
    if (m[1] === 'api_me') return r.fulfill({ json: { plan: 'free', status: 'active', renewsAt: null, used: 120, keys, days: [] }, headers: cors });
    if (m[1] === 'api_key_create') {
      keys = [{ id: 'k1', name: String(args.p_name), prefix: 'nm_1234567', createdAt: '2026-12-03T10:00:00Z', lastUsedAt: null }];
      return r.fulfill({ json: { id: 'k1', key: 'nm_' + '1234567'.padEnd(48, 'a') }, headers: cors });
    }
    return r.fulfill({ json: null, headers: cors });
  });
  return calls;
}

test.beforeEach(async ({ page }) => {
  await stubNetwork(page);
});

test('account: Google sign-in keeps the anonymous accounts, then the developers screen makes a key', async ({ page }) => {
  const calls = await stubAccounts(page);
  // Someone who already uses "אנשים" and wrote reviews (two anonymous accounts).
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    const s = (id: string) => JSON.stringify({ access: `tok-${id}`, refresh: `ref-${id}`, expires: Date.now() + 3_600_000, userId: id });
    localStorage.setItem('nm:people:session', s('people'));
    localStorage.setItem('nm:reviews:session', s('reviews'));
  });
  await page.goto(`./?people=${SB}&panel=account`);
  await expect(page.getByRole('heading', { name: 'חשבון' })).toBeVisible();
  await page.getByRole('button', { name: 'כניסה עם Google' }).click();

  // Back from "Google": signed in, reviews moved over, tokens gone from the address.
  await expect(page.getByText('דנה כהן')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('2 ביקורות עברו לחשבון');
  expect(page.url()).not.toContain('access_token');
  expect(calls.find((c) => c.fn === 'link')!.token).toBe('tok-people');
  expect(calls.find((c) => c.fn === 'account_handover_start')!.token).toBe('tok-reviews');
  expect(calls.find((c) => c.fn === 'account_handover_finish')).toMatchObject({ token: 'g-tok', args: { p_code: 'code-tok-reviews' } });
  const stored = await page.evaluate(() => [localStorage.getItem('nm:account:session'), localStorage.getItem('nm:people:session'), localStorage.getItem('nm:reviews:session')]);
  expect(JSON.parse(stored[0]!).userId).toBe('u-people');
  expect(stored.slice(1)).toEqual([null, null]);

  const shots = process.env.SHOTS;
  if (shots) await page.screenshot({ path: `${shots}/${test.info().project.name}-1-account.png` });
  await page.getByRole('button', { name: /API ו־MCP למפתחים/ }).click();
  await expect(page.getByRole('heading', { name: 'API ו־MCP למפתחים' })).toBeVisible();
  await expect(page.getByText('120 / 1,000')).toBeVisible();
  await page.getByPlaceholder('שם למפתח').fill('האפליקציה שלי');
  await page.getByRole('button', { name: 'מפתח חדש' }).click();
  await expect(page.getByText('לא נוכל להציג אותו שוב')).toBeVisible();
  await expect(page.locator('.acc-fresh code')).toHaveText(/^nm_1234567a+$/);
  await expect(page.getByText('האפליקציה שלי')).toBeVisible();
  await expect(page.locator('.acc-code code').last()).toContainText('/mcp/nm_1234567');
  await expect(page.locator('.acc-plan').filter({ hasText: 'Pro' })).toContainText('בקרוב');
  if (shots) {
    await page.locator('.acc-fresh').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/${test.info().project.name}-2-developers.png` });
    await page.locator('.acc-plan').last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/${test.info().project.name}-3-plans.png` });
  }
});

test('developers: without an account it explains and offers Google sign-in, with the plans', async ({ page }) => {
  await stubAccounts(page);
  await page.goto(`./?people=${SB}&panel=developers`);
  await expect(page.getByRole('heading', { name: 'API ו־MCP למפתחים' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'כניסה עם Google' })).toBeVisible();
  await expect(page.locator('.acc-plan')).toHaveCount(3);
  await expect(page.locator('.acc-plan').first()).toContainText('לשימוש לא מסחרי בלבד');
  await expect(page.locator('.acc-plan').nth(1)).toContainText('מותר שימוש מסחרי');
});
