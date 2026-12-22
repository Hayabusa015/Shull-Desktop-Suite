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

async function open(view = 'Inbox', query = '') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_ + query);
  await page.locator('.topnav .tab', { hasText: view }).click();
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
  assert.equal(await page.locator('.tab', { hasText: 'Inbox' }).locator('.badge').textContent(), '3');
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
  await page.waitForFunction(() => document.querySelector('.tab .badge')?.textContent === '1');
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
  // The suggested type may already have a valid preview. Exercise an explicitly blank type.
  await d.getByLabel('Type').selectOption('');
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
  const { page } = await open('Files');
  await page.locator('.library-root').getByRole('button', { name: 'Personal', exact:true }).click();
  await page.locator('.topnav .tab', { hasText: 'Inbox' }).click();
  await expectNames(page, ['benchy.gcode', 'Practice plan.docx']);
  await page.locator('li', { hasText: 'benchy.gcode' }).getByRole('button', { name: /Choose/ }).click();
  const d = page.getByRole('dialog');
  assert.equal(await d.getByRole('button', { name: 'Teaching document' }).count(), 0, 'no WorkWork filing in a personal profile');
  await d.getByRole('button', { name: /Gaming/ }).click();
  await d.getByRole('button', { name: 'File it' }).click();
  await d.waitFor({ state: 'detached' });
  // Filed by hand (without "Always file"): File Butler offers a rule; accepting creates it.
  const sug = page.getByRole('region', { name: 'Rule suggestion' });
  await sug.waitFor();
  assert.match(await sug.textContent(), /put 2 files like this in Gaming/);
  await sug.getByRole('button', { name: 'Make it a rule' }).click();
  await page.getByRole('status').filter({ hasText: 'New rule: .gcode files → Gaming' }).waitFor();
  await expectNames(page, ['Practice plan.docx']);
  // A same-named file can be saved as a new version of the library file (Phase 3).
  const item = page.locator('li', { hasText: 'Practice plan.docx' });
  assert.match(await item.textContent(), /new version/);
  await item.getByRole('button', { name: 'Save as new version' }).click();
  await expectNames(page, []);
  await page.getByRole('status').filter({ hasText: 'previous version is kept' }).waitFor();
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.getByRole('button', { name: 'Watched folders', exact: true }).click();
  await page.locator('.watch-row', { hasText: '.gcode files → Gaming' }).waitFor();
  await page.close();
});

test('watched folders: add, refuse a duplicate, set a course hint, remove', async () => {
  const { page } = await open('Settings');
  await page.getByRole('button', { name: 'Watched folders', exact: true }).click();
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
  await page.getByRole('button', { name: 'Watched folders', exact: true }).click();
  await page.getByLabel('Auto-file threshold').fill('0.5');
  await page.getByLabel('Suggestion threshold').fill('0.8');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'at or above' }).waitFor();
  await page.close();
});

test('drag an inbox card onto a sidebar folder to file it there', async () => {
  const { page } = await open();
  await page.locator('.tree-row', { hasText: 'Geology' }).click();
  await page.locator('.topnav .tab', { hasText: 'Inbox' }).click();
  await page.locator('.inbox-item').first().waitFor();
  const card = await page.locator('.inbox-item', { hasText: 'scan0001' }).locator('.inbox-name').boundingBox();
  const row = page.locator('.tree-row', { hasText: 'Unit 02' });
  await row.hover({ trial: true });
  const first = await row.boundingBox();
  await page.mouse.move(card.x + 10, card.y + 8);
  await page.mouse.down();
  await page.mouse.move(card.x + 30, card.y + 20, { steps: 3 });
  // The sidebar can still be settling when the drag starts (the Geology row just opened, and its
  // scroller is smooth), and Unit 02 is the last row before Physics, so a box read before the drag
  // can be a row out by the time the pointer gets there. Aim at where the row is now, and let the
  // ghost confirm the target before dropping. (CI failed here on main at dda546d and d03fd54 with
  // "File into Physics".)
  const ghost = page.locator('.drag-ghost');
  let folder = first, said = '';
  for (let i = 0; i < 10; i++) {
    folder = await row.boundingBox();
    await page.mouse.move(folder.x + 60, folder.y + folder.height / 2, { steps: i ? 2 : 12 });
    said = (await ghost.textContent()) ?? '';
    if (/File into Unit 02/.test(said)) break;
    await page.waitForTimeout(150);
  }
  if (folder.y !== first.y) console.log(`# Unit 02 row moved during the drag: y ${first.y} -> ${folder.y}`);
  assert.match(said, /File into Unit 02/);
  await page.mouse.up();
  await expectNames(page, ['2.3 Lab.pdf', 'SHULL_GEO_U02_S2.3_Activity.docx']);
  await page.getByRole('status').filter({ hasText: 'Filed scan0001.pdf' }).waitFor();
  assert.equal(await page.evaluate(() => performance.getEntriesByName('integrity_check').length), 1, 'the whole database is read when the library opens, not for every document');
  await page.close();
});

test('Inbox: a big import is sorted in groups, one decision per group', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_ + '?bulk');
  await page.waitForSelector('.trow');
  await page.locator('.topnav .tab', { hasText: 'Inbox' }).click();
  // More than 20 waiting: groups are the default view.
  const groups = page.getByRole('list', { name: 'Groups of waiting files' });
  await groups.waitFor();
  const chem = groups.getByRole('listitem', { name: /Old Chemistry › Unit 3, 20 files/ });
  await chem.waitFor();
  // Most files in this group would go to Unit 03, so that's the starting destination.
  await chem.getByText(/most of them would go here/).waitFor();
  // Untick one file, then file the rest with one click.
  await chem.getByRole('button', { name: /choose files/ }).click();
  await chem.getByRole('checkbox', { name: 'Copy of Lab_3.docx' }).uncheck();
  await chem.getByRole('button', { name: 'File 19 here' }).click();
  await chem.getByRole('status').filter({ hasText: /Filed 19 files into Unit 03/ }).waitFor();
  // The card leaves after its checkmark.
  await page.waitForFunction(() => ![...document.querySelectorAll('.group-card')].some((c) => /Old Chemistry › Unit 3, 20 files/.test(c.getAttribute('aria-label') ?? '')));
  // The one unticked file is still waiting; the rest are gone.
  await page.getByRole('button', { name: 'Each file', exact: true }).click();
  const list = page.getByRole('list', { name: 'Files waiting' });
  await list.getByText('Copy of Lab_3.docx').waitFor();
  assert.equal(await list.getByText('Lab_5 key.docx').count(), 0);
  // Grouping by name and by type both work.
  await page.getByRole('button', { name: 'Sort in groups', exact: true }).click();
  await page.getByRole('button', { name: 'Similar names' }).click();
  await groups.getByRole('listitem', { name: /Names starting “lab”/ }).waitFor();
  await page.getByRole('button', { name: 'File type' }).click();
  await groups.getByRole('listitem', { name: /Word documents/ }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('rules: the status bar and Settings say where the rules come from; a non-clone folder is refused', async () => {
  const { page, errors } = await open('Settings');
  await page.getByRole('button', { name: 'WorkWork', exact: true }).click();
  const bar = page.locator('.statusbar');
  await bar.getByRole('button', { name: /^Rules: WorkWork clone @ bfad000$/ }).waitFor();
  const card = page.locator('section', { hasText: 'Rules from WorkWork' });
  await card.getByText('Rules: WorkWork clone @ bfad000').waitFor();
  assert.match(await card.textContent(), /Documents\\Shull\\WorkWork/);
  assert.match(await card.textContent(), /P · Physics/);
  page.once('dialog', (d) => d.accept('C:\\Users\\Preview\\Desktop'));
  await card.getByRole('button', { name: 'Choose folder…' }).click();
  await page.getByRole('status').filter({ hasText: "isn't a WorkWork clone" }).waitFor();
  page.once('dialog', (d) => d.accept('D:\\Shull\\WorkWork'));
  await card.getByRole('button', { name: 'Choose folder…' }).click();
  await page.waitForFunction(() => document.querySelector('.settings-grid')?.textContent.includes('D:\\Shull\\WorkWork'));
  await card.getByRole('button', { name: 'Reload rules' }).click();
  await page.getByRole('status').filter({ hasText: 'Rules: WorkWork clone @ bfad000' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Fenix: Settings shows the outbox and the SHULL Science folder; a folder that isn\'t SHULL Science is refused', async () => {
  const { page, errors } = await open('Settings', '?two'); // before the move to SHULL Science, the folder can be chosen
  const card = page.locator('section', { hasText: 'Fenix' }).filter({ has: page.locator('#s-cf') });
  await card.getByText('G:\\My Drive\\SHULL Science').waitFor();
  assert.match(await card.textContent(), /Content Factory Outbox/);
  page.once('dialog', (d) => d.accept('C:\\Users\\Preview\\Desktop'));
  await card.getByRole('button', { name: 'Choose folder…' }).click();
  await page.getByRole('status').filter({ hasText: "doesn't look like SHULL Science" }).waitFor();
  page.once('dialog', (d) => d.accept('H:\\Shared drives\\SHULL Science'));
  await card.getByRole('button', { name: 'Choose folder…' }).click();
  await page.waitForFunction(() => document.querySelector('#s-cf')?.closest('section')?.textContent.includes('H:\\Shared drives\\SHULL Science'));
  await card.getByRole('button', { name: 'Find it automatically' }).click();
  await card.getByText('G:\\My Drive\\SHULL Science').waitFor();
  await page.waitForTimeout(1500); // let the button's done tick fade
  await card.screenshot({ path: process.env.SHOT_CF ?? '/dev/null' }).catch(() => {});
  assert.deepEqual(errors, []);
  await page.close();
});

test('Settings checks the library match and offers recovery at narrow widths', async () => {
  const page = await browser.newPage({ viewport: { width: 1040, height: 760 }, colorScheme: 'light' });
  await page.goto(URL_ + '?wrongLibrary');
  await page.locator('.topnav .tab', { hasText: 'Settings' }).click();
  await page.getByText(/outbox points to a different library/).waitFor();
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  await page.getByText(/outbox points to a different library/).waitFor();
  assert.equal(await page.locator('.settings-shell').evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await page.getByRole('button', { name: 'Review jobs' }).click();
  await page.locator('.ready-page').waitFor();
  await page.close();
});
