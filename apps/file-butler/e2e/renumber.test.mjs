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
  server = spawn(process.execPath, [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)), 'preview', '--port', String(PORT), '--strictPort'], { cwd, stdio: 'ignore' });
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

test('successful Undo restores the renumber offer', async () => {
  const page = await browser.newPage();
  await page.goto(`${URL_}?renumber`);
  await page.getByTestId('renumber-banner').getByRole('button', { name: /Review/ }).click();
  await page.getByRole('button', { name: /^Rename 3/ }).click();
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await page.locator('.toast', { hasText: 'Renumbering undone' }).waitFor();
  await page.getByTestId('renumber-banner').waitFor();
  await page.close();
});

test('failed Undo reports the error and keeps the remaining changes available', async () => {
  const page = await browser.newPage();
  await page.goto(`${URL_}?renumber&undo-failure`);
  const banner = page.getByTestId('renumber-banner');
  await banner.getByRole('button', { name: /Review/ }).click();
  await page.getByRole('button', { name: /^Rename 3/ }).click();
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await page.locator('.toast', { hasText: 'Undo stopped' }).waitFor();
  assert.equal(await page.locator('.toast', { hasText: 'Renumbering undone' }).count(), 0);
  assert.match(await banner.textContent(), /Renaming was interrupted/);
  await banner.getByRole('button', { name: /Review 1 change/ }).click();
  assert.equal(await page.getByRole('button', { name: 'Leave as is' }).isDisabled(), true);
  await page.getByRole('button', { name: /^Rename 1/ }).click();
  await page.locator('.toast', { hasText: 'Finished 1 item' }).waitFor();
  await page.close();
});

test('a section moved to another unit is offered as a move into that unit', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${URL_}?renumber-move`);
  const banner = page.getByTestId('renumber-banner');
  await banner.waitFor();
  assert.match(await banner.textContent(), /Physics Friction is now 4\.2/);
  await banner.getByRole('button', { name: /Review 2 changes/ }).click();
  const rows = page.getByTestId('renumber-row');
  await rows.first().waitFor();
  const moved = await rows.nth(1).textContent();
  assert.match(moved, /Section 03\.5 - Friction.*Unit 04 - Work, Energy & Power\/Section 04\.2 - Friction.*Will move/);
  await page.getByRole('button', { name: /^Move and rename 2/ }).click();
  await page.locator('.toast', { hasText: 'Renamed 2 items' }).waitFor();
  assert.equal(await banner.count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('moves made on the other PC wait for Matt, then move with Undo', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${URL_}?sync-moves`);
  const banner = page.getByTestId('sync-moves-banner');
  await banner.waitFor();
  assert.match(await banner.textContent(), /2 documents are in a different place there/);
  await banner.getByRole('button', { name: 'Review' }).click();
  const list = page.getByTestId('sync-moves');
  await list.waitFor();
  assert.equal(await page.getByTestId('sync-move').count(), 2);
  assert.match(await list.textContent(), /Moved on both/);
  assert.equal(await banner.count(), 0, 'no banner on the page that already shows the list');
  await list.getByRole('button', { name: 'Move here too' }).click();
  await page.locator('.toast', { hasText: 'Moved 2 documents' }).waitFor();
  await list.waitFor({ state: 'detached' });
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await page.locator('.toast', { hasText: 'Moves undone' }).waitFor();
  await page.getByTestId('sync-moves').waitFor();
  await page.getByRole('button', { name: 'Keep them here' }).click();
  await page.locator('.toast', { hasText: 'Kept 2 documents here' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});
