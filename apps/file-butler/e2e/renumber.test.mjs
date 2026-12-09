/* WorkWork renumbered units (SHULL-CHG-0172), against the labelled preview backend: the banner says
 * what moved, the dialog lists every rename before anything changes, and applying ends the offer. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const PORT = 1431;
const URL_ = `http://localhost:${PORT}/`;
let server, browser;

before(async () => {
  server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd, stdio: 'ignore' });
  const end = Date.now() + 20000;
  for (;;) {
    try { if ((await fetch(URL_)).ok) break; } catch {}
    if (Date.now() > end) throw new Error('preview server did not start');
    await new Promise((r) => setTimeout(r, 200));
  }
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.kill(); });

test('no offer when nothing was renumbered', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(URL_);
  await page.waitForSelector('.trow');
  assert.equal(await page.getByTestId('renumber-banner').count(), 0);
  await page.close();
});

test('the offer lists every rename and applying it ends the offer', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${URL_}?renumber`);
  const banner = page.getByTestId('renumber-banner');
  await banner.waitFor();
  assert.match(await banner.textContent(), /Chemistry Unit 8 is now The Mole & Chemical Quantities/);
  await banner.getByRole('button', { name: /Review 3 changes/ }).click();
  const rows = page.getByTestId('renumber-row');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 3);
  assert.match(await rows.nth(0).textContent(), /C Unit 7 Reading - The Mole\.pdf.*C Unit 8 Reading - The Mole\.pdf/);
  await page.getByRole('button', { name: /^Rename 3/ }).click();
  await page.locator('.toast', { hasText: 'Renamed 3 items' }).waitFor();
  assert.equal(await banner.count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});
