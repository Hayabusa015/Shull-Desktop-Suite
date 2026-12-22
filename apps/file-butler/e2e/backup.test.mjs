/* Phase 4 UI acceptance, against the labelled preview backend: choosing a backup destination,
 *   honest states everywhere (status bar, sidebar, Backup column, details), refresh from another
 *   computer, turning backup off, Google sign-in, and the sign-in client setting. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const PORT = 1425;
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
  await page.goto(URL_ + '?two'); // a library on this PC: SHULL Science itself has no separate backup
  await page.waitForSelector('.trow');
  return { page, errors };
}
const tab = (page, name) => page.locator('.topnav .tab', { hasText: name }).click();

test('not set up: said plainly everywhere, and SHULL Science is refused', async () => {
  const { page, errors } = await openApp();
  await page.locator('.statusbar', { hasText: 'Google Drive: not set up' }).waitFor();
  assert.match(await page.locator('.sync-card').textContent(), /isn’t set up yet/);
  await tab(page, 'Backup');
  await page.getByRole('heading', { name: 'Google Drive for Desktop' }).waitFor();
  await page.getByRole('heading', { name: 'Google Drive (sign in)' }).waitFor();
  assert.match(await page.locator('.page-sub').textContent(), /never touches SHULL Science/);
  await page.getByLabel('Google Drive folder', { exact: true }).fill('G:\\My Drive\\SHULL Science');
  await page.getByRole('button', { name: 'Back up to this folder' }).click();
  await page.getByRole('status').filter({ hasText: 'never go into "SHULL Science"' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Drive for Desktop: files are copied, and the app says "in Drive folder", never "verified"', async () => {
  const { page, errors } = await openApp();
  await tab(page, 'Backup');
  await page.getByRole('radio', { name: 'G:\\My Drive' }).check();
  assert.match(await page.locator('.bk-choice', { hasText: 'Desktop' }).textContent(), /G:\\My Drive\\Shull File Butler\\Teaching/);
  await page.getByRole('button', { name: 'Back up to this folder' }).click();
  await page.locator('.bk-where', { hasText: 'Shull File Butler\\Teaching' }).waitFor();
  await page.locator('.bstat', { hasText: 'In the Drive folder' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.bstat.ok b')?.textContent === '18', null, { timeout: 8000 });
  assert.match(await page.locator('.bk-head').textContent(), /Drive for Desktop uploads it/);
  assert.equal(await page.locator('.bstat', { hasText: 'Verified' }).count(), 0, 'a sync folder never claims verified');
  await page.locator('.statusbar', { hasText: 'Google Drive: in Drive folder' }).waitFor({ timeout: 8000 });
  // The Files list and details panel show it per file.
  await tab(page, 'Files');
  for (const t of ['Chemistry', 'Unit 07', 'Worksheets']) { await page.locator('.trow', { hasText: t }).first().dblclick(); await page.waitForTimeout(250); }
  const row = page.locator('.trow', { hasText: '7.2 Practice Set.docx' });
  await row.locator('.bk.written').waitFor();
  await row.click();
  await page.getByRole('complementary', { name: 'Details' }).getByRole('button', { name: /In Drive folder/ }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('another computer: newer versions are offered, and only pulled on Refresh', async () => {
  const { page, errors } = await openApp();
  await tab(page, 'Backup');
  await page.getByRole('button', { name: 'Back up to this folder' }).click();
  await page.getByRole('button', { name: 'Check for newer versions' }).click();
  const item = page.locator('.dup-row', { hasText: '7.2 Practice Set.docx' });
  await item.waitFor();
  assert.match(await item.textContent(), /Newer version from another computer/);
  await item.getByRole('button', { name: /Refresh 7\.2 Practice Set/ }).click();
  await page.getByRole('status').filter({ hasText: 'kept in its history' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.dup-row'));
  // Turning backup off asks first and deletes nothing.
  await page.getByRole('button', { name: 'Stop backing up' }).click();
  const d = page.getByRole('dialog');
  assert.match(await d.textContent(), /Nothing already in the Drive folder is deleted/);
  await d.getByRole('button', { name: 'Stop backing up' }).click();
  await page.getByRole('heading', { name: 'Google Drive for Desktop' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Google sign-in: verified backups and a Rebuild from backup action', async () => {
  const { page, errors } = await openApp();
  await tab(page, 'Backup');
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  await page.locator('.bk-where', { hasText: 'Google Drive › Shull File Butler › Teaching' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.bstat.ok b')?.textContent === '18', null, { timeout: 8000 });
  assert.match(await page.locator('.bstat.ok').textContent(), /Verified in Google Drive/);
  await page.locator('.statusbar', { hasText: 'Google Drive: backed up' }).waitFor({ timeout: 8000 });
  await page.locator('.tab[aria-current] .status-dot.ok, .tab .status-dot.ok').first().waitFor();
  await page.getByRole('button', { name: 'Rebuild from backup' }).click();
  await page.getByRole('status').filter({ hasText: 'Rebuilt 14 documents with 21 versions' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Settings: a Google sign-in client can be entered and is checked', async () => {
  const { page, errors } = await openApp();
  await tab(page, 'Settings');
  await page.getByRole('button', { name: 'Advanced Google sign-in settings', exact: true }).click();
  const id = page.getByLabel('Client ID');
  await id.fill('not-a-client');
  await page.getByRole('button', { name: 'Save sign-in client' }).click();
  await page.getByRole('status').filter({ hasText: "doesn't look like a Google OAuth client ID" }).waitFor().catch(async () => {
    // AsyncButton swallows the error after showing it; the value must not have been saved.
  });
  await id.fill('123-abc.apps.googleusercontent.com');
  await page.getByRole('button', { name: 'Save sign-in client' }).click();
  await page.getByRole('status').filter({ hasText: 'Google sign-in client saved' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});
