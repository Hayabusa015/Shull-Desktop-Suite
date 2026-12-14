/* Set up sync wizard, against the labelled preview backend: Matt's setup from 12 Dec 2026 (a library
 * that is SHULL Science itself is open), the first PC end to end, the second PC connecting to the
 * folder the first one made, and a folder inside SHULL Science refused. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const PORT = 1439;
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

async function openApp(query = '') {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_ + query);
  await page.waitForSelector('.trow');
  return { page, errors };
}
const issueCodes = (scope) => scope.locator('[data-testid="sw-issue"]').evaluateAll((els) => els.map((e) => e.dataset.code));

test("Matt's setup: the SHULL Science library is named, and the first PC is set up step by step", async () => {
  const { page, errors } = await openApp('?matt');
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  const card = page.getByTestId('sync-setup-card');
  await card.getByText(/1 thing to fix: The Personal library is the SHULL Science folder/).waitFor();
  await card.getByRole('button', { name: 'Set up sync' }).click();

  const w = page.getByRole('dialog', { name: 'Set up sync' });
  await w.getByTestId('sw-summary').filter({ hasText: '1 thing to fix and 2 suggestions.' }).waitFor();
  assert.deepEqual(await issueCodes(w), ['library-is-shull-science', 'other-library-open', 'not-synced']);
  assert.match(await w.getByTestId('sw-issue').first().textContent(), /Nothing has been moved/);
  assert.equal(await w.getByRole('radio', { name: /My first PC/ }).isChecked(), true);

  // Library: switch to the one Content Factory uses.
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByTestId('sw-switch').waitFor();
  await w.getByRole('button', { name: 'Switch to Teaching' }).click();
  await w.getByText('Open now. Content Factory files into this library.').waitFor();
  assert.equal(await w.getByTestId('sw-switch').count(), 0);
  await page.locator('.statusbar', { hasText: 'Teaching' }).waitFor();

  // Content Factory: both apps already name the same outbox.
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByText('Teaching watches this folder. Both apps match.').waitFor();
  assert.equal(await w.getByTestId('sw-preview').count(), 0);

  // SHULL Science.
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByText(/Found and ready/).waitFor();

  // Home and school: a new empty folder in My Drive, shown before it's made.
  await w.getByRole('button', { name: 'Next' }).click();
  const folder = w.getByLabel('New folder in My Drive');
  await page.waitForFunction(() => document.querySelector('#sw-new')?.value);
  assert.equal(await folder.inputValue(), 'G:\\My Drive\\Shull Home and School\\Teaching');
  assert.match(await w.getByTestId('sw-preview').textContent(), /must be new or empty.*Your library stays where it is/);
  await w.getByRole('button', { name: 'Make the folder and start syncing' }).click();
  await w.getByText('Teaching is connected').waitFor();
  await w.getByText(/Next, on your other PC/).waitFor();

  // Backup, in its own folder apart from Home and school.
  await w.getByRole('button', { name: 'Next' }).click();
  assert.match(await w.getByTestId('sw-preview').textContent(), /G:\\My Drive\\Shull File Butler\\Teaching.*never touches SHULL Science/);
  await w.getByRole('button', { name: 'Back up here' }).click();
  await w.getByText('Teaching is backed up').waitFor();

  // Done: only the SHULL Science library is left, and it was never touched.
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByTestId('sw-summary').filter({ hasText: '1 thing to fix.' }).waitFor();
  assert.deepEqual(await issueCodes(w), ['library-is-shull-science']);
  await w.locator('.wiz-foot').getByRole('button', { name: 'Close' }).click();
  await card.getByText(/1 thing to fix/).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('second PC: Connect another PC opens the wizard, which finds the folder the first PC made', async () => {
  const { page, errors } = await openApp('?second-pc');
  await page.locator('.sync-row', { hasText: 'Connect another PC' }).click();
  const w = page.getByRole('dialog', { name: 'Set up sync' });
  await w.getByTestId('sw-summary').waitFor();
  await page.waitForFunction(() => document.querySelector('input[name="sw-role"]:checked')?.closest('label')?.textContent.includes('My second PC'));
  await w.getByRole('button', { name: /Home and school/ }).click();
  await w.getByTestId('sw-no-copy').waitFor();
  const found = w.getByRole('radio', { name: 'G:\\My Drive\\Butler Link Teaching' });
  assert.equal(await found.isChecked(), true);
  assert.equal(await w.getByLabel('New folder in My Drive').count(), 0, 'the second PC never makes a folder');
  assert.match(await w.getByTestId('sw-preview').textContent(), /connects to G:\\My Drive\\Butler Link Teaching/);
  await w.getByRole('button', { name: 'Connect this PC' }).click();
  await w.getByText('Teaching is connected').waitFor();
  await w.locator('.wiz-head').getByRole('button', { name: 'Close' }).click(); // the corner X closes from any step
  await page.locator('.sync-row', { hasText: /Drive folder checked|Checking linked PCs/ }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('a Home and school folder inside SHULL Science is refused, and nothing is connected', async () => {
  const { page, errors } = await openApp();
  await page.locator('.sync-row', { hasText: 'Connect another PC' }).click();
  const w = page.getByRole('dialog', { name: 'Set up sync' });
  await w.getByRole('button', { name: /Home and school/ }).click();
  await page.waitForFunction(() => document.querySelector('#sw-new')?.value);
  await w.getByLabel('New folder in My Drive').fill('G:\\My Drive\\SHULL Science\\Sync');
  await w.getByRole('button', { name: 'Make the folder and start syncing' }).click();
  await w.getByRole('alert').filter({ hasText: "can't use a folder inside SHULL Science" }).waitFor();
  assert.equal(await w.getByText('Teaching is connected').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

/** The element is on screen and nothing covers its middle: a person could click it without scrolling. */
const clickableNow = (loc) => loc.evaluate((el) => {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && !!hit && (hit === el || el.contains(hit));
});

test('a short window at 150% display scaling: every step scrolls, and Back and Next stay in view', async () => {
  // File Butler 0.8.3 on Matt's work PC: the Check step was cut off below "My second PC" with no way
  // to scroll to it or to Next. 1100x620 is about what a 1080p screen at 150% leaves for the window.
  const page = await browser.newPage({ viewport: { width: 1100, height: 620 }, deviceScaleFactor: 1.5, colorScheme: 'dark' });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_ + '?matt');
  await page.waitForSelector('.trow');
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.getByTestId('sync-setup-card').getByRole('button', { name: 'Set up sync' }).click();
  const w = page.getByRole('dialog', { name: 'Set up sync' });
  await w.getByTestId('sw-summary').filter({ hasText: '1 thing to fix and 2 suggestions.' }).waitFor();
  const body = w.getByTestId('sw-body');
  const next = w.locator('.wiz-foot').getByRole('button', { name: 'Next' });

  // The Check step is taller than the window, so its body scrolls with the wheel; Next never moves.
  assert.equal(await body.evaluate((el) => getComputedStyle(el).overflowY), 'auto');
  assert.ok(await body.evaluate((el) => el.scrollHeight > el.clientHeight + 40), 'the Check step should need scrolling at this size');
  assert.equal(await clickableNow(next), true, 'Next is in view before any scrolling');
  const second = w.locator('label.dup-opt', { hasText: 'My second PC' });
  await body.hover();
  for (let i = 0; i < 10 && !(await clickableNow(second)); i++) {
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(120);
  }
  assert.equal(await clickableNow(second), true, 'the wheel scrolls the step down to "My second PC"');
  await second.click();
  assert.equal(await w.getByRole('radio', { name: /My second PC/ }).isChecked(), true);
  assert.equal(await clickableNow(next), true, 'Next is still in view after scrolling');

  // Every step: it opens at its top, and its footer buttons can be pressed without scrolling.
  for (const label of ['Library', 'Content Factory', 'SHULL Science', 'Home and school', 'Backup']) {
    await next.click();
    await w.locator('.wiz-steps li.on', { hasText: label }).waitFor();
    assert.equal(await body.evaluate((el) => el.scrollTop), 0, `${label} opens at its top`);
    assert.equal(await clickableNow(next), true, `Next is in view on ${label}`);
    assert.equal(await clickableNow(w.locator('.wiz-foot').getByRole('button', { name: 'Back' })), true, `Back is in view on ${label}`);
  }
  await next.click();
  await w.locator('.wiz-steps li.on', { hasText: 'Done' }).waitFor();
  const close = w.locator('.wiz-foot').getByRole('button', { name: 'Close' });
  assert.equal(await clickableNow(close), true, 'Close is in view on Done');
  await close.click();
  assert.equal(await w.count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Manage libraries: Remove takes a library off the list, never the open one, and says its files stay', async () => {
  const { page, errors } = await openApp('?matt');
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.getByTestId('sync-setup-card').getByText(/1 thing to fix: The Personal library is the SHULL Science folder/).waitFor();
  await page.getByRole('button', { name: 'Libraries' }).click();
  const row = (name) => page.locator('.profile-row', { has: page.locator('.pmeta > div:first-child', { hasText: new RegExp(`^${name} `) }) });
  // Personal (the SHULL Science folder) is open, so only Teaching offers Remove.
  assert.equal(await row('Personal').getByRole('button', { name: 'Remove' }).count(), 0);
  assert.equal(await row('Teaching').getByRole('button', { name: 'Remove' }).count(), 1);

  await row('Teaching').getByRole('button', { name: 'Select' }).click();
  await row('Teaching').filter({ hasText: 'active' }).waitFor();
  await row('Personal').getByRole('button', { name: 'Remove' }).click();
  const d = page.getByRole('dialog', { name: 'Remove Personal from the list?' });
  assert.match(await d.textContent(), /Nothing in G:\\My Drive\\SHULL Science is moved, renamed or deleted/);
  await d.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await row('Personal').count(), 1, 'Cancel keeps it');

  await row('Personal').getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('dialog', { name: 'Remove Personal from the list?' }).getByRole('button', { name: 'Remove from list' }).click();
  await page.getByText('Personal is off the list. Its files are untouched.').waitFor();
  assert.equal(await row('Personal').count(), 0);
  assert.equal(await page.locator('.profile-row').count(), 1);
  assert.equal(await row('Teaching').getByRole('button', { name: 'Remove' }).count(), 0, 'the open library has no Remove');

  // Set up sync no longer reports a library in SHULL Science.
  await page.getByRole('button', { name: /Storage & sync/ }).click();
  const card = page.getByTestId('sync-setup-card');
  await page.waitForFunction(() => !document.querySelector('[data-testid="sync-setup-card"]')?.textContent.includes('SHULL Science folder'));
  assert.doesNotMatch(await card.textContent(), /SHULL Science folder/);
  assert.deepEqual(errors, []);
  await page.close();
});
