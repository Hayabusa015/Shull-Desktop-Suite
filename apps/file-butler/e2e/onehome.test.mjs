/* SHULL Science, the one place teaching documents are kept (ADR-0029), against the labelled preview
 * backend: the one-time move, how Google Drive is doing, a new PC, and taking a library off the list. */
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

async function openApp(query = '') {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_ + query);
  if (!query.includes('fresh')) await page.waitForSelector('.trow');
  return { page, errors };
}
const SHOT = process.env.SHOT_DIR;
const shot = (page, name) => SHOT && page.screenshot({ path: `${SHOT}/${name}.png` });
const region = (page, name) => page.getByRole('region', { name, exact: true });

test('two places: the move lists what only this PC has, copies what is ticked, and then there is one', async () => {
  const { page, errors } = await openApp('?matt');
  // Open the library with the documents; the entry set up on SHULL Science the old way is the other one.
  await page.locator('.library-root', { hasText: 'Teaching' }).getByRole('button', { name: 'Teaching' }).click();
  const banner = page.getByTestId('home-banner');
  await banner.filter({ hasText: 'Your documents are in two places.' }).waitFor();
  await banner.getByRole('button', { name: 'Move them' }).click();
  const card = region(page, 'Move to SHULL Science');
  await card.getByText('69 documents already the same in both').waitFor();
  assert.match(await card.textContent(), /353 more in SHULL Science/);
  assert.match(await card.textContent(), /Nothing on this PC is moved or deleted/);
  assert.match(await card.textContent(), /2 you didn’t tick and 1846 older imports in it/);
  const c1 = region(page, 'Chemistry · Unit 01 - Matter & Atoms').getByRole('checkbox');
  assert.equal(await c1.isChecked(), false, 'an old copy is not suggested');
  assert.match(await region(page, 'Physics · Unit 01 - Motion').textContent(), /Two versions\. This PC: .+ SHULL Science: .+ This PC’s is newer\./);
  assert.match(await region(page, 'Geology · Unit 02 - Geologic Time').textContent(), /SHULL Science has the newer one/);
  await shot(page, 'home-move');
  await region(page, 'Physics · Unit 01 - Motion').getByRole('checkbox').uncheck();
  await card.getByRole('button', { name: 'Copy 4 and use SHULL Science' }).click();
  const done = page.getByTestId('home-moved');
  await done.waitFor();
  assert.match(await done.textContent(), /4 documents copied in\. The old folder is still at C:.+Teaching and isn’t used any more/);
  assert.match(await done.textContent(), /same folder: Personal/);
  // One home now: no Backup tab, no banner, and the status says so.
  await region(page, 'SHULL Science').getByText('Google Drive is open').waitFor();
  assert.equal(await page.locator('.topnav .tab', { hasText: 'Backup' }).count(), 0);
  assert.equal(await page.getByTestId('home-banner').count(), 0);
  await page.locator('.statusbar', { hasText: 'Everything is in Google Drive' }).waitFor();
  await shot(page, 'home-done');
  assert.deepEqual(errors, []);
  await page.close();
});

test('nothing is switched over when a copy fails, and it can be tried again', async () => {
  const { page, errors } = await openApp('?two&drive=closed');
  await page.getByTestId('home-banner').getByRole('button').click();
  await page.getByRole('button', { name: 'Copy 5 and use SHULL Science' }).click();
  await page.getByText('5 couldn’t be copied, so nothing was switched over yet.').waitFor();
  await page.getByRole('button', { name: 'Copy 5 and use SHULL Science' }).waitFor();
  assert.equal(await page.getByTestId('home-moved').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('one home: everything well is one screen with nothing to do', async () => {
  const { page, errors } = await openApp();
  assert.equal(await page.getByTestId('home-banner').count(), 0);
  await page.locator('.statusbar', { hasText: 'Everything is in Google Drive' }).waitFor();
  assert.equal(await page.locator('.sync-card').count(), 0);
  await page.getByRole('button', { name: 'SHULL Science', exact: true }).click();
  const card = region(page, 'SHULL Science');
  for (const t of ['Google Drive is open', 'Every new document has reached Google', 'Every unit and section has its folder']) await card.getByText(t).waitFor();
  assert.equal(await card.locator('[data-state="bad"]').count(), 0);
  // Settings shows one folder: no second copy, no backup and no Home and school.
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.getByText('Every finished document is saved here, once.').waitFor();
  assert.equal(await region(page, 'Home and school').count(), 0);
  assert.equal(await region(page, 'Library backup').count(), 0);
  assert.equal(await page.getByTestId('setup-issue').count(), 0);
  assert.equal(await page.getByRole('columnheader', { name: 'Backup' }).count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Google Drive closed: it says so everywhere, and names what is waiting', async () => {
  const { page, errors } = await openApp('?drive=closed');
  const banner = page.getByTestId('home-banner');
  await banner.filter({ hasText: 'Open Google Drive: 1 document waiting to be saved.' }).waitFor();
  await page.locator('.statusbar .warn', { hasText: '1 document waiting' }).waitFor();
  await banner.getByRole('button', { name: 'Look' }).click();
  const card = region(page, 'SHULL Science');
  await card.getByText('Google Drive isn’t open on this PC').or(card.getByText("Google Drive isn't open on this PC")).waitFor();
  assert.match(await card.textContent(), /1 document waiting to be savedP4\.2 Quiz\.docx/);
  assert.doesNotMatch(await card.textContent(), /reached Google|has its folder/, 'nothing is claimed that cannot be seen');
  await shot(page, 'home-closed');
  assert.deepEqual(errors, []);
  await page.close();
});

test('missing unit folders are named and made with one press', async () => {
  const { page, errors } = await openApp('?drive=folders');
  await page.getByTestId('home-banner').filter({ hasText: '2 unit or section folders aren’t in SHULL Science yet.' }).getByRole('button').click();
  const card = region(page, 'SHULL Science');
  await card.getByText('Physics/Unit 05 - Momentum/Section 05.2 - Impulse').waitFor();
  await card.getByRole('button', { name: 'Make them' }).click();
  await card.getByText('Every unit and section has its folder').waitFor();
  await page.getByRole('status').filter({ hasText: '2 folders made in SHULL Science' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('a new PC: set-up offers SHULL Science, and skips backup and bringing files in', async () => {
  const { page, errors } = await openApp('?fresh');
  const d = page.getByRole('dialog', { name: 'Set up File Butler' });
  await d.getByRole('button', { name: 'Use SHULL Science' }).waitFor();
  assert.equal(await d.getByRole('textbox', { name: 'Library folder' }).inputValue(), 'G:\\My Drive\\SHULL Science');
  assert.deepEqual(await d.locator('.wiz-steps li').evaluateAll((l) => l.map((x) => x.textContent.replace(/^\d/, ''))), ['Library', 'Downloads', 'Finish']);
  await d.getByRole('button', { name: 'Use SHULL Science' }).click();
  await d.getByRole('button', { name: 'Next' }).click();
  await d.getByRole('button', { name: 'Finish' }).click();
  await d.waitFor({ state: 'detached' });
  await page.locator('.statusbar', { hasText: 'Everything is in Google Drive' }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0, 'Find & Import does not open');
  assert.deepEqual(errors, []);
  await page.close();
});

test('the set-up never finished: moving to SHULL Science comes first, and the rest of it after', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => localStorage.setItem('fb.view2', '"onehome"')); // where "Show me" in the opening check leads
  await page.goto(URL_ + '?two&unfinished');
  await region(page, 'Move to SHULL Science').getByRole('button', { name: /use SHULL Science$/ }).click();
  await page.getByTestId('home-moved').waitFor();
  const d = page.getByRole('dialog', { name: 'Set up File Butler' });
  assert.equal(await d.count(), 0, 'nothing in front of the move');
  await page.locator('.topnav .tab', { hasText: 'Files' }).click();
  await d.waitFor();
  assert.deepEqual(await d.locator('.wiz-steps li').evaluateAll((l) => l.map((x) => x.textContent.replace(/^\d/, ''))), ['Library', 'Downloads', 'Finish']);
  assert.deepEqual(errors, []);
  await page.close();
});

test('a new PC without Google Drive is told, not set up in the wrong place quietly', async () => {
  const { page, errors } = await openApp('?fresh&drive=none');
  await page.getByTestId('setup-no-drive').filter({ hasText: 'SHULL Science wasn’t found on this PC.' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Look again' }).count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Manage libraries: Remove takes a library off the list, never the open one, and says its files stay', async () => {
  const { page, errors } = await openApp('?matt');
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.locator('[data-testid="setup-issue"][data-code="library-is-shull-science"]').waitFor();
  await page.getByRole('button', { name: 'Libraries', exact: true }).click();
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
  await row('Personal').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.profile-row').count(), 1);
  assert.equal(await row('Teaching').getByRole('button', { name: 'Remove' }).count(), 0, 'the open library has no Remove');

  // The check no longer reports the old entry, and still points at the two places.
  await page.getByRole('button', { name: /Storage & sync/ }).click();
  await page.locator('[data-testid="setup-issue"][data-code="two-homes"]').waitFor();
  assert.equal(await page.locator('[data-code="library-is-shull-science"]').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});
