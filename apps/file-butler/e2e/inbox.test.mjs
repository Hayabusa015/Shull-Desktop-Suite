/* Phase 2 UI tests: Inbox decisions and watched-folder settings, against the preview backend.
 * The decisions themselves (classification, routing, verified moves) are tested in crates/ingest. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const PORT = 1422;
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

async function open(view = 'Inbox') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_);
  await page.getByRole('button', { name: new RegExp(`^${view}`) }).click();
  return { page, errors };
}
const names = (page) => page.locator('.inbox-name').allTextContents();
async function expectNames(page, want) {
  await page.waitForFunction((w) => JSON.stringify([...document.querySelectorAll('.inbox-name')].map((e) => e.textContent)) === JSON.stringify(w), want, { timeout: 5000 }).catch(() => {});
  assert.deepEqual(await names(page), want);
}

test('inbox lists waiting files with reasons and evidence; badge counts them', async () => {
  const { page, errors } = await open();
  await expectNames(page, ['2.3 Lab.pdf', 'SHULL_GEO_U02_S2.3_Activity.docx', 'scan0001.pdf']);
  assert.equal(await page.locator('.nav-item .count').textContent(), '3');
  const first = page.locator('.inbox-item').first();
  assert.match(await first.locator('.inbox-reason').textContent(), /Could be Chemistry or Geology or Physics/);
  assert.ok(await first.locator('.chips li').count() >= 2);
  assert.equal(await first.getByRole('button', { name: 'File as suggested' }).count(), 0, 'no suggestion without a destination');
  assert.deepEqual(errors, []);
  await page.close();
});

test('file as suggested and leave it both clear the item', async () => {
  const { page } = await open();
  await page.locator('.inbox-item', { hasText: 'SHULL_GEO' }).getByRole('button', { name: 'File as suggested' }).click();
  await expectNames(page, ['2.3 Lab.pdf', 'scan0001.pdf']);
  await page.getByRole('status').filter({ hasText: 'Filed' }).waitFor();
  await page.locator('.inbox-item', { hasText: 'scan0001' }).getByRole('button', { name: /Leave it/ }).click();
  await expectNames(page, ['2.3 Lab.pdf']);
  await page.waitForFunction(() => document.querySelector('.nav-item .count')?.textContent === '1');
  await page.close();
});

test('choose dialog: filing is only possible once identified, and shows where it will go', async () => {
  const { page } = await open();
  await page.locator('.inbox-item', { hasText: '2.3 Lab.pdf' }).getByRole('button', { name: /Choose/ }).click();
  const d = page.getByRole('dialog');
  await d.waitFor();
  const fileIt = d.getByRole('button', { name: 'File it' });
  assert.equal(await fileIt.isDisabled(), true);
  await d.getByLabel('Course').selectOption('geology');
  await d.getByLabel('Unit').selectOption('2');
  await d.getByLabel('Section').selectOption('2.3');
  assert.equal(await fileIt.isDisabled(), true, 'still needs a type');
  await d.getByLabel('Type').selectOption('Lab');
  await d.getByLabel('Answer key').check();
  await d.locator('.preview-box', { hasText: '2.3 Lab Key.pdf' }).waitFor();
  await page.waitForFunction(() => ![...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent === 'File it')?.disabled);
  await fileIt.click();
  await d.waitFor({ state: 'detached' });
  await expectNames(page, ['SHULL_GEO_U02_S2.3_Activity.docx', 'scan0001.pdf']);
  await page.close();
});

test('personal profile: file to a folder and remember it as a rule', async () => {
  const { page } = await open('Library');
  await page.getByLabel('Profile').selectOption({ label: 'Personal' });
  await page.getByRole('button', { name: /^Inbox/ }).click();
  await expectNames(page, ['benchy.gcode']);
  await page.getByRole('button', { name: /Choose/ }).click();
  const d = page.getByRole('dialog');
  assert.equal(await d.getByRole('button', { name: 'Teaching document' }).count(), 0, 'no WorkWork filing in a personal profile');
  await d.getByRole('button', { name: /Gaming/ }).click();
  await d.getByLabel(/Always file \.gcode/).check();
  await d.getByRole('button', { name: 'File it' }).click();
  await d.waitFor({ state: 'detached' });
  await expectNames(page, []);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('.watch-row', { hasText: '.gcode files → Gaming' }).waitFor();
  await page.close();
});

test('watched folders: add, refuse a duplicate, set a course hint, remove', async () => {
  const { page } = await open('Settings');
  await page.locator('.watch-row', { hasText: 'Downloads' }).waitFor();
  await page.getByLabel('Folder kind').selectOption('ai-output');
  await page.getByLabel('Folder path').fill('C:\\Users\\Preview\\AI Output');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const row = page.locator('.watch-row', { hasText: 'AI Output' });
  await row.waitFor();
  await page.getByLabel('Folder path').fill('C:\\Users\\Preview\\AI Output');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'already watched' }).waitFor();
  await row.getByLabel('Course hint').selectOption('chemistry');
  await page.waitForFunction(() => [...document.querySelectorAll('.watch-row')].some((r) => r.textContent.includes('AI Output') && r.querySelector('select')?.value === 'chemistry'));
  await row.getByRole('button', { name: /Stop watching/ }).click();
  await row.waitFor({ state: 'detached' });
  await page.close();
});

test('thresholds refuse an auto level below the suggestion level', async () => {
  const { page } = await open('Settings');
  await page.getByLabel('Auto-file threshold').fill('0.5');
  await page.getByLabel('Suggestion threshold').fill('0.8');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('alert').filter({ hasText: 'at or above' }).waitFor();
  await page.close();
});
