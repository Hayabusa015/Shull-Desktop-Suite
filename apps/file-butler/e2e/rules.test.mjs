/* Phase 5 UI acceptance (the phase is done when rules can be authored, tested and enabled without
 *   editing code): write a rule, test it on real and typed names, see which rule wins, save it off,
 *   turn it on, reorder, edit as a new version, delete. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const PORT = 1426;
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

async function openApp() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_);
  await page.waitForSelector('.trow');
  return { page, errors };
}
const tab = (page, name) => page.locator('.topnav .tab', { hasText: name }).click();

test('author, test, enable, reorder, version and delete a rule without code', async () => {
  const { page, errors } = await openApp();
  await page.locator('.library-root').getByRole('button', { name: 'Personal', exact:true }).click();
  await tab(page, 'Rules');
  await page.locator('.empty', { hasText: 'No rules yet' }).waitFor();
  await page.getByRole('button', { name: 'New rule' }).click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Name', { exact: true }).fill('Receipts');
  await d.getByLabel('has the extension', { exact: true }).fill('pdf');
  await d.getByLabel('has a name containing').fill('receipt');
  // Live test against real names (Inbox and recent arrivals) and a typed one.
  await d.getByTestId('sample').first().waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="sample"].hit')].some((e) => e.textContent.includes('Costco receipt.pdf')));
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="sample"].miss')].some((e) => e.textContent.includes('benchy.gcode') && e.textContent.includes('Not a .pdf file')));
  await d.getByLabel('Try a file name').fill('Target receipt draft.pdf');
  await d.getByRole('button', { name: 'Try' }).click();
  await d.getByLabel('but not containing').fill('draft');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="sample"].miss')].some((e) => e.textContent.includes('Target receipt draft.pdf') && e.textContent.includes('skips')));
  // A folder is required; then save it switched off.
  await d.getByRole('button', { name: 'Save rule' }).click();
  await d.getByRole('alert').filter({ hasText: 'Choose a folder' }).waitFor();
  await d.locator('.chooser-list button', { hasText: 'Coaching' }).click();
  await d.getByRole('button', { name: 'Save rule' }).click();
  await d.waitFor({ state: 'detached' });
  await page.getByRole('status').filter({ hasText: 'off until you turn it on' }).waitFor();
  const row = page.locator('.rule-row', { hasText: 'Receipts' });
  await row.waitFor();
  assert.match(await row.textContent(), /\.pdf files containing “receipt” but not “draft” → Coaching · suggests it/);
  assert.equal(await row.getByLabel('Receipts on').isChecked(), false);
  await row.getByLabel('Receipts on').check({ force: true });
  await page.waitForFunction(() => document.querySelector('.rule-row:not(.off)'));

  // A second, broader rule: tested, it reports that "Receipts" catches the receipt first.
  await page.getByRole('button', { name: 'New rule' }).click();
  await d.getByLabel('Name', { exact: true }).fill('All PDFs');
  await d.getByLabel('has the extension', { exact: true }).fill('pdf');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="sample"].shadow')].some((e) => e.textContent.includes('“Receipts” catches it first')));
  await d.locator('.chooser-list button', { hasText: 'Gaming' }).click();
  await d.getByLabel('File it straight away').check();
  await d.getByLabel('Turn it on').check({ force: true });
  await d.getByRole('button', { name: 'Save rule' }).click();
  await d.waitFor({ state: 'detached' });
  await page.waitForFunction(() => JSON.stringify([...document.querySelectorAll('.rule-row .rule-main b')].map((e) => e.textContent)) === '["Receipts","All PDFs"]');
  await page.getByRole('button', { name: 'Move All PDFs up' }).click();
  await page.waitForFunction(() => document.querySelector('.rule-row .rule-main b')?.textContent === 'All PDFs');

  // Editing writes a new version.
  await page.getByRole('button', { name: 'Edit Receipts' }).click();
  await d.getByLabel('has a name containing').fill('invoice');
  await d.getByRole('button', { name: 'Save as new version' }).click();
  await d.waitFor({ state: 'detached' });
  await page.locator('.rule-row', { hasText: 'Receipts' }).locator('.vh-tag', { hasText: 'v2' }).waitFor();

  await page.getByRole('button', { name: 'Delete All PDFs' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete rule' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.rule-row').length === 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('teaching profile: the WorkWork rules are shown read-only under yours', async () => {
  const { page, errors } = await openApp();
  await tab(page, 'Rules');
  const card = page.locator('.wk-card');
  await card.waitFor();
  assert.match(await card.textContent(), /Chemistry \(12 units, 66 sections\)/);
  assert.match(await card.textContent(), /changed in WorkWork, not here/);
  assert.equal(await card.locator('input, button').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test("Ctrl+K says when documents are still being read, instead of only 'Nothing found'", async () => {
  const { page, errors } = await openApp();
  await page.goto(`${URL_}?reading`);
  await page.locator('.app').waitFor();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search files, resources, or units' }).fill('zzzz');
  await page.getByText('Nothing found yet').waitFor();
  assert.match(await page.locator('.pl-note').textContent(), /still reading 214 documents/);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/fb-search-reading.png` });
  assert.deepEqual(errors, []);
  await page.close();
});

test('Ctrl+K finds words inside documents and shows them highlighted', async () => {
  const { page, errors } = await openApp();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search files, resources, or units' }).fill('avogadro');
  const hit = page.getByRole('option', { name: /7\.1 Slides\.pptx/ });
  await hit.waitFor();
  assert.equal(await page.locator('.palette .grp', { hasText: 'Inside documents' }).count(), 1);
  assert.equal(await hit.locator('mark').first().textContent(), 'Avogadro');
  assert.deepEqual(errors, []);
  await page.close();
});

test('bulk rename: preview WorkWork names and find-and-replace, apply, then Undo', async () => {
  const { page, errors } = await openApp();
  for (const t of ['Geology', 'Unit 02']) { await page.locator('.trow', { hasText: t }).first().dblclick(); await page.waitForTimeout(250); }
  await page.locator('.trow', { hasText: '2.3 Activity.docx' }).click();
  await page.keyboard.press('Control+a');
  await page.locator('.trow', { hasText: '2.4 Activity (2).docx' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Give WorkWork names…' }).click();
  const d = page.getByRole('dialog');
  await d.getByTestId('rename-row').first().waitFor();
  const row = (name) => d.getByTestId('rename-row').filter({ has: page.locator('.rn-from', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="rename-row"]').length === 3);
  assert.match(await row('2.4 Activity (2).docx').textContent(), /2\.4 Activity\.docx\s*Will rename/);
  assert.match(await row('2.3 Activity - Copy.docx').textContent(), /Name taken/);
  assert.match(await row('2.3 Activity.docx').textContent(), /No change/);
  // Find and replace: the extension never changes.
  await d.getByRole('tab', { name: 'Find and replace' }).click();
  await d.getByLabel('Find').fill('Activity');
  await d.getByLabel('Replace with').fill('Lab');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="rename-row"]')].some((e) => e.textContent.includes('2.3 Lab.docx')));
  await d.getByRole('tab', { name: 'WorkWork names' }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="rename-row"]')].some((e) => e.textContent.includes('Will rename')));
  await d.getByRole('button', { name: /^Rename 1/ }).click();
  await d.waitFor({ state: 'detached' });
  const toast = page.getByRole('status').filter({ hasText: 'Renamed 1 file' });
  await toast.waitFor();
  await page.locator('.trow', { hasText: '2.4 Activity.docx' }).waitFor();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await page.locator('.trow', { hasText: '2.4 Activity (2).docx' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('first run without SHULL Science: the setup assistant creates a library on this PC, watches Downloads, sets up backup and opens Find & Import', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_ + '?fresh');
  const w = page.getByRole('dialog', { name: 'Set up File Butler' });
  await w.getByRole('heading', { name: 'Your teaching library' }).waitFor();
  await w.getByRole('button', { name: 'Use SHULL Science' }).waitFor();
  await w.getByRole('textbox', { name: 'Library folder' }).fill('C:\\Users\\Preview\\Documents\\Teaching');
  await w.getByRole('button', { name: 'Create my library' }).click();
  await w.getByRole('heading', { name: 'Organise downloads as they arrive' }).waitFor();
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByRole('heading', { name: 'Back up to Google Drive' }).waitFor();
  assert.ok(await w.getByRole('radio', { name: 'G:\\My Drive' }).isChecked(), 'the detected Drive folder is preselected');
  await w.getByRole('button', { name: 'Back up here' }).click();
  await w.getByRole('heading', { name: 'Bring in the files you already have' }).waitFor();
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByRole('heading', { name: 'Keep it running' }).waitFor();
  await w.getByRole('button', { name: 'Finish' }).click();
  await w.waitFor({ state: 'detached' });
  await page.getByRole('dialog', { name: 'Find and import documents' }).waitFor();
  await page.locator('.statusbar', { hasText: 'Google Drive:' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});
