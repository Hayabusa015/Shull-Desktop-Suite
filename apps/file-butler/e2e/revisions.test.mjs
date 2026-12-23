/* Phase 3 UI acceptance, against the labelled preview backend:
 *   version history in the details panel (current + earlier, restore with Undo, pin),
 *   the Rev column, related files (answer key), the Revisions view, and the Duplicates view. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const PORT = 1424;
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
async function enter(page, text) {
  await page.locator('.trow', { hasText: text }).first().dblclick();
  await page.waitForFunction((t) => [...document.querySelectorAll('.crumbs button')].pop()?.textContent.includes(t), text);
}
async function toWorksheets(page) {
  await enter(page, 'Chemistry');
  await enter(page, 'Unit 07');
  await enter(page, 'Worksheets');
}
const versions = (page) => page.getByTestId('version');

test('version history: the Rev column, earlier versions, restore with Undo, and pin', async () => {
  const { page, errors } = await openApp();
  await toWorksheets(page);
  const row = page.locator('.trow', { hasText: '7.2 Practice Set.docx' });
  assert.equal(await row.locator('.rev').textContent(), 'v4');
  assert.equal(await page.locator('.trow', { hasText: '7.2 Practice Set Key.docx' }).locator('.rev').textContent(), 'v1');
  await row.click();
  const panel = page.getByRole('complementary', { name: 'Details' });
  await panel.getByRole('button', { name: '4 versions kept' }).waitFor();
  await versions(page).first().waitFor();
  assert.equal(await versions(page).count(), 4);
  assert.match(await versions(page).first().textContent(), /^Current/);
  assert.match(await versions(page).nth(2).textContent(), /Pinned/);

  // Restore the oldest version: it becomes current, and everything before it stays in history.
  await panel.getByRole('button', { name: /Restore the version from/ }).last().click();
  const toast = page.getByRole('status').filter({ hasText: 'Restored the version from' });
  await toast.waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="version"]').length === 5);
  assert.match(await versions(page).first().textContent(), /Current[\s\S]*Restored/);
  // Undo puts the previous current version back (as another restore; nothing is lost).
  await toast.getByRole('button', { name: 'Undo' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="version"]').length === 6);

  // Pin toggles and says so.
  const pin = panel.getByRole('button', { name: 'Pin this version' }).first();
  await pin.click();
  await panel.getByRole('button', { name: 'Unpin this version' }).first().waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('related: the answer key is linked from its worksheet', async () => {
  const { page, errors } = await openApp();
  await toWorksheets(page);
  await page.locator('.trow', { hasText: '7.2 Practice Set.docx' }).click();
  const panel = page.getByRole('complementary', { name: 'Details' });
  await panel.getByRole('tab', { name: 'Related' }).click();
  const link = panel.locator('.related-row', { hasText: '7.2 Practice Set Key.docx' });
  await link.waitFor();
  assert.match(await link.textContent(), /Answer key/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Revisions view lists new versions and opens their folder', async () => {
  const { page, errors } = await openApp();
  await page.locator('.topnav .tab', { hasText: 'Revisions' }).click();
  await page.locator('.rev-row').first().waitFor();
  const names = await page.locator('.rev-row .rev-main b').allTextContents();
  assert.ok(names.includes('7.2 Practice Set.docx') && names.includes('Unit 7 Reading - The Mole.pdf'), names.join());
  await page.locator('.rev-row', { hasText: 'Unit 7 Reading - The Mole.pdf' }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('.crumbs button')].pop()?.textContent.includes('Unit 07'));
  assert.equal(await page.locator('.tab[aria-current="page"]').textContent(), 'Files');
  assert.deepEqual(errors, []);
  await page.close();
});

test('Duplicates view: put back, recycle, keep one copy; the sidebar count follows', async () => {
  const { page, errors } = await openApp();
  const link = page.getByRole('button', { name: 'Duplicates', exact: true });
  await link.locator('.count').waitFor();
  assert.equal(await link.locator('.count').textContent(), '5');
  await link.click();
  await page.locator('.dup-row').first().waitFor();
  assert.equal(await page.locator('.dup-row').count(), 2);
  await page.getByRole('button', { name: 'Put 7.2 Practice Set (4).docx back' }).click();
  await page.getByRole('status').filter({ hasText: 'Put back' }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.dup-row').length === 1);
  await page.getByRole('button', { name: /Move 1\.3 Lab - Motion Graphs \(2\)\.pdf to the Recycle Bin/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('.dup-row').length === 0);
  // Identical files in two folders: choose which to keep.
  const group = page.locator('.dup-group', { hasText: 'Unit 4 Reading' });
  await group.locator('label', { hasText: 'Physics/' }).click();
  assert.ok(await group.locator('label', { hasText: 'Physics/' }).locator('input').isChecked());
  await group.getByRole('button', { name: 'Keep the selected copy' }).click();
  await page.getByRole('status').filter({ hasText: 'Kept Unit 4 Reading' }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.dup-group').length === 2);
  // Clean up all: the plan picks the clean-named copy in a course folder, shows the space, and runs.
  const card = page.getByLabel('Clean up all duplicates');
  await card.getByText('2.0 MB to free').waitFor();
  assert.match(await card.textContent(), /3 extra copies/);
  const acids = page.locator('.dup-group', { hasText: '6.4 Notes' });
  assert.ok(await acids.locator('label', { hasText: /Naming Acids\/6\.4/ }).locator('input').isChecked(), 'keeps the copy without (2)');
  const lab = page.locator('.dup-group', { hasText: '2.1 Lab' });
  assert.ok(await lab.locator('label', { hasText: 'Chemistry/' }).locator('input').isChecked(), 'keeps the filed copy, not Downloads');
  await card.getByRole('button', { name: /empty folders removed/ }).click();
  await page.getByRole('list', { name: 'Folders that end up empty' }).getByText('Imported', { exact: true }).waitFor();
  await card.getByRole('button', { name: 'Clean up all' }).click();
  await page.getByRole('status').filter({ hasText: 'freed' }).waitFor();
  await page.locator('.empty', { hasText: 'No duplicates' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.side-link[aria-label="Duplicates"] .count'));
  assert.deepEqual(errors, []);
  await page.close();
});

test('Settings: the document ID tag can be switched off', async () => {
  const { page, errors } = await openApp();
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.getByRole('button', { name: 'General', exact: true }).click();
  const sw = page.getByLabel(/hidden document ID/);
  await page.waitForFunction(() => [...document.querySelectorAll('.switch')].some((l) => /hidden document ID/.test(l.textContent) && l.querySelector('input:checked:not(:disabled)')));
  assert.ok(await sw.isChecked());
  await sw.uncheck({ force: true });
  assert.ok(!(await sw.isChecked()));
  assert.deepEqual(errors, []);
  await page.close();
});

test('Settings: a diagnostics report can be saved and shown', async () => {
  const { page, errors } = await openApp();
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.getByRole('button', { name: 'Updates & help', exact: true }).click();
  await page.getByRole('button', { name: 'Save diagnostics report' }).click();
  await page.getByRole('status').filter({ hasText: 'File Butler diagnostics' }).waitFor();
  await page.getByRole('button', { name: 'Show in folder' }).click();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Updates: nothing to do, and a check by hand', async () => {
  const { page, errors } = await openApp();
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.getByRole('button', { name: 'Updates & help', exact: true }).click();
  await page.getByRole('heading', { name: 'Updates' }).waitFor();
  await page.getByText('Fenix updates by itself when you open it').waitFor();
  await page.getByRole('button', { name: /Check for updates/ }).click();
  await page.getByRole('status').filter({ hasText: 'File Butler is up to date.' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Updates: by hand, a new version installs only on "Update now"', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_ + '?update');
  await page.waitForSelector('.trow');
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.getByRole('button', { name: 'Updates & help', exact: true }).click();
  await page.getByRole('button', { name: /Check for updates/ }).click();
  const card = page.getByRole('region', { name: 'Update available' });
  await card.waitFor();
  assert.match(await card.textContent(), /File Butler 0\.6\.1 is available/);
  assert.match(await card.textContent(), /Faster search/);
  assert.equal(await card.locator('.update-progress').count(), 0, 'nothing downloads before the click');
  await card.getByRole('button', { name: 'Update now' }).click();
  await card.getByRole('status').filter({ hasText: /Downloading .* of 6\.1 MB/ }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Settings: reading scanned PDFs is on, and can be switched off', async () => {
  const { page, errors } = await openApp();
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.getByRole('button', { name: 'General', exact: true }).click();
  const sw = page.getByLabel(/Read scanned PDFs and photos/);
  await page.waitForFunction(() => [...document.querySelectorAll('.switch input')].some((i) => i.checked && !i.disabled));
  assert.ok(await sw.isChecked());
  assert.match(await page.locator('.pref-list').textContent(), /student work is read for filing only/);
  await sw.uncheck({ force: true });
  assert.ok(!(await sw.isChecked()));
  assert.deepEqual(errors, []);
  await page.close();
});

test('Settings: a new profile on a Drive folder keeps its draft across tabs, is named from the folder and becomes active', async () => {
  const { page, errors } = await openApp();
  const settings = page.locator('.topnav .tab', { hasText: 'Settings' });
  await settings.click();
  await page.getByRole('button', { name: 'Libraries', exact: true }).click();
  const form = page.getByRole('form', { name: 'Add a profile' });
  await form.getByLabel('Teaching').check();
  // The default folder arrives a moment after the form opens; type over it once it's there, as a person
  // would, or the late default lands in front of what was typed.
  await page.waitForFunction(() => document.getElementById('pf-root')?.value);
  await form.getByLabel('Library folder').fill('G:\\My Drive\\SHULL Science');
  assert.equal(await form.getByLabel('Library name').inputValue(), 'SHULL Science (Google Drive)');
  await form.getByRole('note').filter({ hasText: 'Not saved yet' }).waitFor();
  // Leave and come back: what was typed is still there.
  await page.locator('.topnav .tab', { hasText: 'Files' }).click();
  await settings.click();
  assert.equal(await form.getByLabel('Library folder').inputValue(), 'G:\\My Drive\\SHULL Science');
  await form.getByRole('button', { name: 'Create profile' }).click();
  await page.getByRole('status').filter({ hasText: 'Created "SHULL Science (Google Drive)" and switched to it' }).waitFor();
  const row = page.locator('.profile-row', { hasText: 'SHULL Science (Google Drive)' });
  await row.getByText('active').waitFor();
  assert.equal(await form.getByLabel('Library folder').inputValue() !== 'G:\\My Drive\\SHULL Science', true, 'the form is cleared');
  assert.deepEqual(errors, []);
  await page.close();
});
