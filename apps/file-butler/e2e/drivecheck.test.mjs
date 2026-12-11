/* The PC and Drive check, against the labelled preview backend: the report grouped by course and
 * unit, the filters, copying one document across, copying a unit's documents with a confirmation,
 * and the check showing only for a teaching profile. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const PORT = 1437;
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

async function openCheck() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_);
  await page.waitForSelector('.trow');
  await page.getByRole('button', { name: 'PC and Drive check' }).click();
  await page.getByRole('heading', { name: 'PC and Drive check' }).waitFor();
  return { page, errors };
}
const rows = (page) => page.locator('.dc-row');

test('the report lists what is only on one side, by course and unit', async () => {
  const { page, errors } = await openCheck();
  await page.getByRole('heading', { name: 'Chemistry · Unit 06 - Nomenclature' }).waitFor();
  const heads = await page.locator('.dc-group h2').allTextContents();
  assert.deepEqual(heads, [
    'Chemistry · Unit 06 - Nomenclature',
    'Chemistry · Unit 07 - The Mole & Chemical Quantities',
    'Chemistry · Unit 08 - Chemical Reactions',
    'Physics · Unit 04 - Work & Energy',
  ]);
  assert.match(await page.locator('.bk-where').textContent(), /G:\\My Drive\\SHULL Science/);
  assert.match(await page.locator('.bk-where').textContent(), /11 match/);
  // An online-only Drive file says copying downloads it.
  assert.match(await rows(page).filter({ hasText: 'Unit 6 Reading - Nomenclature.pdf' }).textContent(), /downloads it first/);
  // Different versions and moved files offer no copy, only a look at each side.
  const differs = rows(page).filter({ hasText: '7.2 Practice Set.docx' });
  assert.equal(await differs.getByRole('button', { name: /^Copy/ }).count(), 0);
  await differs.getByRole('button', { name: 'Open 7.2 Practice Set.docx on this PC' }).waitFor();
  await differs.getByRole('button', { name: 'Show 7.2 Practice Set.docx in SHULL Science' }).waitFor();
  assert.equal(await rows(page).filter({ hasText: 'S8.3 POGIL' }).getByRole('button', { name: /^Copy/ }).count(), 0);

  // A stat filters the list, and pressing it again shows everything.
  await page.getByRole('button', { name: /Different versions/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('.dc-row').length === 1);
  assert.equal(await rows(page).first().getAttribute('data-status'), 'differs');
  await page.getByRole('button', { name: /Different versions/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('.dc-row').length === 7);
  assert.deepEqual(errors, []);
  await page.close();
});

test('copying one document across, then a unit at once after confirming', async () => {
  const { page, errors } = await openCheck();
  await page.getByRole('button', { name: 'Copy Unit 4 Reading Key - Work & Energy.pdf to SHULL Science' }).click();
  await page.getByRole('status').filter({ hasText: 'Copied to SHULL Science/Physics/Unit 04 - Work & Energy/' }).waitFor();
  await page.getByRole('heading', { name: 'Physics · Unit 04 - Work & Energy' }).waitFor({ state: 'detached' });

  // Unit 6 has one document only on this PC and two only in SHULL Science.
  await page.getByRole('button', { name: 'Copy all 3…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('1 go from this PC into SHULL Science.').waitFor();
  await dialog.getByText('2 come from SHULL Science onto this PC.').waitFor();
  await dialog.getByText(/Nothing already there is replaced/).waitFor();
  await dialog.getByRole('button', { name: 'Copy 3' }).click();
  await page.getByRole('status').filter({ hasText: '3 of 3 copied' }).waitFor();
  await page.getByRole('heading', { name: 'Chemistry · Unit 06 - Nomenclature' }).waitFor({ state: 'detached' });

  // Check again: the copied documents stay gone; the rest are still listed.
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.dc-row').length === 3);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the check is offered in a teaching profile only', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(URL_);
  await page.waitForSelector('.trow');
  await page.getByRole('button', { name: 'PC and Drive check' }).waitFor();
  await page.locator('.profile-pick select').selectOption({ label: 'Personal' });
  await page.waitForFunction(() => document.querySelector('.profile-pick select')?.selectedOptions[0]?.textContent === 'Personal');
  assert.equal(await page.getByRole('button', { name: 'PC and Drive check' }).count(), 0);
  await page.close();
});
