import { expect, test, type Page, type Route } from '@playwright/test';
import { stubNetwork } from './stubs.ts';

/** Our Supabase project, faked: anonymous sign-in and the place_review* SQL functions. */
const SB = 'https://reviews.test';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const AZRIELI = '?place=osm:n2002#17/32.0745/34.7918';

const SUMMARY = {
  count: 4,
  avg: 4.25,
  hist: [0, 0, 1, 1, 2],
  tags: { friendly: 3, crowded: 2 },
  reviews: [
    { id: 'r1', stars: 5, tags: ['friendly'], body: 'קניון נוח עם הרבה חנויות', created_at: '2026-11-20T10:00:00Z', source: 'app', mine: false },
    { id: 'r2', stars: 4, tags: [], body: 'עמוס בסופ"ש', created_at: '2025-03-01T10:00:00Z', source: 'google_import', mine: false },
  ],
};

async function stubReviews(page: Page) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  await page.route(`${SB}/**`, async (r: Route) => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    if (url.pathname === '/auth/v1/signup') return r.fulfill({ json: { access_token: 'tok', refresh_token: 'ref', expires_in: 3600, user: { id: 'u-me' } }, headers: cors });
    const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
    if (!m) return r.fulfill({ status: 404, body: '', headers: cors });
    const args = (req.postDataJSON() ?? {}) as Record<string, unknown>;
    calls.push({ fn: m[1], args });
    if (m[1] === 'place_reviews_for') return r.fulfill({ json: SUMMARY, headers: cors });
    if (m[1] === 'place_review_set') return r.fulfill({ json: 'new-id', headers: cors });
    if (m[1] === 'place_review_import') return r.fulfill({ json: (args.p_rows as unknown[]).length, headers: cors });
    if (m[1] === 'place_reviews_mine') return r.fulfill({ json: [], headers: cors });
    return r.fulfill({ json: null, headers: cors });
  });
  return calls;
}

test.beforeEach(async ({ page }) => {
  await stubNetwork(page);
});

test('reviews: a place card shows ratings and lets you rate it', async ({ page }) => {
  const calls = await stubReviews(page);
  await page.goto(`./${AZRIELI.replace('?', `?people=${SB}&`)}`);
  await expect(page.getByRole('heading', { name: 'קניון עזריאלי' })).toBeVisible();
  const section = page.getByRole('region', { name: 'דירוגים וביקורות' });
  await section.scrollIntoViewIfNeeded();
  await expect(section.locator('.rv-avg')).toHaveText('4.3');
  await expect(section).toContainText('4 דירוגים');
  await expect(section).toContainText('צוות נחמד');
  await expect(section).toContainText('קניון נוח עם הרבה חנויות');
  await expect(section).toContainText('נכתבה במקור בגוגל');
  expect(calls.find((c) => c.fn === 'place_reviews_for')!.args).toMatchObject({ p_key: 'osm:n2002' });

  await section.getByRole('button', { name: '5 כוכבים' }).first().click();
  const form = page.getByRole('form', { name: 'הביקורת שלי' });
  await form.getByRole('button', { name: 'נקי' }).click();
  await form.getByRole('textbox', { name: 'הביקורת שלכם' }).fill('מעולה');
  await form.getByRole('button', { name: 'פרסום' }).click();
  await expect(page.getByText('תודה! הדירוג נשמר')).toBeVisible();
  const set = calls.find((c) => c.fn === 'place_review_set')!;
  expect(set.args).toMatchObject({ p_key: 'osm:n2002', p_stars: 5, p_tags: ['clean'], p_body: 'מעולה' });
});

test('reviews: bring your own Google reviews from Takeout', async ({ page }) => {
  const calls = await stubReviews(page);
  await page.goto(`./?people=${SB}`);
  await page.getByRole('button', { name: 'תפריט' }).click();
  await page.getByRole('button', { name: 'הביקורות שלי' }).click();
  await expect(page.getByRole('heading', { name: 'הביקורות שלי' })).toBeVisible();
  const takeout = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [34.7918, 32.0745] }, properties: { five_star_rating_published: 4, review_text_published: 'טוב', location: { name: 'קניון עזריאלי' } } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [34.78, 32.08] }, properties: { five_star_rating_published: 2, location: { name: 'מקום אחר' } } },
    ],
  };
  await page.locator('input[type=file]').setInputFiles({ name: 'Reviews.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(takeout)) });
  await expect(page.getByText('מצאנו 2 ביקורות')).toBeVisible();
  await page.getByRole('button', { name: 'ייבוא 2 ביקורות' }).click();
  await expect(page.getByText('יובאו 2 ביקורות')).toBeVisible();
  const imp = calls.find((c) => c.fn === 'place_review_import')!;
  expect(imp.args.p_rows).toEqual([
    { name: 'קניון עזריאלי', lng: 34.7918, lat: 32.0745, stars: 4, body: 'טוב' },
    { name: 'מקום אחר', lng: 34.78, lat: 32.08, stars: 2 },
  ]);
});

test("reviews: Google's own rating and reviews come in Google's component, below ours", async ({ page }) => {
  await stubReviews(page);
  // A stand-in for Google's Maps JavaScript API: Text Search (id only) and <gmp-place-details>.
  await page.route('https://maps.googleapis.com/maps/api/js**', (r) => {
    const cb = new URL(r.request().url()).searchParams.get('callback');
    return r.fulfill({
      contentType: 'text/javascript',
      body: `
        window.__searches = [];
        class Details extends HTMLElement {
          connectedCallback() {
            const id = this.querySelector('gmp-place-details-place-request')?.getAttribute('place');
            this.textContent = 'Google ' + id + ' 4.6';
          }
        }
        customElements.define('gmp-place-details', Details);
        window.google = { maps: { importLibrary: async () => ({ Place: { searchByText: async (req) => { window.__searches.push(req); return { places: [{ id: 'ChIJtest' }] }; } } }) } };
        window[${JSON.stringify(cb)}]();
      `,
    });
  });
  await page.goto(`./?people=${SB}&google=test&place=osm:n2002#17/32.0745/34.7918`);
  const google = page.getByLabel('מידע מגוגל');
  await google.scrollIntoViewIfNeeded();
  await expect(google).toContainText('Google ChIJtest 4.6');
  const req = (await page.evaluate(() => (window as unknown as { __searches: Record<string, unknown>[] }).__searches))[0];
  expect(req).toMatchObject({ textQuery: 'קניון עזריאלי', fields: ['id'], maxResultCount: 1 });
  // Google's id is remembered, so the next visit doesn't search again.
  expect(await page.evaluate(() => localStorage.getItem('nm:google:pid:osm:n2002'))).toContain('ChIJtest');
});
