/* UI acceptance tests for the redesigned shell, against the labelled preview backend.
 *   Acceptance 16 - list and thumbnail views operate correctly.
 *   Acceptance 14 (UI half) - switching profile hides the other profile entirely.
 *   Interaction: immediate selection, multi-select, keyboard, drag-and-drop move with Undo, Ctrl+K. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const cwd = fileURLToPath(new URL('..', import.meta.url));
const PORT = 1421;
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

async function openApp(scheme = 'dark', query = '') {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: scheme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL_ + query);
  await page.waitForSelector('.trow');
  return { page, errors };
}
async function expectRows(page, names, sel = '.trow .nm span[title]') {
  await page.waitForFunction(([s, w]) => JSON.stringify([...document.querySelectorAll(s)].map((e) => e.textContent)) === JSON.stringify(w), [sel, names], { timeout: 5000 }).catch(() => {});
  assert.deepEqual(await page.locator(sel).allTextContents(), names);
}
async function enter(page, text) {
  await page.locator('.trow', { hasText: text }).first().dblclick();
  await page.waitForFunction((t) => [...document.querySelectorAll('.crumbs button')].pop()?.textContent.includes(t), text);
}
async function toUnit7(page) {
  await enter(page, 'Chemistry');
  await enter(page, 'Unit 07');
}
const UNIT7 = ['Presentations + Guided Notes', 'Quiz', 'Section 07.4 - Section 7.4', 'Worksheets', 'chem_u07_s7.1_avogadro.png', 'Unit 7 Reading - The Mole.pdf'];

test('the details of a document show at every window size, beside or under a list that stays put', async () => {
  const { page, errors } = await openApp();
  const panel = page.getByRole('complementary', { name: 'Details' }), button = page.getByRole('button', { name: 'Details panel' });
  // What the one window leaves for these screens: on a big screen, on laptops, at its usual size, and on half a screen.
  const check = async (name, heights) => {
    const row = page.locator('.scroller:not(.fresh) .trow', { hasText: name });
    for (const width of [1640, 1360, 1320, 1250, 1040, 996, 700]) {
      const height = width === 1320 || width === 1360 ? 860 : 830;
      if (await panel.count()) await page.getByRole('button', { name: 'Clear selection' }).last().click();
      await panel.waitFor({ state: 'detached' });
      await page.setViewportSize({ width, height });
      const before = await row.boundingBox();
      await row.click();
      assert.equal(await panel.count(), 0, 'not before a double-click is over');
      await panel.locator('.pill', { hasText: /version/i }).waitFor();
      const a = await row.boundingBox(), b = await panel.boundingBox();
      if (heights.has(width)) assert.ok(Math.abs(a.y - before.y) < 2, `${width}: the row stays where it is (${before.y} to ${a.y})`);
      assert.ok(b.x + b.width <= width && b.y + b.height <= height, `${width}: the panel is on the screen`);
      assert.ok(a.x + a.width <= b.x || a.y + a.height <= b.y, `${width}: the panel is not over the row`);
      const rows = await page.locator('.files-panel .scroller').boundingBox();
      const toolbar = await page.getByRole('toolbar', { name: 'Selected items' }).boundingBox();
      assert.ok(rows.y + rows.height <= toolbar.y + 1, `${width}: the selection bar has its own space`);
      assert.ok(a.width > 280, `${width}: there is room for a name (${a.width})`);
      await button.click();
      await panel.waitFor({ state: 'detached' });
      await button.click();
      await panel.waitFor();
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const beside = new Set([1640, 1360, 1320, 1250, 1040, 996]);
  await toUnit7(page);
  await check('chem_u07_s7.1_avogadro.png', beside); // a unit, which has two tabs above the list
  await enter(page, 'Worksheets');
  await panel.waitFor({ state: 'detached' }); // nothing is chosen in the folder that opened, so the details go
  await check('7.2 Practice Set.docx', beside);
  assert.deepEqual(errors, []);
  await page.close();
});

test('list view: folders first, breadcrumbs, sort toggles, unit header from the summary', async () => {
  const { page, errors } = await openApp();
  await expectRows(page, ['Chemistry', 'Geology', 'Physics']);
  await toUnit7(page);
  assert.deepEqual(await page.locator('.crumbs button').allTextContents(), ['', 'Teaching', 'Chemistry', 'Unit 07 - The Mole & Chemical Quantities']);
  await expectRows(page, UNIT7);
  assert.match(await page.locator('.hero-meta').textContent(), /Chemistry\s+·\s+9 resources\s+·\s+4 of 5 sections have files/);
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'), '80');
  await page.locator('.thead button', { hasText: 'Name' }).click();
  await expectRows(page, [...UNIT7.slice(0, 4).reverse(), ...UNIT7.slice(4).reverse()]);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the sidebar tree navigates and keeps ancestors open', async () => {
  const { page } = await openApp();
  await page.locator('.tree-row', { hasText: 'Chemistry' }).first().click();
  await page.locator('.tree-row', { hasText: 'Unit 07' }).click();
  await expectRows(page, UNIT7);
  assert.equal(await page.locator('.tree-row[aria-current="true"] .tname').textContent(), 'Unit 07 - The Mole & Chemical Quantities');
  await page.locator('.tree-row', { hasText: 'Worksheets' }).click();
  await expectRows(page, ['7.2 Practice Set Key.docx', '7.2 Practice Set.docx']);
  await page.close();
});

test('thumbnail view shows the same items and keeps the selection', async () => {
  const { page } = await openApp();
  await toUnit7(page);
  await page.locator('.trow', { hasText: 'Unit 7 Reading' }).click();
  await page.getByRole('button', { name: 'Thumbnail view' }).click();
  await expectRows(page, UNIT7, '.tile .tname');
  assert.equal(await page.locator('.tile[aria-selected="true"] .tname').textContent(), 'Unit 7 Reading - The Mole.pdf');
  await page.reload();
  await page.waitForSelector('.tile');
  await page.getByRole('button', { name: 'List view' }).click();
  await page.close();
});

test('selection is immediate; shift, ctrl, keyboard and the details panel follow it', async () => {
  const { page } = await openApp();
  await toUnit7(page);
  const rows = page.locator('.trow');
  await rows.nth(0).click();
  await rows.nth(2).click({ modifiers: ['Shift'] });
  assert.equal(await page.locator('.trow[aria-selected="true"]').count(), 3);
  await rows.nth(1).click({ modifiers: ['Control'] });
  assert.equal(await page.locator('.trow[aria-selected="true"]').count(), 2);
  await page.locator('.details .empty', { hasText: '2 items selected' }).waitFor();
  await page.keyboard.press('Escape');
  await rows.nth(4).click();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('.trow[aria-selected="true"] .nm span[title]').textContent(), 'Unit 7 Reading - The Mole.pdf');
  await page.locator('.details .d-name', { hasText: 'Unit 7 Reading - The Mole.pdf' }).waitFor();
  await page.locator('.details .props', { hasText: 'Reading' }).filter({ hasText: 'Category' }).waitFor();
  await page.close();
});

test('drag a file onto a folder row moves it, and Undo puts it back', async () => {
  const { page } = await openApp();
  await toUnit7(page);
  const src = await page.locator('.trow', { hasText: 'avogadro' }).boundingBox();
  const dst = await page.locator('.trow', { hasText: 'Worksheets' }).boundingBox();
  await page.mouse.move(src.x + 120, src.y + 20);
  await page.mouse.down();
  await page.mouse.move(src.x + 130, src.y + 26, { steps: 3 });
  await page.locator('.drag-ghost').waitFor();
  await page.mouse.move(dst.x + 120, dst.y + 22, { steps: 10 });
  assert.match(await page.locator('.drag-ghost').textContent(), /Move into Worksheets/);
  await page.mouse.up();
  await expectRows(page, UNIT7.filter((n) => !n.includes('avogadro')));
  await page.getByRole('status').filter({ hasText: 'Moved chem_u07_s7.1_avogadro.png to Worksheets' }).getByRole('button', { name: 'Undo' }).click();
  await expectRows(page, UNIT7);
  await page.close();
});

test('a drag can be cancelled with Escape and never moves onto its own folder', async () => {
  const { page } = await openApp();
  await toUnit7(page);
  const src = await page.locator('.trow', { hasText: 'Unit 7 Reading' }).boundingBox();
  await page.mouse.move(src.x + 120, src.y + 20);
  await page.mouse.down();
  await page.mouse.move(src.x + 140, src.y + 60, { steps: 6 });
  await page.locator('.drag-ghost').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.drag-ghost').waitFor({ state: 'detached' });
  await page.mouse.up();
  await expectRows(page, UNIT7);
  await page.close();
});

test('Ctrl+K finds a file or folder and jumps there', async () => {
  const { page } = await openApp();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search files, resources, or units' }).fill('mole');
  await page.getByRole('option', { name: /^Unit 07 - The Mole/ }).waitFor();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('.crumbs button')].pop()?.textContent.includes('Unit 07'));
  await expectRows(page, UNIT7);
  await page.close();
});

test('unit overview lists every section and filters to it', async () => {
  const { page } = await openApp();
  await toUnit7(page);
  await page.getByRole('tab', { name: 'Unit Overview' }).click();
  assert.equal(await page.locator('.sec .code').count(), 6);
  assert.match(await page.locator('.sec', { hasText: '7.5' }).textContent(), /nothing yet/);
  await page.locator('.sec', { hasText: '7.4' }).click();
  await expectRows(page, ['Section 07.4 - Section 7.4']);
  assert.equal(await page.getByLabel('Filter this folder').inputValue(), '7.4 ');
  await page.close();
});

test('profile isolation in the UI: switching hides the other profile entirely', async () => {
  const { page } = await openApp();
  await page.locator('.library-root').getByRole('button', { name: 'Personal', exact:true }).click();
  await expectRows(page, ['Coaching', 'Gaming']);
  assert.equal(await page.locator('.tree-row', { hasText: 'Chemistry' }).count(), 0);
  await page.locator('.library-root').getByRole('button', { name: 'Teaching', exact:true }).click();
  await expectRows(page, ['Chemistry', 'Geology', 'Physics']);
  await page.close();
});

test('rename refuses Windows-illegal names; recycle confirms first', async () => {
  const { page } = await openApp();
  await toUnit7(page);
  await page.locator('.trow', { hasText: 'Unit 7 Reading' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  const input = page.getByLabel('New name');
  await input.fill('Bad?.pdf');
  await page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await input.fill('Unit 7 Reading - Print.pdf');
  await page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click();
  await page.locator('.trow', { hasText: 'Print' }).waitFor();
  await page.locator('.trow', { hasText: 'Print' }).click();
  await page.keyboard.press('Delete');
  await page.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin', exact: true }).click();
  await page.locator('.trow', { hasText: 'Print' }).waitFor({ state: 'detached' });
  await page.close();
});

test('sidebar collapses with Ctrl+B and both themes render', async () => {
  const { page, errors } = await openApp('light');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await page.keyboard.press('Control+b');
  await page.waitForFunction(() => document.querySelector('.body')?.classList.contains('collapsed'));
  await page.keyboard.press('Control+b');
  assert.deepEqual(errors, []);
  await page.close();
});

test('icon rail: the sidebar folds to icons, counts become dots, and hidden labels show as tooltips', async () => {
  const { page, errors } = await openApp();
  await page.getByRole('button', { name: /Collapse sidebar/ }).click();
  await page.waitForFunction(() => Math.round(document.querySelector('.sidebar').getBoundingClientRect().width) <= 80, null, { timeout: 3000 });
  // Every destination is still reachable by its icon and keeps its accessible name.
  const recent = page.getByRole('button', { name: 'Recent', exact: true });
  assert.ok(await recent.isVisible());
  await recent.hover();
  await page.waitForSelector('.tip', { timeout: 2000 });
  assert.equal(await page.locator('.tip').textContent(), 'Recent');
  // A warm tooltip: the neighbour's tip appears immediately.
  await page.getByRole('button', { name: 'Favorites', exact: true }).hover();
  await page.waitForFunction(() => document.querySelector('.tip')?.textContent === 'Favorites', null, { timeout: 200 });
  await recent.click();
  await page.waitForFunction(() => document.querySelector('.side-link[aria-label="Recent"] .side-glow'));
  await page.getByRole('button', { name: /Expand sidebar/ }).click();
  await page.waitForFunction(() => document.querySelector('.sidebar').getBoundingClientRect().width > 200, null, { timeout: 3000 });
  // With labels visible, untruncated items show no tooltip.
  await page.mouse.move(5, 500);
  await page.getByRole('button', { name: 'Favorites', exact: true }).hover();
  await page.waitForTimeout(650);
  assert.equal(await page.locator('.tip').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the active tab carries one gliding highlight, and an async button ends on a check without changing width', async () => {
  const { page, errors } = await openApp();
  assert.equal(await page.locator('.tab-glow').count(), 1);
  await page.getByRole('button', { name: /^Settings/ }).click();
  await page.getByRole('button', { name: 'Updates & help', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.tab[aria-current="page"] .tab-glow'));
  assert.equal(await page.locator('.tab-glow').count(), 1);
  const btn = page.locator('button.async', { hasText: 'Run integrity check' });
  const w0 = (await btn.boundingBox()).width;
  await btn.click();
  await page.waitForFunction(() => document.querySelector('button.async[data-state="done"]'), null, { timeout: 3000 });
  assert.equal(Math.round((await btn.boundingBox()).width), Math.round(w0));
  await page.waitForFunction(() => !document.querySelector('button.async[data-state="done"]'), null, { timeout: 3000 });
  assert.ok(await page.getByRole('status').filter({ hasText: 'Passed.' }).count());
  assert.deepEqual(errors, []);
  await page.close();
});

test('Files: the right-click menu opens where you click and never moves the layout', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(URL_);
  await page.waitForSelector('.trow');
  const row = page.locator('.trow').first();
  const box = await row.boundingBox();
  await row.click({ button: 'right', position: { x: 60, y: box.height / 2 } });
  const menu = page.getByRole('menu');
  await menu.waitFor();
  const m = await menu.evaluate((el) => { const r = el.getBoundingClientRect(); return { pos: getComputedStyle(el).position, top: r.top, left: r.left, width: r.width, bottom: r.bottom }; });
  assert.equal(m.pos, 'fixed');
  assert.ok(Math.abs(m.top - (box.y + box.height / 2)) < 30, `menu opens at the click (${m.top} vs ${box.y})`);
  assert.ok(m.width < 400, `menu keeps its size (${m.width}px)`);
  // The window layout is untouched: the status bar stays at the bottom.
  const sb = await page.locator('.statusbar').boundingBox();
  assert.ok(Math.abs(sb.y + sb.height - 900) < 2, `status bar at the bottom (${sb.y + sb.height})`);
  // Copy path works also where the page may not use the clipboard by itself.
  await menu.getByRole('menuitem', { name: 'Copy path' }).click();
  await page.getByText('Path copied').waitFor();
  await page.evaluate(() => document.body.append(Object.assign(document.createElement('textarea'), { id: 'pasted' })));
  await page.locator('#pasted').focus();
  await page.keyboard.press('Control+v');
  assert.match(await page.locator('#pasted').inputValue(), /^[A-Z]:\\.+/);
  await page.close();
});

test('Files: checked items go to the Recycle Bin from the toolbar', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(URL_);
  await page.waitForSelector('.trow');
  const rows = page.locator('.trow');
  const before = await rows.count();
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ['Control'] });
  const bar = page.getByRole('toolbar', { name: 'Selected items' });
  await bar.getByText('2 selected').waitFor();
  await bar.getByRole('button', { name: 'Move to Recycle Bin' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to Recycle Bin' }).click();
  await page.waitForFunction((n) => document.querySelectorAll('.trow').length === n - 2, before);
  assert.equal(await bar.count(), 0, 'the bar goes away once nothing is selected');
  await page.close();
});

test('one sidebar, search and favorites navigate across libraries', async () => {
  const {page,errors} = await openApp();
  page.setDefaultTimeout(5000);
  await page.locator('.other-folder', {hasText:'Coaching'}).click();
  await expectRows(page, ['Practice plan.docx']);
  await page.locator('.trow').first().click({button:'right'});
  await page.getByText('Add to Favorites', {exact:true}).click();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox',{name: /Search files/}).fill('Unit 07');
  await page.getByRole('option', {name:/^Unit 07 - The Mole/}).first().click();
  await expectRows(page, UNIT7);
  await page.getByRole('button', {name:'Favorites',exact:true}).click();
  await page.getByRole('button',{name:'Practice plan.docx',exact:true}).click();
  await expectRows(page, ['Practice plan.docx']);
  assert.deepEqual(errors, []);
  await page.close();
});

test('linking requires confirmation and can be disconnected', async () => {
  const {page,errors} = await openApp('dark', '?two'); // SHULL Science itself is never linked
  page.setDefaultTimeout(5000);
  await page.locator('.topnav .tab',{hasText:'Settings'}).click();
  const button = name => page.getByRole('button',{name,exact:true});
  page.once('dialog', d=>d.accept('G:/My Drive/Private Library'));
  await button('Set up first PC').click();
  await button('Start syncing').click();
  await button('Disconnect this PC').click();
  await button('Set up first PC').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('suite navigation fits both themes and opening details leaves the folder in place', async () => {
  for (const [scheme, width] of [['dark', 1360], ['light', 1100]]) {
    const { page, errors } = await openApp(scheme);
    await page.setViewportSize({width, height: 800});
    await toUnit7(page);
    const row = page.locator('.trow', {hasText:'Worksheets'});
    await page.locator(".scroller:not(.fresh) .trow", {hasText:"Worksheets"}).waitFor();
    await row.hover({trial:true});
    const before = await row.boundingBox();
    await row.click();
    assert.ok(Math.abs((await row.boundingBox()).y - before.y) < 2);
    await page.getByRole('tab', {name:'Unit Overview'}).click();
    await page.locator('.seg-pill__tab.is-active', {hasText:'Unit Overview'}).waitFor();
    for (const selector of ['.topnav', '.main', '.overview', '.statusbar']) {
      assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1), selector);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('a folder that takes long shows none of the last one\'s files, and says what may be going on', async () => {
  const { page, errors } = await openApp();
  await page.clock.install();
  await page.evaluate(() => { window.previewHold = (cmd) => cmd === 'library_list'; });
  await page.locator('.trow', { hasText: 'Chemistry' }).first().dblclick();
  const waits = page.locator('.scroller [role=status]');
  await waits.waitFor();
  assert.equal(await page.locator('.trow').count(), 0);
  assert.equal(await waits.innerText(), 'Loading…');
  await page.clock.fastForward(8000);
  await waits.getByText('This is taking longer than usual.').waitFor();
  await page.evaluate(() => { delete window.previewHold; });
  await page.locator('.trow', { hasText: 'Unit 07' }).first().waitFor();
  assert.equal(await waits.count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('however often a folder changes while it is counted, it is counted once more', async () => {
  const { page, errors } = await openApp();
  await enter(page, 'Chemistry');
  await page.locator('.scroller:not(.fresh) .trow', { hasText: 'Unit 07' }).waitFor();
  await page.evaluate(() => {
    window.counts = new Set(); window.counting = true;
    window.previewHold = (cmd, a) => cmd === 'folder_summary' && a.path === 'Chemistry' && !!window.counts.add(a) && window.counting;
  });
  const counts = () => page.evaluate(() => window.counts.size);
  for (let i = 0; i < 4; i++) {
    const { x, y, width, height } = await page.locator('.scroller').boundingBox();
    await page.mouse.click(x + width / 2, y + height - 12, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Refresh' }).click();
    await page.waitForTimeout(120);
  }
  await page.waitForFunction(() => window.counts.size);
  assert.equal(await counts(), 1);
  await page.evaluate(() => { window.counting = false; });
  await page.waitForFunction(() => window.counts.size === 2);
  await page.waitForTimeout(300);
  assert.equal(await counts(), 2);
  assert.deepEqual(errors, []);
  await page.close();
});

test('a late answer about the document selected before is not shown at the one selected now', async () => {
  const { page, errors } = await openApp();
  await toUnit7(page);
  await enter(page, 'Worksheets');
  await page.evaluate(() => {
    window.asked = new Set(); // all of them: the one kept waiting is asked about again and again
    window.previewHold = (cmd, a) => { if (cmd === 'filed_badge') window.asked.add(a.path.split('/').pop()); return cmd === 'filed_badge' && a.path.endsWith('7.2 Practice Set.docx'); };
  });
  const row = (name) => page.locator('.scroller:not(.fresh) .trow').filter({ has: page.locator(`[title="${name}"]`) });
  for (const name of ['7.2 Practice Set.docx', '7.2 Practice Set Key.docx']) {
    await row(name).click();
    await page.waitForFunction((n) => window.asked.has(n), name);
  }
  const badge = page.getByTestId('filed-badge');
  // Let the answer go, and look once the page has had it.
  await page.evaluate(() => new Promise((had) => {
    const kept = window.previewHold;
    window.previewHold = (cmd, a) => { if (kept(cmd, a)) { delete window.previewHold; setTimeout(had, 100); } return false; };
  }));
  assert.equal(await badge.count(), 0);
  await row('7.2 Practice Set.docx').click();
  await badge.waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});
