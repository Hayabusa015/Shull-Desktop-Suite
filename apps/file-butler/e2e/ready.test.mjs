/* Playbook B1 UI tests: the Ready-to-file view, the File button, Try again, and the Filed badge in the
 * details panel, against the preview backend. What the File command does is tested in crates/ingest. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const PORT = 1427;
const URL_ = `http://localhost:${PORT}/`;
const SHOT = process.env.SHOT_DIR;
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

async function open(view = 'Ready') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark', deviceScaleFactor: SHOT ? 2 : 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_);
  await page.locator('.topnav .tab', { hasText: view }).click();
  return { page, errors };
}
const shot = (page, name) => SHOT && page.screenshot({ path: `${SHOT}/${name}.png` });

test('Ready lists finished jobs, with a count on the tab, and what is still being made', async () => {
  const { page, errors } = await open();
  await page.locator('[data-testid="ready-list"] .ready-card').first().waitFor();
  assert.equal(await page.locator('[data-testid="ready-list"] .ready-card').count(), 2);
  assert.equal(await page.locator('.tab', { hasText: 'Ready' }).locator('.badge').textContent(), '2');
  const first = page.locator('.ready-card[data-job="9EER30"]');
  assert.match(await first.locator('.ready-title').textContent(), /Practice Set 7\.2/);
  assert.match(await first.locator('.ready-sub').textContent(), /Chemistry · Unit 7/);
  assert.equal(await first.locator('.ready-group').count(), 2, 'variants A and B are two documents');
  assert.equal(await first.locator('.pill').count(), 4);
  assert.match(await page.locator('.route-note').first().textContent(), /1 document is still being made/);
  assert.equal(await page.locator('[data-testid="filed-list"] .ready-card').count(), 1);
  await shot(page, 'ready-list');
  assert.deepEqual(errors, []);
  await page.close();
});

test('Save lifts the card, draws the check, and the card moves to Saved recently', async () => {
  const { page, errors } = await open();
  const card = page.locator('.ready-card[data-job="9EER30"]');
  // The save is over in a moment, so the page itself notes what it went through.
  await page.evaluate(() => {
    const seen = window.__seen = new Set();
    const look = () => {
      const c = document.querySelector('.ready-card.lift[data-job="9EER30"]');
      if (!c) return;
      seen.add('lifted');
      if (c.querySelector('button.ready-file')?.disabled) seen.add('button held');
      if (c.querySelector('.copy-stop[data-step=active]')) seen.add('saving');
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await card.getByRole('button', { name: /Save Practice Set/ }).click();
  await shot(page, 'ready-lifting');
  await page.waitForFunction(() => window.__seen.size === 3, null, { timeout: 10000 });
  await page.waitForFunction(() => !document.querySelector('[data-testid="ready-list"] [data-job="9EER30"]'), null, { timeout: 5000 });
  assert.equal(await page.locator('[data-testid="filed-list"] [data-job="9EER30"]').count(), 1);
  await page.waitForFunction(() => [...document.querySelectorAll('.tab')].find((t) => t.textContent.includes('Ready'))?.querySelectorAll('.badge').length === 1);
  assert.equal(await page.locator('.tab', { hasText: 'Ready' }).locator('.badge').textContent(), '1');
  await page.locator('.toast', { hasText: 'Saved in SHULL Science.' }).waitFor();
  const filed = page.locator('[data-testid="filed-list"] [data-job="9EER30"]');
  assert.match(await filed.locator('.copy-note').textContent(), /Saved in SHULL Science/);
  assert.deepEqual(await filed.locator('.copy-stop[data-step=done] b').allTextContents(), ['4 / 4']);
  await shot(page, 'ready-filed');
  assert.deepEqual(errors, []);
  await page.close();
});

test('a failed copy says why and Try again finishes it', async () => {
  const { page, errors } = await open();
  await page.locator('.ready-card[data-job="4KQ7M2"]').getByRole('button', { name: /Save Quiz/ }).click();
  const attention = page.locator('[data-testid="attention-list"] [data-job="4KQ7M2"]');
  await attention.waitFor();
  assert.match(await attention.locator('.notice').textContent(), /Google Drive for Desktop isn't running/);
  assert.ok(await attention.locator('.pill.ok').count() >= 1, 'the PC copy is kept');
  assert.ok(await attention.locator('.pill.bad').count() >= 1);
  assert.equal(await attention.locator('.copy-stop[data-step=done]').count(), 0);
  assert.deepEqual(await attention.locator('.copy-caption b').allTextContents(), ['0 / 2']);
  assert.equal(await attention.locator('[data-state=done]').count(), 0);
  await shot(page, 'ready-failed');
  // A mismatched job says why and offers no button: Content Factory makes it again.
  const mm = page.locator('[data-testid="attention-list"] [data-job="M1SM4T"]');
  assert.match(await mm.locator('.notice').textContent(), /doesn't have the name the ticket asked for.*Make it again\./);
  assert.equal(await mm.locator('button').count(), 0);
  await attention.getByRole('button', { name: /Try again/ }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="attention-list"] [data-job="4KQ7M2"]'), null, { timeout: 5000 });
  assert.equal(await page.locator('[data-testid="filed-list"] [data-job="4KQ7M2"]').count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the details panel shows the Filed badge for a filed document, and none for others', async () => {
  const { page, errors } = await open('Files');
  await page.waitForSelector('.trow');
  const reveal = async (name) => {
    for (let i = 0; i < 6 && !(await page.locator('.trow', { hasText: name }).count()); i++) {
      await page.locator('.trow', { hasText: /^(Chemistry|Unit 07|Worksheets)/ }).first().dblclick().catch(() => {});
      await page.waitForTimeout(150);
    }
    await page.locator('.trow', { hasText: name }).first().click();
  };
  await reveal('7.2 Practice Set.docx');
  const badge = page.locator('[data-testid="filed-badge"]');
  await badge.waitFor();
  assert.match(await badge.textContent(), /Saved in SHULL Science/);
  assert.equal(await badge.locator('.fb-chip.ok').count(), 1, 'one place, said once');
  await shot(page, 'details-badge');
  await reveal('7.2 Practice Set Key.docx');
  await page.waitForFunction(() => !document.querySelector('[data-testid="filed-badge"]'));
  assert.deepEqual(errors, []);
  await page.close();
});

test('personal profiles have no Ready tab', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
  await page.goto(URL_);
  await page.locator('.topnav .tab', { hasText: 'Ready' }).waitFor();
  await page.locator('.library-root').getByRole('button', { name: 'Personal', exact:true }).click();
  await page.locator('.topnav .tab', { hasText: 'Ready' }).waitFor({ state: 'detached' });
  await page.locator('.library-root').getByRole('button', { name: 'Teaching', exact:true }).click();
  await page.locator('.topnav .tab', { hasText: 'Ready' }).waitFor();
  await page.close();
});
