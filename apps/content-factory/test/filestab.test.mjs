/* The Files tab in a real browser: File Butler's own screens (the build that is published) in Content Factory's
 * window, over a stand-in for `file-butler --bridge` that answers from the screens' made-up backend. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { at, go, menu, workworkDir } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const map = JSON.parse(readFileSync(join(here, '../publish.json'), 'utf8')).files;
const TYPES = { js: 'text/javascript', webp: 'image/webp', png: 'image/png', mp3: 'audio/mpeg', woff2: 'font/woff2', svg: 'image/svg+xml', html: 'text/html', css: 'text/css', mjs: 'text/javascript' };
const SHOT = process.env.SHOT_DIR;
let server, browser, url;
before(async () => {
  server = createServer((req, res) => {
    const want = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1)) || 'index.html';
    const f = map.find((m) => m.as === want);
    if (!f) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[want.split('.').pop()] ?? 'text/plain' }).end(readFileSync(join(root, f.path)));
  });
  await new Promise((ok) => server.listen(0, ok));
  url = `http://localhost:${server.address().port}/`;
  browser = await createRequire(import.meta.url)('playwright').chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections?.(); server?.close(); });

const DATA = '/home/t/.local/share/org.shull.filebutler';
const SET_UP = { [`${DATA}/bridge.json`]: JSON.stringify({ protocol: 1, version: '0.9.0', program: '/opt/file-butler', startedAt: 'one' }), '/opt/file-butler': '' };

/** The window with a pretend computer: a File Butler that answers from its preview backend, and nothing else set up. */
async function open({ reducedMotion = 'reduce', files = SET_UP, theme = 'dark', query = '', data = DATA } = {}) {
  const page = await browser.newPage({ reducedMotion, viewport: { width: 1360, height: 860 }, colorScheme: theme, deviceScaleFactor: SHOT ? 2 : 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(({ files, data }) => {
    if (window.parent !== window) return;
    const pc = window.__pc = { files, running: true, runs: [], asked: [], bridges: [], removed: [] };
    const there = (p) => p in pc.files || p === data || Object.keys(pc.files).some((f) => f.startsWith(`${p}/`));
    const spawn = (program, args) => {
      pc.runs.push(args.join(' '));
      if (args.includes('--start')) pc.running = true;
      const on = { data: [], close: [], exit: [], error: [] };
      const say = (m) => on.data.forEach((f) => f(`${JSON.stringify(m)}\n`));
      const end = () => on.close.forEach((f) => f(0, null));
      const alive = pc.running;
      if (!alive) setTimeout(end, 5);
      pc.bridges.push({ say, end });
      return {
        pid: Promise.resolve(7), stdout: { on: (_, f) => on.data.push(f) }, stderr: { on() {} }, on: (e, f) => on[e].push(f), kill: async () => end(),
        stdin: { end: async () => {}, write: async (l) => {
          const { id, cmd, args: a } = JSON.parse(l);
          pc.asked.push([cmd, a]);
          if (!alive) return;
          if (cmd === 'hello') return void say({ id, ok: { protocol: 1, version: '0.9.0', commands: [] } });
          if (cmd === 'pick_files') return void say({ id, ok: ['/home/t/a.pdf'] });
          const { mockCall } = await import('/files/mockBackend.mjs');
          mockCall(cmd, a).then((ok) => say({ id, ok: ok ?? null }), (e) => say({ id, err: String(e?.message ?? e) }));
        } },
      };
    };
    const desktop = {
      install: { state: async () => 'installed' },
      permissions: { state: async () => 'granted', request: async () => ({ 'full-access': 'granted' }), manage: async () => {} },
      os: { platform: async () => 'linux', homedir: async () => '/home/t', hostname: async () => 'T', tmpdir: async () => '/tmp' },
      app: { dock: { setIcon: async () => {}, setBadge: async () => {} } },
      window: { setOptions: async () => {}, hide: async () => {}, show: async () => {} },
      notification: { show: async () => {} }, tray: { set: async () => {} },
      fs: {
        exists: async (p) => there(p), readFile: async (p) => { if (!(p in pc.files)) throw new Error('ENOENT'); return pc.files[p]; },
        writeFile: async (p, t) => { pc.files[p] = t; }, rename: async (a, b) => { pc.files[b] = pc.files[a]; delete pc.files[a]; }, copyFile: async (a, b) => { pc.files[b] = pc.files[a]; },
        readdir: async () => [], mkdir: async () => {}, rm: async (p, o) => { pc.removed.push([p, o]); for (const f of Object.keys(pc.files)) if (f.startsWith(`${p}/`)) delete pc.files[f]; },
      },
      childProcess: { exec: async (c) => ({ stdout: /claude/.test(c) ? '2.1.4 (Claude Code)' : /rev-parse/.test(c) ? 'abc1234' : '', stderr: '', code: 0, signal: null, truncated: false }), spawn },
      shell: { openPath: async () => {} },
    };
    window.claude = { use: async (name) => (name === 'desktop' ? desktop : null) };
  }, { files, data });
  page.setDefaultTimeout(8000);
  if (process.env.DEBUG_CF) page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 300)));
  await page.goto(url + query);
  return { page, errors, screens: page.frameLocator('iframe[name="shull-files"]') };
}
const shot = (page, name) => SHOT && page.screenshot({ path: join(SHOT, `${name}.png`) });
const pc = (page, f) => page.evaluate(f);

test("File Butler's screens open in the window, in its look, with its one title and status bar", async () => {
  const { page, errors, screens } = await open();
  await go(page, 'files');
  await at(page, 'files');
  await screens.locator('.app.joined').waitFor();
  await screens.getByRole('treeitem').first().waitFor({ timeout: 10000 }).catch(() => {});
  assert.equal(await screens.locator('.brand, .winctl, .statusbar').count(), 0, 'the window around it has these');
  assert.equal(await screens.getByText('Preview data').count(), 0, 'these are the real files');
  assert.equal(await page.locator('#main').isVisible(), false, 'the main area makes room');
  assert.equal(await screens.locator('html').getAttribute('data-theme'), 'dark');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await screens.locator('html[data-theme="light"]').waitFor();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.locator(`${menu('inbox')} .tabcount`).waitFor();
  await shot(page, 'cf-files');
  await screens.getByRole('button', { name: /Expand sidebar/ }).click();
  await screens.locator('.tree-row', { hasText: 'Chemistry' }).first().click();
  await screens.locator('.tree-row', { hasText: 'Unit 07' }).first().click();
  await screens.getByRole('button', { name: /Collapse sidebar/ }).click();
  await screens.locator('.trow', { hasText: 'Unit 7 Reading' }).click();
  await screens.locator('.details .d-name').waitFor();
  for (const [width, height] of [[1320, 860], [1360, 860], [1040, 830], [800, 700], [640, 650]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(100);
    const fit = await screens.locator('.workspace').evaluate(el => {
      const rect = selector => el.querySelector(selector).getBoundingClientRect();
      const selection = rect('.sel-bar'), rows = rect('.scroller'), panel = rect('.details');
      return { width: el.clientWidth, scroll: el.scrollWidth, right: panel.right, window: innerWidth,
        separate: rows.bottom <= selection.top + 1 && (rows.right <= panel.left + 1 || rows.bottom <= panel.top + 1) };
    });
    assert.ok(fit.separate && fit.scroll <= fit.width + 1 && fit.right <= fit.window + 1, `${width}: ${JSON.stringify(fit)}`);
    await shot(page, `cf-library-${width}`);
  }
  await screens.getByRole('button', { name: 'Close details' }).click();
  await screens.locator('.details').waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1360, height: 860 });
  // Another tab and back: the screens are still where they were.
  await pc(page, () => { document.querySelector('iframe[name="shull-files"]').dataset.same = 'yes'; });
  await go(page, 'settings');
  assert.equal(await page.locator('#files').isVisible(), false);
  assert.equal(await page.locator('#main').isVisible(), true);
  await go(page, 'files');
  assert.equal(await page.locator('iframe[data-same="yes"]').isVisible(), true);
  assert.deepEqual(await pc(page, () => window.__pc.runs), ['--bridge'], 'one line to File Butler, there from the start');
  assert.deepEqual(errors, []);
  await page.close();
});

const ww = workworkDir();
test('Revise on a file in Files opens that document, ready to say what to change', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  // Set up, with WorkWork's course files, and File Butler's index of what is saved: the unit's reading, not the slides.
  const unit = 'Unit 07 - The Mole & Chemical Quantities', reading = 'Unit 7 Reading - The Mole.pdf', WW = '/home/t/WorkWork';
  const course = Object.fromEntries(['app/curriculum.mjs', 'templates/shull_name.cjs', 'standards/NAMING.md', ...['chemistry', 'physics', 'geology'].map((c) => `courses/${c}/DECISIONS.md`)].map((f) => [`${WW}/${f}`, readFileSync(join(ww, f), 'utf8')]));
  const id = '01JF0000000000000000000001';
  const { page, errors, screens } = await open({ files: { ...SET_UP, ...course,
    '/home/t/.config/shull-content-factory/settings.json': JSON.stringify({ workwork: WW, setupDone: true, claude: 'claude' }),
    '/home/t/Documents/Shull/Content Factory Outbox/library-index.json': JSON.stringify({ schema: 'shull.generation/1', kind: 'library-index', writtenAt: '2026-12-04T12:11:00Z', libraryRoot: '/home/t/Library', resources: [
      { resourceId: id, title: 'Unit 7 Reading - The Mole', course: 'chemistry', scope: 'unit', unit: 7, sections: [], type: 'Reading', files: [{ role: 'student', version: '', topic: 'the mole', format: 'pdf', path: `Chemistry\\${unit}\\${reading}`, revisionId: id, sha256: null }] }] }) } });
  await page.locator('#status', { hasText: 'WorkWork abc1234' }).waitFor();
  await page.keyboard.press('Escape'); // the opening check
  await go(page, 'files');
  const pick = async (name) => {
    if (!(await screens.locator('.trow', { hasText: name }).count())) {
      await screens.getByRole('button', { name: /Expand sidebar/ }).click();
      await screens.locator('.tree-row', { hasText: 'Chemistry' }).first().click();
      await screens.locator('.tree-row', { hasText: 'Unit 07' }).first().click();
      await screens.getByRole('button', { name: /Collapse sidebar/ }).click();
    }
    await screens.locator('.trow', { hasText: name }).click();
    await screens.locator('.details .d-name', { hasText: name }).waitFor();
    await screens.locator('.details').getByRole('button', { name: 'Revise' }).click();
  };
  await pick(reading);
  await page.locator('#main h1', { hasText: 'Revise: Unit 7 Reading - The Mole' }).waitFor();
  await at(page, 'library');
  assert.equal(await page.locator('#main').isVisible(), true);
  assert.ok(await page.locator('[data-revnote]').isVisible(), 'the notes box');
  await shot(page, 'cf-files-revise');
  // A file the index doesn't have says so, and the page stays where it is.
  await go(page, 'files');
  await pick('chem_u07_s7.1_avogadro.png');
  await page.locator('.toast', { hasText: "isn't one of your saved documents" }).waitFor();
  await at(page, 'files');
  assert.deepEqual(errors, []);
  await page.close();
});

test('files dropped on the screens are copied to a temp folder, imported from there, and the copies cleared away', async () => {
  const { page, errors, screens } = await open();
  await go(page, 'files');
  await screens.locator('.app.joined').waitFor();
  await screens.locator('body').evaluate(() => {
    const d = new DataTransfer();
    d.items.add(new File(['hello'], 'U3 notes.txt', { type: 'text/plain' }));
    for (const type of ['dragover', 'drop']) window.dispatchEvent(new DragEvent(type, { dataTransfer: d, clientX: 400, clientY: 300, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => window.__pc.removed.length === 1);
  const { asked, removed, files } = await pc(page, () => ({ asked: window.__pc.asked, removed: window.__pc.removed, files: Object.keys(window.__pc.files) }));
  const [, args] = asked.find(([c]) => c === 'library_import');
  assert.equal(args.sources?.length ?? args.paths?.length, 1);
  const from = (args.sources ?? args.paths)[0];
  assert.match(from, /^\/tmp\/shull-dropped-[0-9a-f-]{36}\/U3 notes\.txt$/);
  assert.equal(removed[0][0], from.replace(/\/U3 notes\.txt$/, ''), 'only the folder it made');
  assert.ok(!files.some((f) => f.includes('shull-dropped')));
  assert.deepEqual(errors, []);
  await page.close();
});

test('File Butler closed or missing: it says so, and starts it when asked', async () => {
  const { page, screens } = await open();
  await go(page, 'files');
  await screens.locator('.app.joined').waitFor();
  await pc(page, () => { window.__pc.running = false; window.__pc.bridges.at(-1).end(); });
  await page.getByRole('button', { name: 'Start File Butler' }).waitFor({ timeout: 15000 });
  assert.equal(await page.locator('iframe[name="shull-files"]').isVisible(), false);
  await shot(page, 'cf-files-closed');
  await page.getByRole('button', { name: 'Start File Butler' }).click();
  await screens.locator('.app.joined').waitFor();
  assert.equal(await page.locator('#files-note').count(), 0);
  await page.close();

  const { [`${DATA}/bridge.json`]: _gone, ...older } = SET_UP;
  const old = await open({ files: older });
  await go(old.page, 'files');
  await old.page.locator('#files-note').getByText('File Butler needs an update').waitFor();
  assert.deepEqual(await pc(old.page, () => window.__pc.runs), []);
  await shot(old.page, 'cf-files-old');
  await old.page.close();
});

/* ---------- the check when the window opens (views/opencheck.mjs, ADR-0029) ---------- */
/** A computer that has been set up: the window opens ready, so the check runs. */
const READY = { ...SET_UP, '/home/t/.config/shull-content-factory/settings.json': '{"setupDone":true}' };
const check = (page) => page.locator('#opencheck');

test('FENIX releases startup exactly once on skip, reduced motion, and normal completion', async () => {
  for (const end of ['Escape', 'pointer', 'reduce', 'change', 'complete']) {
    const { page, errors } = await open({ files: READY, query: '?drive=closed', reducedMotion: end === 'reduce' ? 'reduce' : 'no-preference' });
    const canvas = page.locator('.fenix-opening');
    if (end !== 'reduce') {
      await canvas.waitFor({ state: 'attached' });
      assert.equal(await page.locator('#app').evaluate(el => el.inert), true);
      assert.equal(await check(page).isVisible(), false);
      if (end === 'Escape') await page.keyboard.press('Escape');
      if (end === 'pointer') await page.mouse.click(300, 270);
      if (end === 'change') await page.emulateMedia({ reducedMotion: 'reduce' });
    } else assert.equal(await canvas.count(), 0);
    await page.evaluate(() => window.fenixOpeningDone);
    assert.equal(await canvas.count(), 0);
    assert.equal(await page.locator('#app').evaluate(el => el.inert || !!el.style.opacity), false);
    assert.equal(await page.locator('.brand-name').evaluate(el => el.style.clipPath), '');
    await check(page).getByText('Google Drive isn’t open on this PC').waitFor();
    assert.equal(await pc(page, () => window.__pc.runs.filter(r => r.includes('--start')).length), 1);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('when the window opens it starts File Butler, checks, and closes by itself when all is well', async () => {
  const { page, errors } = await open({ files: READY });
  await check(page).getByText('Every unit and section has its folder').waitFor();
  await shot(page, 'cf-check-ok');
  await check(page).waitFor({ state: 'hidden' });
  assert.equal(await pc(page, () => window.__pc.runs.some((r) => r.includes('--start'))), true, 'it does not wait for Files to be opened');
  assert.deepEqual(errors, []);
  await page.close();
});

test('Google Drive closed: the check says so and stays, can be skipped, and the status line goes on saying it', async () => {
  const { page, errors } = await open({ files: READY, query: '?drive=closed' });
  await check(page).getByText('Google Drive isn’t open on this PC').waitFor();
  await check(page).getByText('P4.2 Quiz.docx').waitFor();
  await shot(page, 'cf-check-closed');
  await page.waitForTimeout(2500);
  assert.equal(await check(page).isVisible(), true, 'it does not go away while something needs a hand');
  await check(page).getByRole('button', { name: 'Continue' }).click();
  await check(page).waitFor({ state: 'hidden' });
  await page.locator('#status', { hasText: 'Open Google Drive: 1 document waiting to be saved' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('missing unit folders are made from the check, and then it closes', async () => {
  const { page, errors } = await open({ files: READY, query: '?drive=folders' });
  await check(page).getByText('2 unit or section folders not made yet').waitFor();
  await shot(page, 'cf-check-folders');
  await check(page).getByRole('button', { name: 'Make them' }).click();
  await check(page).waitFor({ state: 'hidden' });
  assert.equal(await pc(page, () => window.__pc.asked.filter(([c]) => c === 'home_make_folders').length), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('a PC that still has its own library: the check shows the way to SHULL Science', async () => {
  const { page, errors, screens } = await open({ files: READY, query: '?two' });
  await check(page).getByText('Your documents are still in two places').waitFor();
  await shot(page, 'cf-check-two');
  await check(page).getByRole('button', { name: 'Show me' }).click();
  await at(page, 'onehome');
  await screens.getByRole('heading', { name: 'SHULL Science' }).waitFor();
  await shot(page, 'cf-onehome-two');
  assert.deepEqual(errors, []);
  await page.close();
});

test('the Sync screen says what the opening check said, and Sync now asks again', async () => {
  const { page, errors } = await open({ files: READY, query: '?drive=closed' });
  await check(page).getByRole('button', { name: 'Continue' }).click();
  await go(page, 'files');
  await go(page, 'sync');
  await at(page, 'sync');
  const sync = page.locator('.syncpage'), asked = () => pc(page, () => window.__pc.asked.filter(([c]) => c === 'home_status').length);
  await sync.getByRole('heading', { name: '2 things need a look' }).waitFor();
  await sync.getByText('P4.2 Quiz.docx').waitFor();
  assert.equal(await page.locator('.screen[data-screen=onehome], .screen[data-screen=backup]').count(), 0);
  await shot(page, 'cf-sync-closed');
  const before = await asked();
  await sync.getByRole('button', { name: 'Sync now' }).click();
  await sync.locator('[data-act=sync-now]:not([disabled])').waitFor();
  assert.ok(await asked() > before);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the settings for files are one screen of parts that open, without a menu of their own', async () => {
  const { page, errors, screens } = await open({ files: READY, query: '?two' });
  await check(page).getByRole('button', { name: 'Continue' }).click();
  await go(page, 'files');
  await screens.getByRole('button', { name: /Expand sidebar/ }).click();
  await screens.locator('.sync-row').first().click(); // File Butler's own way to its settings
  await screens.getByRole('heading', { name: 'Watched folders' }).waitFor();
  assert.equal(await screens.locator('.settings-nav').count(), 0, 'no menu inside the menu');
  assert.equal(await screens.locator('.settings-fold:not([hidden])').count(), 4);
  await screens.locator('summary', { hasText: 'Scans, alerts' }).click();
  const off = screens.locator('.switch input:disabled').first();
  if (await off.count()) assert.equal(await off.evaluate((x) => getComputedStyle(x).opacity), '0', 'no checkbox behind the switch');
  await shot(page, 'cf-settings-files');
  assert.deepEqual(errors, []);
  await page.close();
});

test('File Butler not updated yet: the check and the status line say so, and the check goes on once it is', async () => {
  const { [`${DATA}/bridge.json`]: bridge, ...older } = READY;
  const { page, errors } = await open({ files: older });
  await check(page).getByText('File Butler needs an update').waitFor();
  await page.locator('#status', { hasText: 'File Butler needs an update' }).waitFor();
  await shot(page, 'cf-check-old');
  assert.deepEqual(await pc(page, () => window.__pc.runs), [], 'the old one is left alone');
  await page.evaluate(([p, t]) => { window.__pc.files[p] = t; }, [`${DATA}/bridge.json`, bridge]);
  await check(page).getByText('Every unit and section has its folder').waitFor();
  await check(page).waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  await page.close();
});

test('a computer without File Butler opens without a check', async () => {
  const { [`${DATA}/bridge.json`]: _gone, ...none } = READY;
  const { page, errors } = await open({ files: none, data: null });
  await page.locator('#status .dot').first().waitFor();
  await page.waitForTimeout(400);
  assert.equal(await check(page).isVisible(), false);
  assert.deepEqual(await pc(page, () => window.__pc.runs), []);
  assert.deepEqual(errors, []);
  await page.close();
});
