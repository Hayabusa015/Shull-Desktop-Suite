/* UI acceptance tests against the built frontend with the preview backend (no Tauri needed).
 *   Acceptance test 16 - list and thumbnail views operate correctly.
 *   Acceptance test 14 - UI half of profile isolation (storage half: crates/settings, code half:
 *                        src-tauri/tests/isolation.rs).
 * Run: pnpm build && pnpm test   (uses the pre-installed Playwright/Chromium). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const URL_ = 'http://localhost:1421/';
let server, browser;

async function waitFor(url, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start at ${url}`);
}

before(async () => {
  server = spawn('npx', ['vite', 'preview', '--port', '1421', '--strictPort'], { cwd, stdio: 'ignore' });
  await waitFor(URL_);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.kill(); });

async function openLibrary(scheme = 'dark') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, colorScheme: scheme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_);
  await page.getByRole('button', { name: 'Library' }).first().click();
  await page.waitForSelector('.list-row');
  return { page, errors };
}
const rowNames = (page) => page.locator('.list-row .name span').allTextContents();
/** Wait (up to 5 s) until the list shows exactly `names`, then assert it. Loading is async. */
async function expectRows(page, names, sel = '.list-row .name span') {
  await page.waitForFunction(([s, want]) => JSON.stringify([...document.querySelectorAll(s)].map((e) => e.textContent)) === JSON.stringify(want), [sel, names], { timeout: 5000 }).catch(() => {});
  assert.deepEqual(await page.locator(sel).allTextContents(), names);
}
/** Double-click a folder row and wait until the breadcrumb shows it. */
async function enter(page, text) {
  await page.locator('.list-row', { hasText: text }).dblclick();
  await page.waitForFunction((t) => [...document.querySelectorAll('.crumbs button')].pop()?.textContent.includes(t), text);
  await page.waitForTimeout(80);
}

test('list view: navigate, breadcrumbs, folders first, sort toggles', async () => {
  const { page, errors } = await openLibrary();
  await expectRows(page, ['Chemistry', 'Geology', 'Physics']);
  await enter(page, 'Chemistry');
  await enter(page, 'Unit 02');
  await enter(page, 'Worksheets');
  assert.deepEqual(await page.locator('.crumbs button').allTextContents(), ['Teaching', 'Chemistry', 'Unit 02 - Electrons & Atomic Theory', 'Worksheets']);
  const asc = ['2.3 Practice Set Key.docx', '2.3 Practice Set.docx', '2.3 Practice Set.pdf'];
  await expectRows(page, asc);
  await page.locator('.list-head button', { hasText: 'Name' }).click();
  await expectRows(page, [...asc].reverse());
  // The sort choice is remembered across folders (still Z-A here).
  await page.locator('.crumbs button', { hasText: 'Chemistry' }).click();
  await expectRows(page, ['Unit 02 - Electrons & Atomic Theory', 'Reference']);
  assert.deepEqual(errors, []);
  await page.close();
});

test('thumbnail view shows the same items and keeps selection', async () => {
  const { page } = await openLibrary();
  await enter(page, 'Chemistry');
  await enter(page, 'Unit 02');
  await enter(page, 'Section 02.5');
  const listNames = ['2.5 Lab.pdf', 'chem_u02_s2.5_spectra.png'];
  await expectRows(page, listNames);
  await page.locator('.list-row', { hasText: '2.5 Lab.pdf' }).click();
  await page.getByRole('button', { name: 'Thumbnail view' }).click();
  await page.waitForSelector('.tile');
  await expectRows(page, listNames, '.tile .tname');
  assert.equal(await page.locator('.tile[aria-selected="true"] .tname').textContent(), '2.5 Lab.pdf');
  // view mode is remembered
  await page.reload();
  await page.waitForSelector('.tile');
  assert.ok(await page.locator('.tile').count() > 0);
  await page.getByRole('button', { name: 'List view' }).click();
  await page.close();
});

test('multi-select, keyboard, context menu, rename and recycle', async () => {
  const { page } = await openLibrary();
  await enter(page, 'Chemistry');
  await enter(page, 'Unit 02');
  await enter(page, 'Worksheets');
  await expectRows(page, ['2.3 Practice Set Key.docx', '2.3 Practice Set.docx', '2.3 Practice Set.pdf']);
  const rows = page.locator('.list-row');
  await rows.nth(0).click();
  await rows.nth(2).click({ modifiers: ['Shift'] });
  assert.match(await page.locator('.statusbar').textContent(), /3 selected/);
  await rows.nth(1).click({ modifiers: ['Control'] });
  assert.match(await page.locator('.statusbar').textContent(), /2 selected/);
  await page.keyboard.press('Escape');
  await rows.nth(0).click();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('.list-row[aria-selected="true"] .name span').textContent(), '2.3 Practice Set.docx');

  await page.locator('.list-row', { hasText: '2.3 Practice Set.pdf' }).click({ button: 'right' });
  const menu = page.getByRole('menu');
  await menu.waitFor();
  await menu.getByRole('menuitem', { name: 'Rename…' }).click();
  const input = page.getByLabel('New name');
  await input.fill('2.3 Practice Set Bad?.pdf');
  await page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await input.fill('2.3 Practice Set Print.pdf');
  await page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click();
  await page.locator('.list-row', { hasText: '2.3 Practice Set Print.pdf' }).waitFor();

  await page.locator('.list-row', { hasText: 'Print' }).click();
  await page.keyboard.press('Delete');
  await page.getByRole('button', { name: 'Move to Recycle Bin', exact: true }).click();
  await page.locator('.list-row', { hasText: 'Print' }).waitFor({ state: 'detached' });
  await expectRows(page, ['2.3 Practice Set Key.docx', '2.3 Practice Set.docx']);
  await page.close();
});

test('filter and kind filter', async () => {
  const { page } = await openLibrary();
  await enter(page, 'Chemistry');
  await enter(page, 'Unit 02');
  await enter(page, 'Section 02.5');
  await expectRows(page, ['2.5 Lab.pdf', 'chem_u02_s2.5_spectra.png']);
  await page.getByLabel('Show kind').selectOption('image');
  assert.deepEqual(await rowNames(page), ['chem_u02_s2.5_spectra.png']);
  await page.getByLabel('Show kind').selectOption('all');
  await page.getByLabel('Filter this folder').fill('lab');
  assert.deepEqual(await rowNames(page), ['2.5 Lab.pdf']);
  await page.close();
});

test('profile isolation in the UI: switching hides the other profile entirely', async () => {
  const { page } = await openLibrary();
  await page.getByLabel('Profile').selectOption({ label: 'Personal' });
  await page.waitForFunction(() => document.querySelector('.crumbs button')?.textContent === 'Personal');
  await expectRows(page, ['Coaching', 'Gaming']);
  const names = await rowNames(page);
  for (const t of ['Chemistry', 'Physics', 'Geology']) assert.ok(!names.includes(t));
  assert.equal(await page.locator('.tree-row', { hasText: 'Chemistry' }).count(), 0);
  await page.getByLabel('Profile').selectOption({ label: 'Teaching' });
  await page.locator('.list-row', { hasText: 'Chemistry' }).waitFor();
  await page.close();
});

test('rail collapses with Ctrl+B and both themes render', async () => {
  const { page, errors } = await openLibrary('light');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await page.keyboard.press('Control+b');
  await page.waitForFunction(() => document.querySelector('.rail')?.classList.contains('collapsed'));
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.deepEqual(errors, []);
  await page.close();
});
