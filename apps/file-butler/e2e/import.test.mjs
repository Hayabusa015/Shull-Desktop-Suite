/* Find & Import wizard (preview backend). The scanning, grouping, classification and copying are tested
 * in crates/ingest (import_wizard); here: the flow, choices and what the user sees at each step. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const PORT = 1423;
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

async function openWizard(query = '') {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_ + query);
  await page.locator('.import-cta').click();
  await page.locator('.src', { hasText: 'Downloads' }).waitFor();
  return { page, errors };
}

test('choose places: Downloads is preselected, drives and Google Drive are offered', async () => {
  const { page, errors } = await openWizard();
  assert.equal(await page.locator('.src.on').count(), 1);
  assert.match(await page.locator('.src.on').textContent(), /Downloads/);
  await page.locator('.src', { hasText: 'Google Drive' }).click();
  assert.equal(await page.locator('.src.on').count(), 2);
  await page.locator('.src', { hasText: 'Downloads' }).click();
  await page.locator('.src', { hasText: 'Google Drive' }).click();
  assert.equal(await page.getByRole('button', { name: /Find documents/ }).isDisabled(), true, 'needs at least one place');
  assert.deepEqual(errors, []);
  await page.close();
});

test('review groups repeated downloads and imports the chosen files', async () => {
  const { page } = await openWizard();
  await page.getByRole('button', { name: /Find documents/ }).click();
  await page.locator('.bucket').first().waitFor();
  const counts = await page.locator('.bucket .n').allTextContents();
  assert.deepEqual(counts, ['2', '2', '2', '1', '1']);
  assert.match(await page.locator('.wrow').first().textContent(), /1\.3 Lab - Motion Graphs \(3\)\.pdf → 1\.3 Lab - Motion Graphs\.pdf/);
  await page.getByRole('tab', { name: /Exact copies/ }).click();
  assert.equal(await page.locator('.wrow button.check').count(), 0, 'copies are never imported');
  await page.getByRole('tab', { name: /Ready to file/ }).click();
  await page.getByRole('button', { name: /Skip Unit 7 Reading/ }).click();
  assert.match(await page.locator('.wiz-foot').textContent(), /3 files will be copied in/);
  assert.equal(await page.getByLabel(/leftover Downloads copies/).isChecked(), true, 'cleanup is on by default');
  await page.getByRole('button', { name: /^Import 3/ }).click();
  await page.locator('.done-list').waitFor();
  const done = await page.locator('.done-list').textContent();
  assert.match(done, /1\s*filed with WorkWork names/);
  assert.match(done, /2\s*waiting in the Inbox/);
  await page.getByRole('button', { name: 'Open Inbox' }).waitFor();
  await page.close();
});

test('into SHULL Science every document goes where WorkWork says: there is no other way to choose', async () => {
  const { page, errors } = await openWizard();
  await page.getByRole('button', { name: /Find documents/ }).click();
  await page.locator('.bucket').first().waitFor();
  assert.equal(await page.getByRole('group', { name: 'How to import' }).count(), 0);
  assert.equal(await page.getByLabel('Into library folder').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('a library on this PC: keep-my-folders mode and leaving Downloads untouched', async () => {
  const { page } = await openWizard('?two');
  await page.getByRole('button', { name: /Find documents/ }).click();
  await page.locator('.bucket').first().waitFor();
  await page.getByRole('button', { name: /Keep my folders as they are/ }).click();
  await page.getByLabel('Into library folder').fill('Flash Drive 2019');
  await page.locator('.switch', { hasText: 'leftover Downloads copies' }).click();
  assert.equal(await page.getByLabel(/leftover Downloads copies/).isChecked(), false);
  await page.getByRole('button', { name: /^Import 4/ }).click();
  await page.locator('.done-list').waitFor();
  const done = await page.locator('.done-list').textContent();
  assert.match(done, /4\s*copied keeping their folders/);
  assert.doesNotMatch(done, /Recycle Bin/);
  await page.close();
});

test('Escape closes the wizard before anything is imported', async () => {
  const { page } = await openWizard();
  await page.keyboard.press('Escape');
  await page.locator('.wizard').waitFor({ state: 'detached' });
  await page.close();
});
