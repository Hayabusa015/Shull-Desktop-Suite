/* The page in a real browser, served from the same file map it is published from (publish.json), with
 * a stand-in for the Claude desktop app's `desktop` API whose files and commands are Node's own,
 * against a fake home folder and the real WorkWork checkout. Screenshots go to $SHOT_DIR. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, mkdirSync, existsSync, writeFileSync, promises as fs } from 'node:fs';
import { exec as execCb, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { at, go, menu, nothingNew, pasted, workworkDir } from './helpers.mjs';
import { writeSession } from './fixtures/crewlog.mjs';
import { answer, leave, seedJobs } from './fixtures/jobs.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const map = JSON.parse(readFileSync(join(here, '../publish.json'), 'utf8')).files;
const TYPES = { js: 'text/javascript', webp: 'image/webp', png: 'image/png', mp3: 'audio/mpeg', woff2: 'font/woff2', svg: 'image/svg+xml', html: 'text/html', css: 'text/css', mjs: 'text/javascript' };
const ww = workworkDir();
const SHOT = process.env.SHOT_DIR;
let server, browser, url;
/** Every stand-in terminal started, so none outlives the tests (an open shell keeps node from exiting). */
const shells = new Set();

const require = createRequire(import.meta.url);
before(async () => {
  server = createServer((req, res) => {
    const want = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1)) || 'index.html';
    const f = map.find((m) => m.as === want);
    if (!f) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[want.split('.').pop()] ?? 'text/plain' }).end(readFileSync(join(root, f.path)));
  });
  await new Promise((ok) => server.listen(0, ok));
  url = `http://localhost:${server.address().port}/`;
  browser = await require('playwright').chromium.launch();
});
after(async () => { for (const c of shells) c.kill('SIGKILL'); await browser?.close(); server?.closeAllConnections?.(); server?.close(); });

/** A page with the stand-in desktop API. `fake` answers commands by pattern (Claude Code isn't on CI). */
async function open({ home, reducedMotion = 'reduce', permission = 'granted', fake = {}, theme = 'dark', installed = true, planner = false, seed = {}, viewport = { width: 1360, height: 860 } } = {}) {
  const page = await browser.newPage({ viewport, reducedMotion, colorScheme: theme, deviceScaleFactor: SHOT ? 2 : 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  if (process.env.DEBUG_CF) page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 300)));
  const writes = [];
  await page.exposeFunction('__node', async (op, a, b) => {
    switch (op) {
      case 'exists': return existsSync(a);
      case 'read': return fs.readFile(a, b === 'base64' ? 'base64' : 'utf8');
      case 'write': writes.push(a); return fs.writeFile(a, b, 'utf8');
      case 'rename': writes.push(b); return fs.rename(a, b);
      case 'copy': writes.push(b); return fs.copyFile(a, b);
      case 'readdir': return (await fs.readdir(a, { withFileTypes: true })).map((d) => ({ name: d.name, isFile: d.isFile(), isDirectory: d.isDirectory(), isSymbolicLink: false }));
      case 'mkdir': writes.push(a); return fs.mkdir(a, { recursive: true });
      case 'exec': {
        // The stand-in Claude Code records no template check, so WorkWork's answer to it is a stand-in too.
        if (a.includes('check_factory_template')) return { stdout: 'Template check passed', stderr: '', code: 0, signal: null, truncated: false };
        for (const [re, r] of Object.entries(fake)) if (new RegExp(re).test(a)) return { stdout: '', stderr: '', code: 0, signal: null, truncated: false, ...r };
        const still = nothingNew(a);
        if (still) return { stderr: '', code: 0, signal: null, truncated: false, ...still };
        return new Promise((ok) => execCb(a, { cwd: b?.cwd, timeout: 20000 }, (e, stdout, stderr) => ok({ stdout, stderr, code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, signal: null, truncated: false })));
      }
    }
    throw new Error(`ENOSYS: ${op}`);
  });
  // The terminal: a plain sh with \r turned into \n (as a tty would), its output pushed into the page.
  const ptys = new Map();
  await page.exposeFunction('__pty', async (op, id, a) => {
    if (op === 'spawn') {
      const c = spawn('sh', [], { cwd: a.cwd, env: process.env });
      ptys.set(id, c); shells.add(c); c.on('exit', () => shells.delete(c));
      const send = (d) => page.evaluate(([i, x]) => window.__ptyEvent(i, 'data', x), [id, String(d)]).catch(() => {});
      c.stdout.on('data', send); c.stderr.on('data', send);
      c.on('exit', (code) => setTimeout(() => page.evaluate(([i, x]) => window.__ptyEvent(i, 'exit', { exitCode: x }), [id, code ?? 1]).catch(() => {}), 30));
      return true;
    }
    const c = ptys.get(id);
    if (op === 'write') return void c?.stdin.write(a.replace(/\r/g, '\n'));
    if (op === 'kill') return void c?.kill('SIGKILL');
    return true;
  });
  await page.addInitScript(({ home, permission, installed }) => {
    if (window.parent !== window) return; // the Files tab's own page has no desktop API
    const n = (...a) => window.__node(...a);
    let perm = permission;
    const desktop = !installed ? { install: { state: async () => 'available', request: async () => 'installed' } } : {
      install: { state: async () => 'installed' },
      permissions: { state: async () => perm, request: async () => { perm = 'granted'; return { 'full-access': perm }; }, manage: async () => {} },
      os: { platform: async () => 'linux', homedir: async () => home, hostname: async () => 'SHULL-TEST' },
      app: { dock: { setIcon: async (d) => { window.__icon = d; return { written: true }; } } },
      window: { setOptions: async () => ({ applied: 'now' }), hide: async () => { window.__hidden = true; }, show: async () => { window.__hidden = false; } },
      notification: { show: async ({ body }) => { (window.__told ??= []).push(body); } },
      tray: { set: async (o) => { window.__tray = o; return true; } },
      fs: {
        exists: (p) => n('exists', p), readFile: (p, enc) => n('read', p, enc), writeFile: (p, t) => n('write', p, t), rename: (a, b) => n('rename', a, b), copyFile: (a, b) => n('copy', a, b),
        readdir: (p) => n('readdir', p), mkdir: (p) => n('mkdir', p),
      },
      childProcess: { exec: (c, o) => n('exec', c, o) },
      pty: {
        spawn(file, args, opts) {
          const id = Math.random().toString(36).slice(2);
          const h = { data: [], exit: [], error: [] };
          (window.__ptyHandlers ??= {})[id] = h;
          window.__ptyLast = { id, cwd: opts?.cwd, cols: opts?.cols };
          window.__pty('spawn', id, { cwd: opts?.cwd });
          return { pid: Promise.resolve(1), onData: (f) => h.data.push(f), onExit: (f) => h.exit.push(f), onError: (f) => h.error.push(f),
            write: (d) => window.__pty('write', id, d), resize: async () => {}, kill: () => window.__pty('kill', id) };
        },
      },
      shell: { openPath: async (p) => { window.__opened = p; } },
    };
    window.__ptyEvent = (id, kind, x) => (window.__ptyHandlers?.[id]?.[kind] ?? []).forEach((f) => f(x));
    if (desktop.app) desktop.app.dock.setBadge = async (t) => { window.__badge = t; return true; };
    window.claude = { use: async (name) => (name === 'desktop' ? desktop : null) };
  }, { home, permission, installed });
  // The planner's storage: the fake artifact database (the same one the unit tests use) and a signed-in user.
  if (planner) {
    const src = readFileSync(join(here, 'fakedb.mjs'), 'utf8').replace(/^export /m, '');
    await page.addInitScript({ content: `${src}\n;(() => { const f = fakeDb(); for (const [k, v] of Object.entries(${JSON.stringify(seed)})) f.docs.set(k, v); window.__db = f; const use = window.claude.use; window.claude = { use: async (n) => (n === 'db' ? f.db : n === 'user' ? { id: async () => 'user_test' } : use(n)) }; })();` });
  }
  // xterm.js comes from jsdelivr in the app; here, from the same pinned versions in node_modules.
  await page.route(/cdn\.jsdelivr\.net\/npm\/pdfjs-dist@[^/]+\//, (r) => {
    const m = new URL(r.request().url()).pathname.match(/pdfjs-dist@[^/]+\/(.+)$/);
    r.fulfill({ contentType: m[1].endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body: readFileSync(join(here, '../node_modules/pdfjs-dist', m[1])) }).catch(() => {});
  });
  await page.route(/cdn\.jsdelivr\.net\/npm\/@xterm\//, (r) => {
    const m = new URL(r.request().url()).pathname.match(/@xterm\/([a-z-]+)@[^/]+\/(.+)$/);
    r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(here, '../node_modules/@xterm', m[1], m[2])) });
  });
  await page.goto(url);
  return { page, errors, writes };
}
const freshHome = () => mkdtempSync(join(tmpdir(), 'cf-shell-'));
const shot = (page, name) => SHOT && page.screenshot({ path: join(SHOT, `${name}.png`) });
const CLAUDE = { 'claude --version': { stdout: '2.1.4 (Claude Code)' } };
/** The job being made has the card at the top of the Queue. Open its terminal ("Watch it work") and wait for these words in it. */
async function watchNow(page, words) {
  await page.locator('#qnow:not([hidden]) .qjtop').waitFor();
  const watch = page.locator('#qnow [data-act=watch-job]');
  if (await watch.getAttribute('aria-expanded') !== 'true') await watch.click();
  await page.waitForFunction((t) => document.querySelector('#term')?.textContent.includes(t), words, { timeout: 15000 });
}
/** The row of a job on the Queue, by its id. */
const rowOf = (page, id) => page.locator(`#qlist .qrow[data-id="${id}"]`);

test('in a browser it offers to install, and nothing else', async () => {
  const { page, errors } = await open({ home: freshHome(), installed: false });
  await page.getByRole('button', { name: 'Install as app' }).waitFor();
  assert.match(await page.locator('#main').textContent(), /runs as a desktop app/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('access is asked from a click, then a fresh computer gets the setup checklist', async () => {
  const home = freshHome();
  const { page, errors, writes } = await open({ home, permission: 'prompt', fake: { 'claude --version': { code: 127 } } });
  await page.getByRole('button', { name: /Allow access/ }).click();
  await page.locator('.check[data-row="claude"].bad').waitFor();
  assert.match(await page.locator('.check[data-row="claude"]').textContent(), /Claude Code wasn't found/);
  assert.match(await page.locator('.check[data-row="workwork"]').textContent(), /isn't on this computer yet/);
  assert.equal(await page.locator('[data-act="finish"]').count(), 0, 'not ready yet');
  assert.deepEqual(writes, [], 'checking writes nothing');
  await shot(page, 'cf-setup-fresh');
  assert.deepEqual(errors, []);
  await page.close();
});

test('with WorkWork there: setup finishes and the course tree is real', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww }));
  const { page, errors, writes } = await open({ home, fake: CLAUDE });
  await page.locator('.check[data-row="claude"].ok').waitFor();
  await page.getByRole('button', { name: 'Make the outbox' }).click();
  await page.getByRole('button', { name: 'Open Fenix' }).click();
  assert.ok(writes.some((w) => w.endsWith('Content Factory Outbox')), 'the outbox was made');
  assert.ok(writes.every((w) => w.startsWith(home)), 'nothing written outside the home folder');
  // The tree: three courses, with WorkWork's real units.
  await page.locator('.cchip').first().waitFor();
  assert.deepEqual((await page.locator('.cchip').allTextContents()).map((t) => t.trim()), ['Chemistry', 'Physics', 'Geology']);
  const cur = await import(new URL(`file://${join(ww, 'app/curriculum.mjs')}`).href);
  const geo = cur.curriculum(readFileSync(join(ww, 'courses/geology/DECISIONS.md'), 'utf8'), 'geology');
  await page.locator('.cchip[data-c="geology"]').click();
  const u = geo.units.find((x) => x.unit === 4) ?? geo.units[1];
  await page.locator(`.ucard[data-u="${u.unit}"]`).click();
  await page.locator('.sections .sec').first().waitFor();
  assert.equal(await page.locator('.ucard[aria-pressed=true] .utitle').textContent(), u.title);
  assert.deepEqual(await page.locator('.sec .code').allTextContents(), u.sections.map((s) => s.code));
  assert.match(await page.locator('#status').textContent(), /Ember [0-9a-f]{7}/);
  assert.match(await page.evaluate(() => window.__icon ?? ''), /^data:image\/png;base64,/);
  await shot(page, 'cf-unit-dark');
  await go(page, 'rules');
  assert.match(await page.locator('#main').textContent(), /Document types/);
  await shot(page, 'cf-rules');
  assert.deepEqual(errors, []);
  await page.close();
});

test('Connect File Butler: each step reads from File Butler\'s own files, and the status bar follows', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const fbData = join(home, '.local', 'share', 'org.shull.filebutler');
  mkdirSync(fbData, { recursive: true });
  const fake = { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } };
  const { page, errors } = await open({ home, fake });
  await page.locator('.cchip').first().waitFor();
  await go(page, 'settings');
  const panel = page.locator('.connect');
  await panel.waitFor();
  // File Butler is here but hasn't written its index: it is waiting, and says what to do.
  assert.equal(await page.locator('.cstep[data-step=installed].ok').count(), 1);
  assert.equal(await page.locator('.cstep[data-step=outbox].wait').count(), 1);
  assert.match(await panel.textContent(), /Teaching library/);
  assert.match(await page.locator('#status').textContent(), /Nest hasn't looked at this folder yet/);
  await shot(page, 'cf-connect-waiting');
  // An old File Butler wrote the index: refused, with the version it found.
  const index = (version) => JSON.stringify({ schema: 'shull.generation/1', kind: 'library-index', writtenAt: '2026-12-04T10:00:00Z', fileButler: { version, rules: 'x' }, libraryRoot: join(home, 'Library'), resources: [] });
  await fs.writeFile(join(outbox, 'library-index.json'), index('0.7.0'));
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.locator('.cstep[data-step=version].bad').waitFor();
  assert.match(await panel.textContent(), /0\.7\.0.*needs 0\.7\.1/);
  assert.match(await page.locator('#status').textContent(), /Nest: needs updating/);
  await shot(page, 'cf-connect-old');
  // The right version: every step is green and it says Connected.
  await fs.writeFile(join(outbox, 'library-index.json'), index('0.7.1'));
  await page.getByRole('button', { name: 'Check again' }).click();
  await panel.waitFor({ state: 'detached' });
  assert.match(await page.locator('.check[data-row=fileButler]').textContent(), /connected/);
  await shot(page, 'cf-connect-ok');
  // Jobs finish by themselves unless turned off; the choice is saved in this computer's settings.
  const jobset = page.locator('.jobset', { has: page.locator('[data-act=auto-finish]') });
  assert.equal(await jobset.locator('[data-act=auto-finish][data-v=on]').getAttribute('aria-pressed'), 'true');
  assert.match(await jobset.textContent(), /Content Factory Outbox/);
  await jobset.locator('[data-act=auto-finish][data-v=off]').click();
  await jobset.locator('[data-act=auto-finish][data-v=off][aria-pressed=true]').waitFor();
  assert.equal(JSON.parse(await fs.readFile(join(settingsDir, 'settings.json'), 'utf8')).autoFinish, false);
  await shot(page, 'cf-settings-jobs');
  assert.deepEqual(errors, []);
  await page.close();
});

test('light theme', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true }));
  const { page, errors } = await open({ home, fake: CLAUDE, theme: 'light' });
  await page.locator('.sections .sec').first().waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await shot(page, 'cf-unit-light');
  assert.deepEqual(errors, []);
  await page.close();
});

test('the template gallery shows WorkWork\'s real previews; Student/Key and Choose work', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true }));
  const { page, errors, writes } = await open({ home, fake: CLAUDE });
  await page.locator('.tcard .tprev img').first().waitFor();
  const cards = await page.locator('.tcard:not(.none)').count();
  assert.ok(cards >= 5, `${cards} cards`);
  // every card's first page really rendered (a broken image has no natural width)
  await page.waitForFunction(() => [...document.querySelectorAll('.tprev img')].every((i) => i.complete && i.naturalWidth > 100));
  assert.ok(await page.locator('.tcard.none').count() >= 1, 'folders without a preview are listed as such');
  assert.match(await page.locator('.tcard.none').first().textContent(), /No preview yet/);
  await shot(page, 'cf-gallery-dark');
  // Student -> Key changes the notes preview to the key's
  const notes = page.locator('.tcard', { hasText: 'Guided / Cornell notes' });
  const before = await notes.locator('img').getAttribute('src');
  await page.getByRole('button', { name: 'Key', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.seg[aria-label="Which pages to preview"] [aria-pressed=true]')?.textContent === 'Key');
  await page.waitForFunction((b) => { const i = [...document.querySelectorAll('.tcard')].find((c) => c.textContent.includes('Guided / Cornell notes'))?.querySelector('img'); return i && i.src !== b; }, before);
  // Choose toggles, and is remembered across a reload of the card list
  await notes.getByRole('button', { name: 'Choose' }).click();
  assert.ok(await page.locator('.tcard.chosen', { hasText: 'Guided / Cornell notes' }).count());
  assert.match(await page.locator('.pickbar').textContent(), /Still to choose: at least one section/);
  // Click a preview: every page opens, Escape closes
  await notes.locator('.tprev').click();
  await page.locator('.sheet-pages img').first().waitFor();
  assert.ok(await page.locator('.sheet-pages img').count() >= 2);
  await shot(page, 'cf-gallery-pages');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal').count(), 0);
  // Another course: the tint follows, the previews follow
  await page.locator('.cchip[data-c="physics"]').click();
  await page.locator('.ucard').first().click();
  assert.equal(await page.locator('#main [data-course]').first().getAttribute('data-course'), 'physics');
  await page.waitForFunction(() => [...document.querySelectorAll('.tprev img')].every((i) => i.complete && i.naturalWidth > 100));
  assert.deepEqual(writes, [], 'looking at templates writes nothing');
  assert.deepEqual(errors, []);
  await page.close();
});

test('picking: course chips, unit cards, several sections, what exists, one-or-per-section', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true }));
  const file = (role, name) => ({ role, version: '', topic: 'x', format: 'docx', path: name, revisionId: null, sha256: null });
  await fs.writeFile(join(outbox, 'library-index.json'), JSON.stringify({
    schema: 'shull.generation/1', kind: 'library-index', writtenAt: '2026-12-04T10:00:00Z', fileButler: { version: '0.7.0', rules: 'x' }, libraryRoot: '/x',
    resources: [{ resourceId: 'R1', title: 'P1.2 Practice Set', course: 'physics', scope: 'section', unit: 1, sections: ['1.2'], type: 'Practice_Set', files: [file('student', 'a.docx'), file('key', 'b.pdf')] }],
  }));
  const { page, errors, writes } = await open({ home, fake: CLAUDE });
  await page.locator('.cchip').first().waitFor();
  assert.deepEqual(await page.locator('.cchip').allTextContents(), ['Chemistry', 'Physics', 'Geology']);
  assert.match(await page.locator('.pickbar').textContent(), /Still to choose: a template and at least one section/);
  // Physics -> its units; Unit 1 shows the Practice Set that File Butler indexed under 1.2
  await page.locator('.cchip', { hasText: 'Physics' }).click();
  assert.equal(await page.locator('#main [data-course]').first().getAttribute('data-course'), 'physics');
  await page.locator('.ucard', { hasText: 'U1' }).first().click();
  const tile = (code) => page.locator('.sec', { has: page.locator(`.code:text-is("${code}")`) });
  await tile('1.2').locator('.hv').waitFor();
  assert.match(await tile('1.2').locator('.hv').textContent(), /Practice Set \+ key/);
  assert.match(await tile('1.1').textContent(), /Nothing made yet/);
  // several sections, in order, with a count; the switch appears at two
  await tile('1.3').click();
  assert.equal(await page.locator('.splitrow').count(), 0, 'one section: no switch');
  await tile('1.1').click();
  assert.equal(await tile('1.1').getAttribute('aria-pressed'), 'true');
  await page.locator('.splitrow').waitFor();
  assert.match(await page.locator('.splitrow').textContent(), /2 sections chosen/);
  // template default: a worksheet is one per section, notes are one document; Matt's choice wins until the template changes
  await page.locator('.tcard', { hasText: 'Worksheet / practice set' }).getByRole('button', { name: 'Choose' }).click();
  assert.equal(await page.locator('.splitrow [data-v=each]').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('.pickbar').textContent(), /Worksheet \/ practice set · Physics Unit 1 · 1\.1, 1\.3 → 2 documents/);
  await page.locator('.splitrow [data-v=combined]').click();
  assert.match(await page.locator('.pickbar').textContent(), /→ 1 document(?!s)/);
  await page.locator('.tcard', { hasText: 'Guided / Cornell notes' }).getByRole('button', { name: 'Choose' }).click();
  assert.equal(await page.locator('.splitrow [data-v=combined]').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('.splitrow').textContent(), /usually covers them in one document/);
  await page.locator('.splitrow').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await shot(page, 'cf-picker');
  // the choice is kept per unit: another unit starts empty, and coming back finds it
  await page.locator('.ucard', { hasText: 'U2' }).first().click();
  assert.equal(await page.locator('.sec[aria-pressed=true]').count(), 0);
  await page.locator('.ucard', { hasText: 'U1' }).first().click();
  assert.equal(await page.locator('.sec[aria-pressed=true]').count(), 2);
  await page.getByRole('button', { name: 'Select all', exact: true }).click();
  assert.equal(await page.locator('.sec[aria-pressed=true]').count(), await page.locator('.sec').count());
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  assert.equal(await page.locator('.sec[aria-pressed=true]').count(), 0);
  assert.deepEqual(writes, [], 'picking writes nothing');
  assert.deepEqual(errors, []);
  await page.close();
});

test('without a library index the sections say why, and still work', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true }));
  const { page, errors } = await open({ home, fake: CLAUDE });
  await page.locator('.sec').first().waitFor();
  await page.waitForFunction(() => /hasn't written its library index yet/.test(document.querySelector('#main').textContent));
  await page.locator('.sec').first().click();
  assert.equal(await page.locator('.sec[aria-pressed=true]').count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('notes, options and forms feed a preview of the names, the prompt and the ticket', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true }));
  const { page, errors, writes } = await open({ home, fake: CLAUDE });
  await page.locator('.cchip').first().waitFor();
  assert.equal(await page.locator('#preview').count(), 0, 'nothing to preview before a template and a section');
  await page.locator('.cchip', { hasText: 'Physics' }).click();
  await page.locator('.ucard', { hasText: 'U1' }).first().click();
  const tile = (code) => page.locator('.sec', { has: page.locator(`.code:text-is("${code}")`) });
  await tile('1.2').click();
  await tile('1.3').click();
  assert.equal(await page.locator('#preview').count(), 0, 'still no template');
  await page.locator('.tcard', { hasText: 'Worksheet / practice set' }).getByRole('button', { name: 'Choose' }).click();
  await page.locator('#preview .files').waitFor();
  // none of the extra forms is ticked by default; only worksheet options are shown
  assert.equal(await page.locator('[data-form]:checked').count(), 0);
  assert.equal(await page.locator('[data-opt=equipment]').count(), 0);
  assert.ok(await page.locator('[data-opt=difficulty]').count());
  assert.deepEqual(await page.locator('#preview .files code').allTextContents(),
    ['P1.2 Practice Set - Acceleration.docx', 'P1.2 Practice Set - Acceleration.pdf', 'P1.3 Practice Set - Motion Graphs.docx', 'P1.3 Practice Set - Motion Graphs.pdf']);
  // the key adds key files
  await page.locator('[data-form=key]').check();
  assert.ok((await page.locator('#preview .files code').allTextContents()).includes('P1.2 Practice Set Key - Acceleration.docx'));
  // notes and options reach the prompt, as typed, without losing focus mid-word
  await page.locator('[data-note=overall]').fill('Keep it to one page.');
  await page.locator('[data-note="1.3"]').pressSequentially('Use a v-t graph.');
  await page.locator('[data-opt=difficulty]').selectOption('Harder');
  await page.locator('[data-opt=questions][value=Calculations]').check();
  const prompt = () => page.locator('#prompt').inputValue();
  const p = await prompt();
  assert.match(p, /^Start with the Overseer/);
  assert.match(p, /Keep it to one page\./);
  assert.match(p, /- 1\.3 Position-Velocity-Acceleration Graphing: Use a v-t graph\./);
  assert.match(p, /Difficulty: Harder/);
  assert.match(p, /Question types: Calculations/);
  assert.match(p, /P1\.3 Practice Set Key - Motion Graphs\.pdf/);
  // editing the prompt is kept when the job changes, with a way back
  await page.locator('#prompt').fill(p + '\nMy own line.');
  await page.locator('[data-form=ab]').check();
  assert.match(await prompt(), /My own line\./);
  assert.match(await page.locator('#preview').textContent(), /You edited the prompt, then changed the job/);
  await page.getByRole('button', { name: 'Use the new prompt' }).click();
  assert.doesNotMatch(await prompt(), /My own line\./);
  assert.match(await prompt(), /P1\.2 Practice Set A - Acceleration\.docx/);
  // Copy works also where the page may not use the clipboard by itself
  await page.locator('[data-act=copy-prompt]').click();
  await page.getByText('Prompt copied.').waitFor();
  assert.equal(await pasted(page), await prompt());
  // three versions instead of two: ticking A, B and C unticks A and B, and adds version C
  await page.locator('[data-form=abc]').check();
  assert.equal(await page.locator('[data-form=ab]').isChecked(), false);
  assert.match(await prompt(), /P1\.2 Practice Set C - Acceleration\.docx/);
  await page.locator('[data-form=abc]').uncheck();
  assert.doesNotMatch(await prompt(), /Practice Set [ABC] - /);
  // the ticket, as File Butler will read it: no notes, WorkWork's commit, this computer's name
  await page.locator('.ticket summary').click();
  const ticket = await page.locator('.ticket pre').textContent();
  assert.match(ticket, /"kind": "ticket"/);
  assert.match(ticket, /"template": "worksheet"/);
  assert.match(ticket, /"type": "Practice_Set"/);
  assert.match(ticket, /"device": "SHULL-TEST"/);
  assert.match(ticket, /"commit": "[0-9a-f]{40}"/);
  assert.match(ticket, /"jobId": "\(assigned when you generate\)"/);
  assert.doesNotMatch(ticket, /one page|v-t graph/);
  // another template shows its own options only, and slides have no key
  await page.locator('.tcard', { hasText: 'Lab handout' }).getByRole('button', { name: 'Choose' }).click();
  await page.locator('[data-opt=equipment]').waitFor();
  assert.equal(await page.locator('[data-opt=difficulty]').count(), 0);
  await page.locator('.tcard', { hasText: 'Section slide deck' }).getByRole('button', { name: 'Choose' }).click();
  await page.locator('#preview .files').waitFor();
  assert.equal(await page.locator('[data-form=key]').count(), 0);
  await page.locator('.tcard', { hasText: 'Worksheet / practice set' }).getByRole('button', { name: 'Choose' }).click();
  await page.locator('[data-note=overall]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot(page, 'cf-notes');
  await page.locator('#prompt').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot(page, 'cf-preview');
  assert.deepEqual(writes, [], 'planning a job writes nothing');
  assert.deepEqual(errors, []);
  await page.close();
});

test('Generate sound and motion are independent, and a failed submission stops both', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settings = join(home, '.config', 'shull-content-factory');
  mkdirSync(settings, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settings, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const { page, errors } = await open({ home, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, 'git (fetch|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.cchip', { hasText: 'Physics' }).click();
  await page.locator('.ucard', { hasText: 'U1' }).first().click();
  await page.locator('.sec', { has: page.locator('.code:text-is("1.2")') }).click();
  await page.locator('.tcard', { hasText: 'Worksheet / practice set' }).getByRole('button', { name: 'Choose' }).click();
  const sound = page.getByLabel('Generate sound');
  const button = page.locator('.pickbar .fx-ignite');
  await button.waitFor();
  await page.evaluate(() => {
    window.voices = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const entry = { loop: this.loop, duration: this.buffer.duration, ended: false };
      window.voices.push(entry);
      this.addEventListener('ended', () => { entry.ended = true; });
      return start.apply(this, args);
    };
  });
  await button.hover();
  await page.waitForFunction(() => window.voices.some(v => v.loop));
  assert.equal(await page.locator('.fx-plume').count(), 0);
  await page.mouse.move(1, 1);
  await page.waitForFunction(() => window.voices.every(v => v.ended));
  await sound.selectOption('off');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button.hover();
  await page.locator('.fx-plume').waitFor({ state: 'attached' });
  await page.waitForTimeout(180);
  assert.equal(await page.evaluate(() => window.voices.length), 1);
  await sound.selectOption('click');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button.hover();
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => window.voices.length), 1);
  // Hold a real submit at the filesystem boundary and then fail it.
  await page.evaluate(() => {
    const node = window.__node;
    window.attempts = 0;
    window.__node = async (op, path, ...args) => {
      if (['mkdir', 'write'].includes(op) && path.includes('Content Factory Outbox/')) {
        window.attempts++;
        await new Promise(resolve => { window.unblock = resolve; });
        throw Error('Test outbox unavailable');
      }
      return node(op, path, ...args);
    };
  });
  await button.click();
  await page.locator('.fx-busy-title', { hasText: 'Generating' }).waitFor();
  await page.locator('.submit[aria-busy=true]').click({ force: true });
  await page.waitForFunction(() => window.unblock && window.voices.some(v => !v.loop));
  assert.equal(await page.locator('.fx-plume').count(), 0);
  const voices = await page.evaluate(() => window.voices);
  assert.equal(voices.length, 2);
  assert.ok(Math.abs(voices[1].duration - 5.8) < .08);
  assert.equal(await page.evaluate(() => window.attempts), 1);
  await page.evaluate(() => window.unblock());
  await page.locator('.submit-reason', { hasText: 'Test outbox unavailable' }).waitFor();
  await page.waitForFunction(() => window.voices.every(v => v.ended));
  assert.equal(await page.locator('.fx-plume, .fx-busy-title, .fx-ignite').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Generate: the ticket is written, Claude Code runs in the terminal, Finished hands it to File Butler', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  const fakeClaude = join(here, 'fixtures', 'fake-claude.mjs');
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: fakeClaude }));
  // Claude Code saved an exact version here, and a newer one has come out since.
  mkdirSync(join(home, '.claude'));
  await fs.writeFile(join(home, '.claude', 'settings.json'), '{"model": "claude-sonnet-9-1"}');
  const { page, errors } = await open({ home, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.cchip').first().waitFor();
  await page.locator('.cchip', { hasText: 'Physics' }).click();
  await page.locator('.ucard', { hasText: 'U1' }).first().click();
  await page.locator('.sec', { has: page.locator('.code:text-is("1.2")') }).click();
  await page.locator('.tcard', { hasText: 'Worksheet / practice set' }).getByRole('button', { name: 'Choose' }).click();
  await page.locator('[data-note=overall]').fill('Keep it to one page.');
  await page.locator('.pickbar [data-act=generate]').waitFor();
  const creator = page.locator('.pickbar [data-creator]');
  const original = await creator.first().boundingBox();
  await creator.filter({ hasText: 'Codex' }).click();
  assert.deepEqual(await creator.first().boundingBox(), original, 'the switch stays put');
  assert.equal(await page.locator('.pickbar [data-creator=codex]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('html').getAttribute('data-creator'), 'codex');
  assert.equal(await page.locator('.pickbar [data-model-pick]').count(), 0);
  assert.equal(await page.locator('[data-note=overall]').inputValue(), 'Keep it to one page.');
  await creator.filter({ hasText: 'Claude' }).click();
  assert.equal(await page.locator('html').getAttribute('data-creator'), 'claude');
  assert.equal(await page.locator('.pickbar [data-model-pick] option:checked').textContent(), 'Newest Sonnet', 'of the kind Claude Code is set to');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await shot(page, 'cf-generate-bar');
  await page.locator('[data-act=generate]').click();
  assert.equal(await page.locator('.fx-plume').count(), 1, 'one wing burst');
  // The Queue: the job has the card at the top, and its terminal opens when it is asked for, with all it has said so far.
  await page.locator('#qnow:not([hidden]) .qjtop[data-course=physics]').waitFor();
  assert.equal(await page.locator('#term').count(), 0, 'no terminal until he looks');
  assert.equal(await page.locator('#qlist .qrow').count(), 0, 'the job being made is not listed twice');
  assert.match(await page.locator('#qlist').textContent(), /Nothing else in the queue\./);
  assert.equal(await page.locator('#qnow h2').textContent(), 'Practice Set Acceleration');
  await watchNow(page, 'Saved 2 files');
  // Ctrl+K searches from everywhere, also while the terminal has the keyboard.
  await page.locator('#term textarea').focus();
  await page.keyboard.press('Control+k');
  await page.locator('#find-q').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#find-q').waitFor({ state: 'hidden' });
  const ids = (await fs.readdir(outbox)).filter((n) => /^[0-9A-Z]{26}$/.test(n));
  assert.equal(ids.length, 1);
  const [jobId] = ids;
  assert.equal(await page.locator('#qnow [data-act=watch-job]').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#qnow .qoutputs li').count(), 2, 'what it has to make');
  const dir = join(outbox, jobId);
  const ticket = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
  assert.equal(ticket.jobId, jobId);
  assert.equal(ticket.workwork.pulled, true);
  assert.equal(ticket.createdBy.device, 'SHULL-TEST');
  assert.doesNotMatch(JSON.stringify(ticket), /one page/, 'notes stay in the prompt');
  const prompt = readFileSync(join(dir, 'prompt.md'), 'utf8');
  assert.match(prompt, /Keep it to one page\./);
  assert.ok(prompt.includes(dir), 'the prompt names the real job folder');
  assert.equal(await page.evaluate(() => window.__ptyLast.cwd), ww, 'Claude Code runs in the WorkWork clone');
  assert.ok(existsSync(join(dir, 'P1.2 Practice Set - Acceleration.docx')));
  assert.equal(existsSync(join(dir, 'finished.json')), false);
  assert.match(await page.locator('#qnow .st.big').textContent(), /Generating/);
  // The tray icon says what is being made, so the window can be hidden while the job runs.
  assert.match(await page.evaluate(() => window.__tray.toolTip), /^Making Practice Set \(Physics · Unit 1 · Section 1\.2\)/);
  await page.getByRole('button', { name: 'Hide and keep working' }).click();
  assert.equal(await page.evaluate(() => window.__hidden), true);
  await page.evaluate(() => { window.__tray.click(); window.__told = []; document.hasFocus = () => false; });
  assert.equal(await page.evaluate(() => window.__hidden), false);
  // The progress bar: an estimate, labelled so, that moves once the files exist.
  await page.locator('#qprog .prog .pseg').waitFor();
  assert.match(await page.locator('#qprog').textContent(), /so far/);
  // The course picture stays clear (Matt, 2026-12-23): the bar, the helpers and a question start under it.
  const underPicture = async (what) => {
    // Both in one go: this part of the page is drawn again while the job writes.
    const up = await page.waitForFunction((w) => {
      const [pic, part] = ['#qnow .qjtop', w].map((s) => document.querySelector(s)?.getBoundingClientRect());
      return pic?.height && part?.height ? { px: Math.round(pic.bottom - part.top) } : null;
    }, what).then((h) => h.jsonValue());
    assert.ok(up.px <= 0, `${what} starts ${up.px}px up the picture`);
  };
  await underPicture('#qprog .prog');
  await page.waitForFunction(() => /Checking and finishing/.test(document.querySelector('#qprog')?.textContent ?? ''), null, { timeout: 15000 });
  // Only counted files show as progress (Matt, 2026-12-07: no invented percentages).
  assert.match(await page.locator('#qprog').textContent(), /2 of 2 files written/);
  assert.equal(await page.locator('#qprog .pseg i.on').count(), 2);
  assert.equal(await page.locator('#qprog .pind').count(), 0, 'nothing left to count: no busy bar');
  // The strip under the card counts the real statuses, and says nothing is saved yet by not claiming it.
  assert.equal(await page.locator('#qsum b').textContent(), '1 job');
  assert.equal(await page.locator('#qsum .qshare').getAttribute('aria-label'), 'Jobs: 1 being made');
  assert.deepEqual(await page.locator('#qsum [data-act=queue-filter]').allTextContents(), ['All'], 'no heading to pick yet');
  await shot(page, 'queue-progress');
  // Who's working: read from Claude Code's own logs for this run's session, a lane and a card per agent.
  const args = JSON.parse(readFileSync(join(dir, '.fake-claude-args.log'), 'utf8').trim().split('\n')[0]), sid = args[1];
  assert.deepEqual(args.slice(2, 4), ['--model', 'sonnet'], 'asked for by kind, never by the saved version');
  assert.match(await page.locator('#qnow .qjob').textContent(), /2 files · Claude · Sonnet(?! \d)/);
  writeSession(home, sid, { start: Date.now() - 12 * 60000, model: 'claude-sonnet-9-2', last: 12 * 60000, agents: [
    { id: 'r1', type: 'researcher', description: 'Check the acceleration physics', after: 30000, last: 3 * 60000, finished: true },
    { id: 'd1', type: 'designer', description: 'Build the P1.2 practice set', after: 4 * 60000, last: 8 * 60000 - 5000, doing: 'Render the PDF' },
    { id: 'a1', type: 'auditor', description: 'QA gate on the practice set', after: 9 * 60000, last: 30000, tool: 'Read' } ] });
  await page.locator('#qcrew .crew .crewcard.r-designer.working').waitFor({ timeout: 8000 });
  assert.deepEqual(await page.locator('#qcrew .lane .lname').allTextContents(), ['Overseer', 'Researcher', 'Designer', 'Auditor']);
  assert.match(await page.locator('#qcrew .crewcard.r-designer').textContent(), /Build the P1\.2 practice set.*Writing P1\.2 Practice Set - Acceleration\.docx/s);
  assert.match(await page.locator('#qcrew .crewcard.r-researcher .cstate').textContent(), /Done/);
  assert.match(await page.locator('#qcrew .crewcard.r-auditor .cstate').textContent(), /Waiting/);
  assert.match(await page.locator('#qcrew .crewhead').textContent(), /4 agents/);
  // The version each of them really runs on is in its log.
  assert.match(await page.locator('#qnow .qjob').textContent(), /2 files · Claude · Sonnet 9\.2/);
  assert.deepEqual(await page.locator('#qcrew .cnums span:first-child').allTextContents(), ['Sonnet 9.2', 'Sonnet 9.2', 'Sonnet 9.2', 'Sonnet 9.2']);
  // The card itself says in one line who is busy, whether or not he watches.
  assert.match(await page.locator('#qteam').textContent(), /Designer\s*Writing P1\.2 Practice Set - Acceleration\.docx/);
  await underPicture('#qteam .qmate');
  await page.locator('#qcrew').scrollIntoViewIfNeeded();
  await shot(page, 'cf-queue-crew');
  assert.equal(await page.evaluate(() => window.__badge), '1');
  await page.waitForTimeout(300);
  await shot(page, 'cf-queue-running');
  // The creator stops to ask: the Queue says so, the tab is marked, and an alert goes out while another window is in front.
  const id = await page.evaluate(() => window.__ptyLast.id);
  await page.evaluate((i) => window.__ptyEvent(i, 'data', '\r\n\u001b[1mBash command\u001b[0m\r\nDo you want to proceed?\r\n\u001b[36m❯\u001b[1C1.\u001b[1CYes\u001b[0m\r\n  2. No, and tell Claude what to do differently (esc)\r\n'), id);
  await page.locator('.qasking').waitFor({ timeout: 12000 });
  assert.match(await page.locator('.qasking').textContent(), /Claude is waiting for your answer\. Do you want to proceed\?/);
  await underPicture('.qasking');
  await page.waitForFunction(() => document.querySelector('#qprog .progtop b')?.textContent === 'Waiting for your answer', null, { timeout: 5000 });
  assert.equal(await page.locator(`${menu('queue')} .tabcount.ask`).count(), 1);
  assert.deepEqual(await page.evaluate(() => window.__told), ['Practice Set (Physics · Unit 1 · Section 1.2) is waiting for your answer: Do you want to proceed?']);
  assert.match(await page.evaluate(() => window.__tray.toolTip), /^Waiting for your answer/);
  // The answer is given in the terminal, so that is what stands under the question.
  const [say, tty] = [await page.locator('.qasking').boundingBox(), await page.locator('#term').boundingBox()];
  assert.ok(tty.y - (say.y + say.height) < 120, `the terminal starts ${Math.round(tty.y - say.y - say.height)}px under the question`);
  await shot(page, 'cf-queue-asking');
  await page.evaluate(() => { window.__told = []; });
  await page.getByRole('button', { name: /Finished – hand to Nest/ }).click();
  // The card is gone, and the job stands in the list, open, with what happens to it next.
  await page.locator('.qrow.open .qdetail .st.big', { hasText: 'waiting for Nest' }).waitFor();
  assert.equal(await rowOf(page, jobId).locator('.qdetail').count(), 1);
  assert.equal(await page.locator('#qnow').isHidden(), true);
  assert.equal(await page.locator('.qasking').count(), 0, 'handoff clears the pending question immediately');
  assert.equal(await page.locator('#qlist .qgroup').getAttribute('data-group'), 'checking');
  assert.equal(await page.locator('#term').count(), 0, 'the terminal closes with the run');
  const fin = JSON.parse(readFileSync(join(dir, 'finished.json'), 'utf8'));
  assert.deepEqual([fin.outcome, fin.claudeExitCode, fin.attempt], ['completed', 0, 1]);
  // File Butler writes its receipt: the job shows as ready to save.
  const sha = (await import('node:crypto')).createHash('sha256').update(readFileSync(join(dir, 'job.json'))).digest('hex');
  await fs.writeFile(join(dir, 'receipt.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'receipt', jobId, ticketSha256: sha, writtenAt: new Date(Date.now() + 2000).toISOString(), state: 'ready', problems: [], outputs: [], unexpected: [] }));
  await page.locator('.qdetail .st.big', { hasText: 'ready to save' }).waitFor({ timeout: 10000 });
  assert.deepEqual(await page.evaluate(() => window.__told), ['Practice Set (Physics · Unit 1 · Section 1.2) is ready to review. Nothing else is waiting in the queue.'], 'told once, while the window was not in front');
  assert.deepEqual(await page.locator('#qsum [data-act=queue-filter]').allTextContents(), ['All', 'Waiting on you 1']);
  assert.equal(await page.locator('#qlist .qghead h2').textContent(), 'Waiting on you 1');
  assert.equal(await rowOf(page, jobId).getAttribute('data-status'), 'needs-review');
  assert.match(await page.locator('.qrow.open .qjob').textContent(), /Claude · Sonnet 9\.2/, 'kept with the job');
  assert.equal(await page.evaluate(() => window.__badge), '');
  // Run details: who did what, the terminal's text, and the job's folder.
  const details = page.locator('.qrow.open [data-act=watch-job]', { hasText: 'Run details' });
  assert.equal(await details.getAttribute('aria-expanded'), 'false');
  await details.click();
  await page.waitForFunction(() => document.querySelector('.qrow.open #term')?.textContent.includes('Saved 2 files'));
  // The run has ended: no card keeps working (Dec 14, the Overseer stuck on "Writing its report" on a filed job).
  await page.locator('#qcrew .crewcard.r-overseer.done').waitFor({ timeout: 8000 });
  assert.match(await page.locator('#qcrew .crewcard.r-overseer .cstate').textContent(), /Done/);
  assert.equal(await page.locator('#qcrew .crewcard.working, #qcrew .crewcard.waiting, #qcrew .cdoing').count(), 0);
  assert.match(await page.locator('#qcrew .crewcard.r-designer .cstate').textContent(), /Stopped/);
  assert.doesNotMatch(await page.locator('#qcrew .crewhead').textContent(), /working now/);
  await page.getByRole('button', { name: 'Open folder' }).click();
  assert.equal(await page.evaluate(() => window.__opened), dir);
  await shot(page, 'cf-queue-ready');
  await details.click();
  assert.equal(await page.locator('#term, #qfoot').count(), 0, 'and closed again');
  await page.getByRole('button', { name: 'Review files' }).click();
  await at(page, 'review');
  assert.deepEqual(errors, []);
  await page.close();
});

test('every unit of every course opens in Create with every template, and on the Unit map', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const { page, errors } = await open({ home, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.tab').first().waitFor({ timeout: 60000 });
  await go(page, 'create');
  await page.locator('.tcard .tprev img').first().waitFor();
  const r = await page.evaluate(async () => {
    const tick = () => new Promise((ok) => setTimeout(ok, 0));
    const press = async (sel) => { const b = document.querySelector(sel); if (!b) return false; b.click(); await tick(); await tick(); return true; };
    const main = document.querySelector('#main'), toast = document.querySelector('#toast');
    const bad = [], seen = { units: 0, combos: 0 };
    const look = (where) => {
      if (!toast.hidden && /Cannot read|is not a function|undefined|is not defined/.test(toast.textContent)) bad.push(`${where}: ${toast.textContent.trim()}`);
      const odd = main.innerText.match(/.{0,40}\b(undefined|NaN|\[object Object\])\b.{0,20}/);
      if (odd) bad.push(`${where}: the page says "${odd[0]}"`);
      toast.hidden = true;
    };
    const courses = [...document.querySelectorAll('.cchip[data-c]')].map((x) => x.dataset.c);
    for (const c of courses) {
      await press(`.cchip[data-c="${c}"]`);
      const units = [...document.querySelectorAll('.ucard[data-u]')].map((x) => x.dataset.u);
      for (const u of units) {
        seen.units += 1;
        await press(`.ucard[data-c="${c}"][data-u="${u}"]`);
        for (const b of [...document.querySelectorAll('.sec[aria-pressed="false"]')].map((x) => x.dataset.code)) await press(`.sec[data-code="${b}"]`);
        look(`${c} unit ${u}`);
        for (const x of document.querySelectorAll('.sec')) if (x.textContent.length > 220) bad.push(`${c} ${x.dataset.code}: the section's name runs on`);
        for (const f of [...document.querySelectorAll('[data-act="pick"][data-fam]')].map((x) => x.dataset.fam)) {
          if (document.querySelector(`[data-act="pick"][data-fam="${f}"]`)?.getAttribute('aria-pressed') !== 'true') await press(`[data-act="pick"][data-fam="${f}"]`);
          seen.combos += 1;
          if (document.querySelector(`[data-act="pick"][data-fam="${f}"]`)?.getAttribute('aria-pressed') !== 'true') bad.push(`${c} unit ${u} ${f}: it can't be chosen`);
          look(`${c} unit ${u} ${f}`);
        }
      }
    }
    return { bad, ...seen };
  });
  assert.deepEqual(r.bad, []);
  assert.ok(r.units >= 30 && r.combos > r.units * 5, `${r.units} units, ${r.combos} pairs looked at`);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Exam mode: from the Unit map, pick units, tick a multiple-choice and a written test with sliders, and get one job each', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  const fakeClaude = join(here, 'fixtures', 'fake-claude.mjs');
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: fakeClaude }));
  const { page, errors } = await open({ home, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.cchip').first().waitFor();
  // The Unit map opens the exam builder.
  await go(page, 'map');
  await page.locator('[data-act=map-exam][data-v=midterm]').click();
  await page.locator('.kcards').waitFor();
  assert.equal(await page.locator('[data-act=exam-mode][data-v=midterm]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.tcard').count(), 0, 'no template gallery in exam mode');
  await page.locator('.cchip', { hasText: 'Chemistry' }).click();
  assert.deepEqual(await page.locator('.kcard .khead b').allTextContents(), ['Study guide', 'Multiple-choice test', 'Written test']);
  assert.deepEqual(await page.locator('.kcard.on .khead b').allTextContents(), ['Multiple-choice test'], 'Chemistry starts with multiple choice only');
  assert.match(await page.locator('.pickbar').textContent(), /sections from at least two units/);
  await page.locator('.xuhead[data-u="1"]').click();
  assert.match(await page.locator('.pickbar').textContent(), /sections from at least two units/, 'one unit is not an exam');
  await page.locator('.xuhead[data-u="2"]').click();
  const u2 = page.locator('.xunit', { has: page.locator('.xuhead[data-u="2"]') });
  const total = await u2.locator('.xsec').count();
  await u2.locator('.xsec').last().click();
  assert.match(await u2.locator('.umeta').textContent(), new RegExp(`${total - 1} of ${total}`));
  assert.ok(await u2.evaluate((el) => el.classList.contains('some')));
  assert.match(await page.locator('.saved').textContent(), /Saved for the Chemistry midterm: Units 1, 2/);
  // Multiple choice: 40 questions at difficulty 4. Written: tick it, 5 problems, 3 versions.
  const slide = (path, v) => page.locator(`input[data-xopt="${path}"]`).evaluate((el, x) => { el.value = String(x); el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  await slide('mc.count', 40);
  await slide('mc.difficulty', 4);
  assert.equal(await page.locator('[data-xout="mc.count"]').textContent(), '40');
  assert.match(await page.locator('[data-xout="mc.difficulty"]').textContent(), /^4 · /);
  assert.match(await page.locator('.kcard.on').first().textContent(), /A only \(for Edulastic\)/);
  await page.locator('.khead[data-k=written]').click();
  await slide('written.count', 5);
  await page.locator('[data-act=xvers][data-k=written][data-v="3"]').click();
  assert.equal(await page.locator('[data-act=xvers][data-v="3"]').getAttribute('aria-pressed'), 'true');
  await page.locator('[data-xnote]').fill('Lean on the labs.');
  await page.locator('#preview .okline').waitFor();
  assert.match(await page.locator('#preview .okline').textContent(), /2 jobs, 16 files expected/);
  const names = await page.locator('#preview .files code').allTextContents();
  assert.deepEqual(names.filter((n) => n.endsWith('.docx')), [
    'C Midterm Test A - Units 1-2.docx', 'C Midterm Test A Key - Units 1-2.docx',
    'C Midterm Test A - Units 1-2 Written.docx', 'C Midterm Test A Key - Units 1-2 Written.docx',
    'C Midterm Test B - Units 1-2 Written.docx', 'C Midterm Test B Key - Units 1-2 Written.docx',
    'C Midterm Test C - Units 1-2 Written.docx', 'C Midterm Test C Key - Units 1-2 Written.docx']);
  assert.match(await page.locator('#preview').textContent(), /Chemistry\/Exams\/20\d\d-\d\d Midterm\//);
  assert.match(await page.locator('#preview textarea.prompt').first().inputValue(), /multiple choice, 40 questions.*Difficulty: 4 of 5/s);
  await page.locator('.kcards').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot(page, 'cf-exam-units');
  await page.locator('.pickbar [data-act=generate-exam]').waitFor();
  await shot(page, 'cf-exam-mode');
  await page.locator('[data-act=generate-exam]').click();
  // One is being made and has the card; the other waits under Up next.
  await page.locator('#qnow:not([hidden]) h2', { hasText: 'Midterm Test' }).waitFor();
  await page.locator('.qgroup[data-group=next] .qrow[data-status=queued]', { hasText: 'Next' }).waitFor();
  const ids = (await fs.readdir(outbox)).filter((n) => /^[0-9A-Z]{26}$/.test(n));
  assert.equal(ids.length, 2, 'one job per thing ticked');
  const tickets = ids.map((id) => JSON.parse(readFileSync(join(outbox, id, 'job.json'), 'utf8'))).sort((a, b) => a.exam.test.format.localeCompare(b.exam.test.format));
  assert.deepEqual(tickets.map((t) => t.exam.test), [
    { format: 'multiple-choice', count: 40, difficulty: 4, versions: 1 },
    { format: 'written', count: 5, difficulty: 3, versions: 3 }]);
  for (const t of tickets) {
    assert.equal(t.unit, undefined);
    assert.equal(t.exam.scope, 'midterm');
    assert.deepEqual(t.exam.units, [1, 2]);
    assert.equal(t.type, 'Test');
    assert.equal(t.resources[0].sections.filter((c) => c.startsWith('2.')).length, total - 1);
  }
  assert.ok(ids.every((id) => /Lean on the labs\./.test(readFileSync(join(outbox, id, 'prompt.md'), 'utf8'))));
  // Back to a unit and back: the midterm keeps its choices; the final has its own.
  await go(page, 'create');
  await page.locator('[data-act=exam-mode][data-v=unit]').click();
  await page.locator('.tcard').first().waitFor();
  await page.locator('[data-act=exam-mode][data-v=midterm]').click();
  assert.deepEqual(await page.locator('.kcard.on .khead b').allTextContents(), ['Multiple-choice test', 'Written test']);
  await page.locator('[data-act=exam-mode][data-v=final]').click();
  assert.deepEqual(await page.locator('.kcard.on .khead b').allTextContents(), ['Multiple-choice test']);
  assert.equal(await page.locator('.xunit.all, .xunit.some').count(), 0, 'the final has its own units');
  assert.deepEqual(errors, []);
  await page.close();
});

test('Whole unit: every document a unit needs, in build order, queued as one job each, with a checkpoint', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  const fakeClaude = join(here, 'fixtures', 'fake-claude.mjs');
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: fakeClaude }));
  const { page, errors } = await open({ home, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.cchip').first().waitFor();
  await page.locator('[data-act=exam-mode][data-v=whole]').click();
  await page.locator('.cchip', { hasText: 'Physics' }).click();
  await page.locator('.ucard[data-c="physics"][data-u="1"]').click();
  await page.locator('.wustage').first().waitFor();
  assert.equal(await page.locator('.tcard').count(), 0, 'no template gallery for a whole unit');
  // Stages in WorkWork's build order; the usual ones ticked.
  const stages = await page.locator('.wustage .sub3').allTextContents();
  const order = ['Slides', 'Guided notes', 'Practice sets', 'Study guide'].map((s) => stages.findIndex((t) => t.includes(s)));
  assert.ok(order.every((i) => i >= 0) && order.every((i, n) => n === 0 || i > order[n - 1]), `stages in order: ${stages.join(' | ')}`);
  const sections = await page.locator('.kcard.on .wusecs').first().locator('.xsec').count();
  // Untick the last section of the slides, then put it back; tick a checkpoint before the study guide.
  const slides = page.locator('.kcard.on', { has: page.locator('[data-act=wu-tick][data-fam=slide]') });
  await slides.locator('.xsec').last().click();
  assert.equal(await page.locator('.kcard.on', { has: page.locator('[data-act=wu-tick][data-fam=slide]') }).locator('.xsec[aria-pressed=true]').count(), sections - 1);
  await page.locator('.kcard.on', { has: page.locator('[data-act=wu-tick][data-fam=slide]') }).locator('.xsec').last().click();
  await page.locator('input[data-wucheck="study"]').check();
  await page.locator('#wuplan .wuhold').first().waitFor();
  await page.locator('[data-wunote]').fill('Use the cart track lab.');
  // WorkWork decides which documents a unit needs, so the counts come from the plan on the page, not from here.
  const expected = Number((await page.locator('#wuplan .okline').textContent()).match(/(\d+) jobs/)[1]);
  const pauses = await page.locator('#wuplan .wuhold').count();
  assert.ok(expected >= sections + 3, `${expected} jobs: at least a deck, notes, a practice set per section and a study guide`);
  assert.match(await page.locator('.pickbar').textContent(), pauses === 1 ? /pauses once/ : new RegExp(`pauses ${pauses} times`));
  await shot(page, 'cf-whole-unit');
  await page.locator('.pickbar [data-act=wu-generate]').click();
  // Every job shows: the one being made on its card, all the others in line, however many there are.
  await page.waitForFunction((n) => document.querySelectorAll('#qlist .qrow').length + (document.querySelector('#qnow')?.hidden === false ? 1 : 0) === n, expected, { timeout: 30000 });
  const line = (await page.locator('.qgroup[data-group=next] .qs').allTextContents()).map((x) => x.trim());
  assert.deepEqual(line.slice(0, 2), ['Next', '2nd in line']);
  assert.match(line.at(-1), new RegExp(`^${line.length}(st|nd|rd|th) in line$`), 'the last one says how many are before it');
  // The run in the saved queue keeps the order the jobs were made in (two made in the same millisecond can sort either way by id).
  const q = JSON.parse(readFileSync(join(settingsDir, 'jobs.json'), 'utf8'));
  const run = Object.values(q.units ?? {});
  assert.equal(run.length, 1);
  const ids = run[0].jobs;
  assert.equal(ids.length, expected);
  assert.deepEqual([...ids].sort(), (await fs.readdir(outbox)).filter((n) => /^[0-9A-Z]{26}$/.test(n)).sort());
  const tickets = ids.map((id) => JSON.parse(readFileSync(join(outbox, id, 'job.json'), 'utf8')));
  const types = tickets.map((t) => t.type);
  const first = (x) => types.indexOf(x), last = (x) => types.lastIndexOf(x);
  assert.ok(['Slides', 'Guided_Notes', 'Practice_Set', 'Study_Guide'].every((x) => first(x) >= 0), types.join(', '));
  assert.ok(last('Slides') < first('Guided_Notes') && last('Guided_Notes') < first('Practice_Set') && last('Practice_Set') < first('Study_Guide'), `in build order: ${types.join(', ')}`);
  assert.equal(types.filter((x) => x === 'Practice_Set').length, sections, 'a practice set per section');
  assert.ok(tickets.every((t) => t.course === 'physics' && t.unit === 1));
  const prompt2 = readFileSync(join(outbox, ids[1], 'prompt.md'), 'utf8');
  assert.match(prompt2, new RegExp(`This is job 2 of ${expected} for Unit 1`));
  assert.ok(prompt2.includes(ids[0]), 'it names the job folder of the document made before it');
  assert.match(prompt2, /Use the cart track lab\./);
  // One checkpoint is on the study guide, and the queue holds as many as the plan showed.
  assert.ok(q.holds[ids[first('Study_Guide')]]);
  assert.equal(Object.keys(q.holds).length, pauses);
  await page.locator('#qruns .wurun').waitFor();
  assert.match(await page.locator('#qruns .wurun').textContent(), /Physics Unit 1 · whole unit/);
  await shot(page, 'cf-whole-unit-queue');
  await page.locator('[data-act=pause]').click();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Review: pages side by side, the checks, your decision, then File asks File Butler and the receipt drives the badge', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const { page, errors } = await open({ home, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.cchip').first().waitFor();
  await page.locator('.cchip', { hasText: 'Physics' }).click();
  await page.locator('.ucard', { hasText: 'U1' }).first().click();
  await page.locator('.sec', { has: page.locator('.code:text-is("1.2")') }).click();
  await page.locator('.tcard', { hasText: 'Worksheet / practice set' }).getByRole('button', { name: 'Choose' }).click();
  await page.locator('[data-form=key]').check();
  await page.locator('[data-act=generate]').click();
  await watchNow(page, 'Saved 4 files');
  await page.getByRole('button', { name: /Finished – hand to Nest/ }).click();
  await page.locator('.qdetail .st.big', { hasText: 'waiting for Nest' }).waitFor();
  const [jobId] = (await fs.readdir(outbox)).filter((n) => /^[0-9A-Z]{26}$/.test(n));
  const dir = join(outbox, jobId);
  const ticket = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
  const sha = (await import('node:crypto')).createHash('sha256').update(readFileSync(join(dir, 'job.json'))).digest('hex');
  let seq = 0;
  const receipt = async (state, over = {}, version = '0.7.1') => {
    const outputs = ticket.resources.flatMap((r) => r.outputs.map((o) => ({ line: o.line, status: state === 'filed' ? 'filed' : 'matched', file: o.expectedName, sha256: 'a'.repeat(64), ...(state === 'filed' ? { filed: { at: '2026-12-04T12:10:00Z', resourceId: jobId, revisionId: jobId, pc: { path: `C:/Library/${o.expectedName}`, verified: true }, shullScience: { path: `G:/SHULL Science/${o.expectedName}`, verified: true, upload: 'in-drive-folder' } } } : {}) })));
    await fs.writeFile(join(dir, 'receipt.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'receipt', jobId, ticketSha256: sha, writtenAt: new Date(Date.now() + 2000 + seq * 1000).toISOString(), sequence: ++seq, fileButler: { version, rules: 'b'.repeat(40) }, state, problems: [], outputs, unexpected: [], ...over }));
  };
  // File Butler 0.7.0 has marked it ready, but it can't be asked to file from here.
  await receipt('ready', {}, '0.7.0');
  await page.locator(`${menu('review')} .tabcount`).waitFor({ timeout: 10000 });
  assert.equal(await page.locator(`${menu('review')} .tabcount`).textContent(), '1');
  await go(page, 'review');
  if (process.env.DEBUG_CF) { await page.waitForTimeout(6000); console.log('[rv]', (await page.locator('.pcol').allInnerTexts()).join(' // ').slice(0, 900), JSON.stringify(errors).slice(0, 300)); }
  await page.waitForFunction(() => document.querySelectorAll('.pcol img').length === 4, null, { timeout: 25000 });
  // Student and key pages sit side by side: two columns, two pages each (a practice set is two pages).
  assert.deepEqual(await page.locator('.pcol h4').evaluateAll((h) => h.map((x) => x.firstChild.textContent)), ['Student', 'Key']);
  assert.equal(await page.locator('.pcol').first().locator('img').count(), 2);
  assert.equal(await page.locator('.pcol').nth(1).locator('img').count(), 2);
  const checks = await page.locator('.autochecks .ac').evaluateAll((l) => l.map((x) => [x.className.replace('ac ', ''), x.querySelector('.acl').textContent]));
  assert.deepEqual(checks.filter(([c]) => c === 'fail'), []);
  assert.deepEqual(checks.map(([, l]) => l), ['The expected files exist', 'The formats are right', "The names follow Ember's naming rules", 'The key is there', 'The receipt is for this ticket', 'The fonts and text inside the files', 'The documents open', 'The page count is within budget']);
  await page.waitForFunction(() => [...document.querySelectorAll('.autochecks .ac')].every((x) => !x.classList.contains('wait')));
  assert.match(await page.locator('.autochecks').textContent(), /2 pages each/);
  assert.match(await page.locator('.filecard .fwhy').textContent(), /0\.7\.0.*0\.7\.1/);
  assert.equal(await page.locator('[data-act=file]').isDisabled(), true);
  // Decisions: Ready for class waits for Approve; Approve is saved on this computer.
  assert.equal(await page.getByRole('button', { name: 'Ready for class' }).isDisabled(), true);
  // A page opens large; it zooms, turns, flips to the key, and Esc closes it.
  await page.locator('.pcol .pgbtn').first().click();
  await page.locator('#pzoom .zsheet').waitFor();
  assert.match(await page.locator('#pzoom .zpage').textContent(), /Student · page 1 of/);
  await page.keyboard.press('+');
  assert.equal((await page.locator('#pzoom .zpct').textContent()).trim(), '150%');
  // Zoomed past the window, the page's left edge can still be scrolled to.
  const edge = await page.locator('#pzoom .zstage').evaluate((s) => { s.scrollLeft = 0; return s.querySelector('img').getBoundingClientRect().left - s.getBoundingClientRect().left; });
  assert.ok(edge >= 0, `the zoomed page starts ${edge}px left of the viewer`);
  await shot(page, 'cf-review-zoom');
  if (await page.locator('#pzoom [data-act=zoom-flip]').count()) {
    const bg = await page.locator('#pzoom [data-act=zoom-flip][aria-pressed=true]').evaluate((b) => getComputedStyle(b).backgroundColor);
    assert.notEqual(bg, 'rgba(0, 0, 0, 0)', 'the pressed Student/Key button has a course colour');
    await page.keyboard.press('k');
    assert.match(await page.locator('#pzoom .zpage').textContent(), /Key · page 1/);
  }
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#pzoom').count(), 0);
  await page.locator('[data-act=pages-size][data-v=large]').click();
  await page.locator('.docs.large').waitFor();
  await page.locator('[data-act=pages-size][data-v=side]').click();
  await page.locator('[data-review-note]').fill('Question 2 is a little long.');
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.locator('.decrow .muted', { hasText: 'Approved' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Ready for class' }).isDisabled(), false);
  const saved = JSON.parse(readFileSync(join(settingsDir, 'reviews.json'), 'utf8'));
  assert.deepEqual([saved[jobId].state, saved[jobId].note], ['approved', 'Question 2 is a little long.']);
  assert.equal(await page.locator(`${menu('review')} .tabcount`).count(), 0, 'reviewed jobs leave the count');
  await page.locator('#main').evaluate((m) => { m.scrollTop = 0; });
  await page.waitForTimeout(300);
  await shot(page, 'cf-review-top');
  await page.locator('.filecard').scrollIntoViewIfNeeded();
  await shot(page, 'cf-review');
  // File Butler 0.7.1: Approve & Save writes a request and says it's waiting; nothing else is touched.
  await receipt('ready', {}, '0.7.1');
  await page.waitForFunction(() => !document.querySelector('[data-act=file]').disabled, null, { timeout: 10000 });
  const before = (await fs.readdir(dir)).sort();
  await page.getByRole('button', {name:'Needs revision',exact:true}).click();
  // One press reviews and saves: no second Approve, and no Save button beside it.
  await page.locator('[data-act=approve-save]').waitFor();
  assert.equal(await page.locator('[data-act=file], [data-act=decide][data-d=approved]').count(), 0);
  await shot(page, 'cf-review-ready');
  await page.locator('[data-act=approve-save]').click();
  await page.locator('.filecard.requested').waitFor();
  assert.equal(JSON.parse(readFileSync(join(settingsDir, 'reviews.json'), 'utf8'))[jobId].state, 'approved');
  assert.match(await page.locator('.filecard .fwhy').textContent(), /Nest needs to be open/);
  const request = JSON.parse(readFileSync(join(dir, 'file-request.json'), 'utf8'));
  assert.deepEqual([request.kind, request.jobId, request.ticketSha256, request.requestedBy.app], ['file-request', jobId, sha, 'content-factory']);
  assert.deepEqual((await fs.readdir(dir)).sort(), [...before, 'file-request.json'].sort());
  await shot(page, 'cf-review-filing');
  // File Butler answers: filing, then filed.
  await receipt('filing', { fileRequestId: request.requestId });
  await page.locator('.filecard.filing').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.filecard.filing .copy-stop[data-step=active]').count(), 1);
  await receipt('filed', { fileRequestId: request.requestId });
  await page.locator('.filecard.filed .fbadges').waitFor({ timeout: 10000 });
  const badge = await page.locator('.fbadges').textContent();
  assert.match(badge, /Saved in SHULL Science/);
  assert.doesNotMatch(badge, /[Uu]pload/);
  assert.equal(await page.locator('.filecard .copy-stop, [data-act=file]').count(), 0, 'saved is said once');
  await page.waitForTimeout(1600);
  await shot(page, 'cf-review-filed');
  // Needs revision, then "Revise this document": the library index (written by File Butler) has the filed document.
  const filedFiles = ticket.resources.flatMap((r) => r.outputs).map((o) => ({ role: o.role, version: '', topic: 'acceleration', format: o.format, path: `Physics\\Unit 01\\${o.expectedName}`, revisionId: jobId, sha256: null }));
  await fs.writeFile(join(outbox, 'library-index.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'library-index', writtenAt: '2026-12-04T12:11:00Z', resources: [{ resourceId: jobId, title: 'P1.2 Practice Set - Acceleration', course: 'physics', scope: 'section', unit: 1, sections: ['1.2'], type: 'Practice_Set', files: filedFiles }] }));
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.waitForTimeout(300);
  await page.locator('[data-act=revise-from-job]').click();
  await page.locator('h1', { hasText: 'Revise: P1.2 Practice Set - Acceleration' }).waitFor();
  assert.equal(await page.locator('[data-revnote]').inputValue(), 'Question 2 is a little long.');
  assert.match(await page.locator('.okline').first().textContent(), /Started from the review of job/);
  await go(page, 'queue');
  await rowOf(page, jobId).waitFor();
  assert.equal(await rowOf(page, jobId).getAttribute('data-status'), 'filed');
  assert.equal(await page.locator('#qsum b').textContent(), '1 of 1 saved');
  assert.equal(await page.locator('#qlist .qghead h2').textContent(), 'Saved 1');
  // Remove a filed job: it leaves Queue and Review, its folder is untouched, and it can be put back.
  const folder = (await fs.readdir(dir)).sort();
  await rowOf(page, jobId).getByRole('button', { name: 'Remove from list' }).click();
  await page.locator('#qlist .qempty', { hasText: 'Nothing here now' }).waitFor();
  assert.equal(await page.locator('#qlist .qitem').count(), 0);
  assert.deepEqual(JSON.parse(readFileSync(join(settingsDir, 'settings.json'), 'utf8')).hiddenJobs, [jobId]);
  assert.deepEqual((await fs.readdir(dir)).sort(), folder);
  await shot(page, 'cf-queue-removed');
  await go(page, 'review');
  await page.locator('#rv .placeholder', { hasText: 'Nothing left to review' }).waitFor();
  await page.locator('#rv [data-act=toggle-hidden]').click();
  await page.locator('#rv .qitem').waitFor();
  await page.locator('#rv [data-act=unhide-job]').click();
  await page.locator('#rv [data-act=hide-job]').waitFor();
  await shot(page, 'cf-review-remove');
  const hidden = () => JSON.parse(readFileSync(join(settingsDir, 'settings.json'), 'utf8')).hiddenJobs;
  assert.deepEqual(hidden(), []);
  await go(page, 'queue');
  await page.locator('[data-act=hide-filed]', { hasText: 'Remove all saved (1)' }).click();
  await page.locator('#qlist .qempty').waitFor();
  // The Queue itself can show what was removed, and put it back; then every job shows again.
  assert.equal(await page.locator('#qsum b').count(), 0, 'no count of a list that has nothing in it');
  await page.locator('#qsum [data-v=removed]', { hasText: 'Removed 1' }).click();
  assert.equal(await rowOf(page, jobId).getByRole('button', { name: 'Remove from list' }).count(), 0);
  await rowOf(page, jobId).getByRole('button', { name: 'Put back' }).click();
  await page.locator('#qsum [data-v=all][aria-pressed=true]').waitFor();
  assert.equal(await rowOf(page, jobId).count(), 1);
  assert.deepEqual(hidden(), []);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Send back for revision: from Review, with notes, a new attempt starts from the last files and the old one is left alone', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const { page, errors } = await open({ home, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.cchip').first().waitFor();
  await page.locator('.cchip', { hasText: 'Physics' }).click();
  await page.locator('.ucard', { hasText: 'U1' }).first().click();
  await page.locator('.sec', { has: page.locator('.code:text-is("1.2")') }).click();
  await page.locator('.tcard', { hasText: 'Worksheet / practice set' }).getByRole('button', { name: 'Choose' }).click();
  await page.locator('[data-form=key]').check();
  await page.locator('[data-act=generate]').click();
  await watchNow(page, 'Saved 4 files');
  await page.getByRole('button', { name: /Finished – hand to Nest/ }).click();
  await page.locator('.qdetail .st.big', { hasText: 'waiting for Nest' }).waitFor();
  const [jobId] = (await fs.readdir(outbox)).filter((n) => /^[0-9A-Z]{26}$/.test(n));
  const dir = join(outbox, jobId);
  const ticket = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
  const sha = (await import('node:crypto')).createHash('sha256').update(readFileSync(join(dir, 'job.json'))).digest('hex');
  const outputs = ticket.resources.flatMap((r) => r.outputs.map((o) => ({ line: o.line, status: 'matched', file: o.expectedName, sha256: 'a'.repeat(64) })));
  await fs.writeFile(join(dir, 'receipt.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'receipt', jobId, ticketSha256: sha, writtenAt: new Date(Date.now() + 2000).toISOString(), sequence: 1, fileButler: { version: '0.8.4', rules: 'b'.repeat(40) }, state: 'ready', problems: [], outputs, unexpected: [] }));
  await page.locator(`${menu('review')} .tabcount`).waitFor({ timeout: 10000 });
  await go(page, 'review');
  const send = page.getByRole('button', { name: 'Send back for revision' });
  await send.waitFor();
  assert.match(await page.locator('.sendback .muted').first().textContent(), /new attempt/);
  const before = (await fs.readdir(dir)).sort();
  // With no notes it says what to do, and nothing is made.
  await send.click();
  await page.locator('.toast', { hasText: 'notes box' }).waitFor();
  assert.equal((await fs.readdir(outbox)).filter((n) => /^[0-9A-Z]{26}$/.test(n)).length, 1);
  await page.locator('[data-review-note]').fill('Question 2 is too long. Split it in two.');
  await page.locator('.sendback').first().scrollIntoViewIfNeeded();
  await shot(page, 'cf-review-send-back');
  await send.click();
  // It goes in the Queue as a new job, which runs from the last attempt's files.
  await at(page, 'queue', { timeout: 15000 });
  let ids = [];
  for (let i = 0; i < 50 && ids.length < 2; i++) { ids = (await fs.readdir(outbox)).filter((n) => /^[0-9A-Z]{26}$/.test(n)).sort(); if (ids.length < 2) await page.waitForTimeout(200); }
  assert.equal(ids.length, 2);
  const newId = ids.find((n) => n !== jobId);
  const newDir = join(outbox, newId);
  const t2 = JSON.parse(readFileSync(join(newDir, 'job.json'), 'utf8'));
  assert.deepEqual(t2.resources, ticket.resources);
  assert.equal(t2.jobId, newId);
  assert.deepEqual((await fs.readdir(join(newDir, 'previous'))).sort(), outputs.map((o) => o.file).sort());
  const prompt = readFileSync(join(newDir, 'prompt.md'), 'utf8');
  assert.match(prompt, /## Sent back for revision/);
  assert.match(prompt, /> Question 2 is too long\. Split it in two\./);
  assert.ok(prompt.includes(newDir), 'the prompt points at the new job folder');
  assert.deepEqual((await fs.readdir(dir)).sort(), before, 'the last attempt is left exactly as it was');
  // The review record is saved after the new job folder appears, so wait for it as for the folder.
  let saved = {};
  for (let i = 0; i < 50 && saved[jobId]?.sentBackAs !== newId; i++) {
    try { saved = JSON.parse(readFileSync(join(settingsDir, 'reviews.json'), 'utf8')); } catch { saved = {}; }
    if (saved[jobId]?.sentBackAs !== newId) await page.waitForTimeout(200);
  }
  assert.deepEqual([saved[jobId].state, saved[jobId].sentBackAs, saved[jobId].note], ['needs-revision', newId, 'Question 2 is too long. Split it in two.']);
  // Back in Review, the old one says where it went, and can't be sent twice.
  await go(page, 'review');
  await page.locator(`.qitem[data-id="${jobId}"]`).click();
  await page.locator('.sendback.sent', { hasText: newId.slice(-6) }).waitFor();
  assert.match(await page.locator(`.qitem[data-id="${jobId}"] .st`).textContent(), /Sent back/);
  await page.locator('[data-act=open-queue-job]').click();
  await at(page, 'queue');
  await page.locator(`#qnow .qjtop[data-job="${newId}"], .qrow.open[data-id="${newId}"]`).waitFor();
  // The old one waits on nobody any more: it stands at the bottom, says where it went, and can be taken off the list.
  assert.equal(await page.locator('.qgroup', { has: page.locator(`[data-id="${jobId}"]`) }).getAttribute('data-group'), 'aside');
  assert.equal(await page.locator('.qgroup[data-group=aside] h2').textContent(), 'Sent back 1');
  assert.match(await rowOf(page, jobId).locator('.qs').textContent(), /Sent back/);
  await rowOf(page, jobId).locator('.qitem').click();
  assert.match(await rowOf(page, jobId).locator('.qdetail .st.big').textContent(), /Sent back/);
  assert.equal(await rowOf(page, jobId).locator('.qdetail [data-act=open-queue-job]').getAttribute('data-id'), newId);
  await rowOf(page, jobId).getByRole('button', { name: 'Remove from list' }).click();
  await rowOf(page, jobId).waitFor({ state: 'detached' });
  assert.deepEqual(JSON.parse(readFileSync(join(settingsDir, 'settings.json'), 'utf8')).hiddenJobs, [jobId]);
  assert.deepEqual((await fs.readdir(dir)).sort(), before, 'and its folder is still as it was');
  assert.deepEqual(errors, []);
  await page.close();
});

/** The window with a Queue that has these jobs in it (fixtures/jobs.mjs). The queue is paused: nothing starts. */
async function openQueue(jobs, { settings = {}, viewport, ...more } = {}) {
  const home = freshHome(), settingsDir = join(home, '.config', 'shull-content-factory'), outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox'), library = join(home, 'Library');
  mkdirSync(library);
  const ids = seedJobs({ outbox, settingsDir, library, jobs, ...more });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs'), ...settings }));
  const { page, errors } = await open({ home, viewport, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' } } });
  await page.locator('.cchip').first().waitFor();
  await go(page, 'queue');
  await page.locator('#qlist .qrow').first().waitFor();
  return { page, errors, ids, outbox, library, saved: () => JSON.parse(readFileSync(join(settingsDir, 'settings.json'), 'utf8')) };
}
const DAY = 24 * 60;
const headings = (page) => page.locator('#qlist .qghead h2').allTextContents();

test('The Queue shows every job, however many: under its heading, down the page, with nothing cut off', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const filed = Array.from({ length: 30 }, (_, i) => ({ state: 'filed', ago: 60 + i * 700, sec: `1.${1 + (i % 4)}`, topic: `Topic ${i + 1}` }));
  const { page, errors, ids, outbox, saved } = await openQueue([...filed, { state: 'ready', ago: 30 }, { state: 'mismatch', ago: 31 }, { state: 'failed', ago: 32 }, { state: 'interrupted', ago: 33 }, { state: 'generated', ago: 34 },
    { state: 'queued', ago: 6 }, { state: 'queued', ago: 5 }, { state: 'cancelled', ago: 35 }]);
  assert.deepEqual(await headings(page), ['Waiting on you 4', 'Checking and saving 1', 'Up next 2', 'Saved 30', 'Cancelled 1']);
  assert.equal(await page.locator('#qlist .qrow').count(), 38);
  assert.equal(await page.locator('#qsum b').textContent(), '30 of 37 saved', 'a cancelled job never will be');
  assert.deepEqual(await page.locator('#qsum [data-act=queue-filter]').allTextContents(), ['All', 'Waiting on you 4', 'Checking and saving 1', 'Up next 2', 'Saved 30', 'Cancelled 1']);
  // The page itself is as long as the list: no box inside it scrolls or cuts anything off, and the last job can be reached.
  const boxes = await page.locator('#qlist').evaluate((list) => [...list.querySelectorAll('*'), list, list.parentElement].filter((x) => x.scrollHeight > x.clientHeight + 2 && getComputedStyle(x).overflowY !== 'visible').map((x) => x.className || x.id));
  assert.deepEqual(boxes, []);
  await page.locator('#main').evaluate((m) => { m.scrollTop = m.scrollHeight; });
  const last = page.locator('#qlist .qrow').last();
  assert.ok(await last.evaluate((r) => { const a = r.getBoundingClientRect(), b = document.querySelector('#main').getBoundingClientRect(); return a.bottom <= b.bottom && a.top >= b.top; }), 'the last job is on the screen');
  // Saved jobs read by the day they were saved, newest first.
  assert.deepEqual(await page.locator('.qgroup[data-group=saved] .qrow').evaluateAll((l) => l.map((r) => r.dataset.id)), ids.slice(0, 30));
  assert.ok(await page.locator('.qgroup[data-group=saved] .qday').count() >= 5);
  await shot(page, 'queue-long');
  // A heading alone, and all of them again. One that empties shows everything again.
  const only = async (key) => { await page.locator(`#qsum [data-v=${key}]`).click(); return headings(page); };
  assert.deepEqual(await only('needs'), ['Waiting on you 4']);
  assert.equal(await page.locator('#qsum [data-v=needs]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await only('aside'), ['Cancelled 1']);
  await page.locator('#qlist').getByRole('button', { name: 'Remove from list' }).click();
  await page.locator('#qsum [data-v=all][aria-pressed=true]').waitFor();
  assert.deepEqual(await headings(page), ['Waiting on you 4', 'Checking and saving 1', 'Up next 2', 'Saved 30']);
  // Clear the saved ones: the rest stays, and no folder is touched.
  const before = (await fs.readdir(outbox)).sort();
  await page.getByRole('button', { name: 'Remove all saved (30)' }).click();
  await page.locator('.qgroup[data-group=saved]').waitFor({ state: 'detached' });
  assert.match(await page.locator('.toast').last().textContent(), /30 jobs removed from the list\. Your saved documents are safe in Files\./);
  assert.equal(await page.locator('#qlist .qrow').count(), 7);
  assert.equal(await page.locator('#qsum b').textContent(), '7 jobs', 'never "0 of 7 saved": his saved work is only off the list');
  assert.equal(saved().hiddenJobs.length, 31);
  assert.deepEqual((await fs.readdir(outbox)).sort(), before);
  await page.locator('#qsum [data-v=removed]', { hasText: 'Removed 31' }).click();
  assert.equal(await page.locator('#qlist .qrow').count(), 31);
  assert.deepEqual(errors, []);
  await page.close();
});

test('A job on the Queue opens where it stands, says what is wrong, and keeps its place while the page follows the jobs', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const filed = Array.from({ length: 24 }, (_, i) => ({ state: 'filed', ago: 60 + i * DAY, topic: `Topic ${i + 1}` }));
  const { page, errors, ids, library, outbox } = await openQueue([{ state: 'mismatch', ago: 30 }, { state: 'interrupted', ago: 40 }, { state: 'queued', ago: 5 }, { state: 'queued', ago: 4 }, ...filed]);
  const [wrong, stopped, next, later, first] = ids, row = (id) => rowOf(page, id), press = (id) => row(id).locator('.qitem').click();
  assert.equal(await page.locator('.qrow.open').count(), 0, 'nothing opens by itself');
  // What a row offers without opening it.
  for (const [id, does] of [[wrong, 'See why'], [stopped, 'Resume'], [next, 'Cancel'], [first, 'Open']]) assert.equal((await row(id).locator('.qquick .btn').first().textContent()).trim(), does);
  await press(wrong);
  assert.equal(await row(wrong).locator('.qitem').getAttribute('aria-expanded'), 'true');
  assert.match(await row(wrong).locator('.qsay .notice').textContent(), /P1\.2 Practice Set - Acceleration\.pdf is missing\./);
  // One is open at a time.
  await press(stopped);
  assert.deepEqual(await page.locator('.qrow.open').evaluateAll((l) => l.map((r) => r.dataset.id)), [stopped]);
  assert.match(await row(stopped).locator('.qsay').textContent(), /This run stopped when the window closed\..*Resume.*Start again.*Stop/s);
  await press(stopped);
  assert.equal(await page.locator('.qrow.open').count(), 0, 'pressed again, it closes');
  // The row that is pressed stays under the mouse, though the open one above it closes.
  const [above, below] = [ids[8], ids[10]], top = (id) => row(id).locator('.qitem').evaluate((x) => Math.round(x.getBoundingClientRect().top));
  await press(above);
  await page.locator('#main').evaluate((m, y) => { m.scrollTop += y - 330; }, await top(below));
  const at = await top(below);
  assert.ok(at > 300 && at < 360, `there is room to scroll: ${at}`);
  await press(below);
  assert.deepEqual(await page.locator('.qrow.open').evaluateAll((l) => l.map((r) => r.dataset.id)), [below]);
  assert.ok(Math.abs(await top(below) - at) <= 1, `it moved from ${at} to ${await top(below)}`);
  await press(below);
  // The page follows the jobs every few seconds. The rows stay the same ones, so the keyboard keeps its place.
  await row(later).getByRole('button', { name: 'Cancel' }).focus();
  await page.evaluate(() => { window.__rows = [...document.querySelectorAll('.qrow')]; window.__on = document.activeElement; });
  const dir = join(outbox, wrong), receipt = JSON.parse(readFileSync(join(dir, 'receipt.json'), 'utf8')), scroll = (y) => page.locator('#main').evaluate((m, to) => { m.scrollTop = to; }, y);
  const butlerSays = async (sequence, state, key) => {
    await fs.writeFile(join(dir, 'receipt.json'), JSON.stringify({ ...receipt, sequence, state, problems: [] }));
    await page.locator(`.qrow[data-id="${wrong}"][data-status=${key}]`).waitFor({ timeout: 10000 });
  };
  await scroll(0);
  await butlerSays(2, 'ready', 'needs-review');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.qrow')].every((r) => window.__rows.includes(r)) && document.activeElement === window.__on && window.__on.isConnected), true);
  // He sees it happen at the top of the page. Further down the list, a message says it, with its sign (animations are off here).
  assert.equal(await page.locator('.toast').isVisible(), false);
  await butlerSays(3, 'mismatch', 'mismatch');
  await scroll(900);
  await butlerSays(4, 'ready', 'needs-review');
  await page.locator('.toast', { hasText: /Practice Set.*is ready to review\./ }).waitFor();
  assert.equal(await page.locator('.toast .t-ico path').evaluate((x) => parseFloat(getComputedStyle(x).strokeDashoffset)), 0);
  // Cancel the last one in line: it goes to the bottom, and the one before it is next.
  await row(later).getByRole('button', { name: 'Cancel' }).click();
  await page.locator('.qgroup[data-group=aside]').waitFor();
  assert.equal((await row(next).locator('.qs').textContent()).trim(), 'Next');
  // Open on a saved job opens what the class gets, from where it was saved.
  const pdf = 'P1.2 Practice Set - Topic 1.pdf';
  await row(first).getByRole('button', { name: 'Open' }).click();
  await page.locator('.toast', { hasText: `${pdf} isn't where it was saved. Look for it under Files.` }).waitFor();
  assert.equal(await page.evaluate(() => window.__opened), undefined);
  await fs.writeFile(join(library, pdf), 'x');
  await row(first).getByRole('button', { name: 'Open' }).click();
  await page.waitForFunction((p) => window.__opened === p, join(library, pdf));
  // It was moved in Files since: File Butler's index says where to.
  const moved = `Physics\\Unit 01\\${pdf}`, now = join(library, 'Physics', 'Unit 01', pdf);
  mkdirSync(dirname(now), { recursive: true });
  await fs.rename(join(library, pdf), now);
  await fs.writeFile(join(outbox, 'library-index.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'library-index', writtenAt: '2026-12-04T12:11:00Z', libraryRoot: library, resources: [
    { resourceId: first, title: 'x', course: 'physics', scope: 'section', unit: 1, sections: ['1.2'], type: 'Practice_Set', files: [{ role: 'student', version: '', topic: 'topic 1', format: 'pdf', path: moved, revisionId: first, sha256: null }] }] }));
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await press(first);
  assert.deepEqual(await row(first).locator('.qoutputs .qfile').allTextContents(), ['DOCXP1.2 Practice Set - Topic 1.docx', `PDF${pdf}`]);
  await row(first).locator('.qfile', { hasText: pdf }).click();
  await page.waitForFunction((p) => window.__opened === p, now);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Review: the list keeps its place when another job is picked, and the job shows from its top', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const { page, errors, ids } = await openQueue(Array.from({ length: 24 }, (_, i) => ({ state: i < 6 ? 'ready' : 'filed', ago: 30 + i * 300, topic: `Topic ${i + 1}` })));
  await go(page, 'review');
  const list = page.locator('#rv .qlist'), item = (id) => list.locator(`.qitem[data-id="${id}"]`);
  assert.deepEqual((await list.locator('.qday').allTextContents()), ['Waiting on you 6', 'Saved 18']);
  // Looked at in one go: the page draws itself again while the pages' pictures load.
  const see = () => page.evaluate(() => ({ list: document.querySelector('#rv .qlist').scrollTop, on: document.activeElement.dataset.id, top: document.querySelector('.rvdetail').getBoundingClientRect().top - document.querySelector('#main').getBoundingClientRect().top }));
  await item(ids[20]).scrollIntoViewIfNeeded();
  await page.locator('#main').evaluate((m) => { m.scrollTop = 300; });
  const was = (await see()).list;
  assert.ok(was > 100, `a list longer than the window: ${was}`);
  await item(ids[20]).click();
  await list.locator(`.qitem[data-id="${ids[20]}"][aria-current=true]`).waitFor();
  const now = await see();
  assert.equal(now.list, was);
  assert.ok(now.top >= -1, `from its top: ${now.top}`);
  // The pages load meanwhile, and the page draws itself again: the list and the keyboard stay put.
  await page.locator('.docs .pages, .docs .notice, .rvdetail .doc').first().waitFor();
  await page.waitForTimeout(1500);
  assert.deepEqual([(await see()).list, (await see()).on], [was, ids[20]]);
  // Come back to Review later: the chosen job is in sight in the list.
  await go(page, 'queue');
  await go(page, 'review');
  await item(ids[20]).waitFor();
  assert.ok(await page.evaluate(() => { const l = document.querySelector('#rv .qlist'), a = l.querySelector('[aria-current=true]').getBoundingClientRect(), b = l.getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1; }));
  assert.deepEqual(errors, []);
  await page.close();
});

test('Review shows a job\'s pages by itself: when File Butler answers, when the job was made again, and after one is removed', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const { page, errors, ids: [made, wrong, old, older], outbox } = await openQueue([{ state: 'generated', ago: 5, topic: 'Newest', pages: 2 }, { state: 'mismatch', ago: 60, topic: 'Wrong', pages: 1 }, { state: 'filed', ago: DAY, topic: 'Old', pages: 3 }, { state: 'filed', ago: 2 * DAY, topic: 'Older', pages: 4 }]);
  await go(page, 'review');
  const item = (id) => page.locator(`#rv .qlist .qitem[data-id="${id}"]`), pages = (n) => page.waitForFunction((k) => document.querySelectorAll('.rvdetail .pgbtn').length === k, n, { timeout: 12000 });
  // It ended, and File Butler hasn't looked yet: that is what the page says, and the pages come in once it has.
  await item(made).click();
  await page.locator('.rvdetail .pcol', { hasText: 'Waiting for Nest to check it.' }).first().waitFor();
  answer(join(outbox, made), 'ready');
  await pages(2);
  // Made again in the same folder: these are the new pages, never the ones looked at before.
  await item(wrong).click();
  await pages(1);
  leave(join(outbox, wrong), { pages: 5, attempt: 2 });
  answer(join(outbox, wrong), 'ready', { sequence: 2, at: Date.now() + 1000 });
  await pages(5);
  // The job that takes the place of a removed one has its pages too, though nobody pressed it.
  await item(older).click();
  await pages(4);
  await page.locator('.rvdetail [data-act=hide-job]').click();
  await page.waitForFunction((id) => document.querySelector('#rv .qitem[aria-current=true]')?.dataset.id !== id, older);
  await page.locator('#rv [data-act=hide-filed]').click();
  await item(old).waitFor({ state: 'detached' });
  await pages(await item(made).getAttribute('aria-current') === 'true' ? 2 : 5);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Fenix opened again on the Queue, or on Review, shows the jobs by itself', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const { page, errors } = await openQueue([{ state: 'ready', ago: 30, pages: 2 }, { state: 'filed', ago: DAY }]);
  await page.reload();
  await page.locator('#qlist .qrow').nth(1).waitFor();
  assert.deepEqual(await headings(page), ['Waiting on you 1', 'Saved 1']);
  await go(page, 'review');
  await page.reload();
  await page.locator('#rv .qlist .qitem').nth(1).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.rvdetail .pgbtn').length === 2);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Library and Revision mode: pick a filed document, say what to change, and the ticket keeps its identity', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const RID = '01M8VMHBR0W5BJ7QTCDTF1WCM9', REV = '01M8VMPVH0WT67G4QRED9CZZGC';
  const file = (role, format, name) => ({ role, version: '', topic: 'acceleration', format, path: `Physics\\Unit 01 - 1D Motion\\Worksheets\\${name}`, revisionId: REV, sha256: null });
  // The index's paths are relative to the library folder, with File Butler's separators (C9).
  const libRoot = join(home, 'Library');
  const original = join(libRoot, 'Physics', 'Unit 01 - 1D Motion', 'Worksheets', 'P1.2 Practice Set - Acceleration.pdf');
  mkdirSync(dirname(original), { recursive: true });
  writeFileSync(original, '%PDF-1.4 the filed original');
  await fs.writeFile(join(outbox, 'library-index.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'library-index', writtenAt: '2026-12-04T12:11:00Z', libraryRoot: libRoot, resources: [
    { resourceId: RID, title: 'P1.2 Practice Set - Acceleration', course: 'physics', scope: 'section', unit: 1, sections: ['1.2'], type: 'Practice_Set', files: [file('student', 'pdf', 'P1.2 Practice Set - Acceleration.pdf')] },
    { resourceId: '01M8VMHBR0W5BJ7QTCDTF1WCMA', title: 'P1.3 Exit Ticket - Graphs', course: 'physics', scope: 'section', unit: 1, sections: ['1.3'], type: 'Exit_Ticket', files: [file('student', 'pdf', 'P1.3 Exit Ticket - Graphs.pdf')] },
  ] }));
  const { page, errors } = await open({ home, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.cchip').first().waitFor();
  await go(page, 'library');
  await page.locator('.libitem').first().waitFor();
  assert.equal(await page.locator('.libitem').count(), 2);
  // A type with no template can't be revised here, and says why. (Exit tickets have none in
  // WorkWork's templates/content-factory.json; quizzes do now.)
  assert.equal(await page.locator('.libitem', { hasText: 'Exit Ticket' }).getByRole('button', { name: 'Revise' }).isDisabled(), true);
  await page.locator('#libtext').fill('accel');
  assert.equal(await page.locator('.libitem').count(), 1);
  await shot(page, 'cf-library');
  await page.locator('#liblist').getByRole('button', { name: 'Revise' }).click();
  await page.locator('h1', { hasText: 'Revise: P1.2 Practice Set - Acceleration' }).waitFor();
  // Nothing chosen yet: it says so and offers no Generate.
  assert.match(await page.locator('#revpreview').textContent(), /Choose what to change/);
  assert.equal(await page.locator('[data-act=generate-revision]').count(), 0);
  // The companion objective is there but switched off.
  assert.equal(await page.locator('[data-obj=make-companion]').isDisabled(), true);
  await page.locator('[data-obj=correct-errors]').check();
  await page.locator('[data-obj=make-answer-key]').check();
  await page.locator('[data-revnote]').fill('Question 3 has the wrong unit.');
  await page.locator('[data-act=generate-revision]').waitFor();
  const names = await page.locator('#revpreview .files code').allInnerTexts();
  assert.equal(names[0], 'P1.2 Practice Set - Acceleration.pdf');
  assert.match(names[1], /Practice Set Key - Acceleration\.pdf/);
  assert.equal(await page.locator('#revpreview .opt-tag', { hasText: 'new' }).count(), 1);
  await shot(page, 'cf-revise');
  await page.locator('[data-act=generate-revision]').click();
  await watchNow(page, 'Saved 2 files');
  const [jobId] = (await fs.readdir(outbox)).filter((n) => /^[0-9A-Z]{26}$/.test(n));
  const dir = join(outbox, jobId);
  const t = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
  const r = t.resources[0];
  assert.deepEqual([r.intent, r.existing.resourceId, r.existing.revisionId], ['revision', RID, REV]);
  assert.deepEqual(r.objectives, ['correct-errors', 'make-answer-key']);
  assert.deepEqual(r.outputs.map((o) => o.role), ['student', 'key']);
  assert.doesNotMatch(JSON.stringify(t), /wrong unit/, 'notes stay in the prompt');
  const prompt = readFileSync(join(dir, 'prompt.md'), 'utf8');
  assert.match(prompt, /Question 3 has the wrong unit\./);
  // Claude Code gets a copy in the job folder, never the filed original's path; the original is untouched.
  const copy = join(dir, 'current', 'P1.2 Practice Set - Acceleration.pdf');
  assert.ok(prompt.includes(copy));
  assert.ok(!prompt.includes(original) && !prompt.includes(libRoot));
  assert.equal(readFileSync(copy, 'utf8'), '%PDF-1.4 the filed original');
  assert.equal(readFileSync(original, 'utf8'), '%PDF-1.4 the filed original');
  // End the run, so the stand-in Claude Code doesn't wait for /exit after the test.
  await page.getByRole('button', { name: /Finished – hand to Nest/ }).click();
  await page.locator('.qdetail .st.big', { hasText: 'waiting for Nest' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Unit map: squares show real statuses, courses show progress, a click goes where the document is', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  // A finished, filed job for 1.2 and 1.3 practice sets, which Matt has approved; and a library with 1.2 guided notes.
  const crypto = await import('node:crypto');
  const ticket = JSON.parse(readFileSync(join(here, '../../../packages/generation-schema/examples/ticket-new.json'), 'utf8'));
  const dir = join(outbox, ticket.jobId);
  mkdirSync(dir);
  const text = `${JSON.stringify(ticket, null, 2)}\n`;
  await fs.writeFile(join(dir, 'job.json'), text);
  const sha = crypto.createHash('sha256').update(text).digest('hex');
  await fs.writeFile(join(dir, 'finished.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'finished', jobId: ticket.jobId, ticketSha256: sha, finishedAt: '2026-12-04T10:00:00Z', outcome: 'completed', claudeExitCode: 0, attempt: 1 }));
  await fs.writeFile(join(dir, 'receipt.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'receipt', jobId: ticket.jobId, ticketSha256: sha, writtenAt: '2026-12-04T10:05:00Z', sequence: 3, state: 'filed', problems: [], outputs: [], unexpected: [] }));
  await fs.writeFile(join(settingsDir, 'reviews.json'), JSON.stringify({ [ticket.jobId]: { state: 'approved', note: '', at: '2026-12-04T11:00:00Z' } }));
  await fs.writeFile(join(outbox, 'library-index.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'library-index', writtenAt: '2026-12-04T12:11:00Z', resources: [
    { resourceId: '01M8VMHBR0W5BJ7QTCDTF1WCM9', title: 'P1.2 Guided Notes - Acceleration', course: 'physics', scope: 'section', unit: 1, sections: ['1.2'], type: 'Guided_Notes', files: [{ role: 'student', version: '', topic: 'acceleration', format: 'pdf', path: 'Physics\\U1\\P1.2 Guided Notes - Acceleration.pdf', revisionId: '01M8VMPVH0WT67G4QRED9CZZGC', sha256: null }] },
  ] }));
  const { page, errors } = await open({ home, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.cchip').first().waitFor();
  await go(page, 'map');
  await page.locator('.dcard').first().waitFor();
  await page.locator('.dcard', { hasText: 'Physics' }).click();
  await page.locator('table.map').waitFor();
  const cell = (code, type) => page.locator(`.mcell[data-code="${code}"][data-type="${type}"]`);
  await cell('1.2', 'Practice_Set').waitFor();
  assert.equal(await cell('1.2', 'Practice_Set').getAttribute('data-key'), 'approved');
  assert.equal(await cell('1.3', 'Practice_Set').getAttribute('data-key'), 'approved');
  assert.equal(await cell('1.2', 'Guided_Notes').getAttribute('data-key'), 'filed');
  assert.equal(await cell('1.3', 'Guided_Notes').getAttribute('data-key'), 'not-started');
  assert.match(await page.locator('.dcard', { hasText: 'Physics' }).textContent(), /2 finished · 3 started/);
  assert.equal(await page.locator('.dcard', { hasText: 'Chemistry' }).locator('.seg:not(.rest)').count(), 0, 'a course with nothing made has an empty bar');
  assert.match(await page.locator('.gaps').textContent(), /1\.3.*no .*Guided Notes/);
  // The unit's own button shows the same work.
  await page.locator('.uchip[data-u="1"] .ring').waitFor();
  await page.waitForTimeout(300);
  await shot(page, 'cf-unit-map');
  // Hiding a column hides its squares and changes the counts.
  await page.locator('[data-maptype=Slides]').uncheck();
  assert.equal(await cell('1.2', 'Slides').count(), 0);
  // Not started: Create opens with that section and template chosen.
  await cell('1.3', 'Guided_Notes').click();
  await page.locator('.sec[aria-pressed=true]').waitFor();
  assert.equal(await page.locator('.sec[aria-pressed=true] .code').textContent(), '1.3');
  assert.match(await page.locator(".pickbar").textContent(), /Guided \/ Cornell notes · Physics Unit 1 · 1\.3/);
  // Filed with a library resource: Revise opens.
  await go(page, 'map');
  await cell('1.2', 'Guided_Notes').click();
  await page.locator('h1', { hasText: 'Revise: P1.2 Guided Notes - Acceleration' }).waitFor();
  // Approved: its review.
  await go(page, 'map');
  await cell('1.2', 'Practice_Set').click();
  await page.locator('.rvdetail, #rv').first().waitFor();
  assert.equal(await page.locator(menu('review')).getAttribute('aria-current'), 'page');
  assert.deepEqual(errors, []);
  await page.close();
});

/* ---------- Planner (playbook D2) ---------- */
const iso = (d) => d.toISOString().slice(0, 10);
function plannerDates() {
  const t = new Date(); t.setUTCHours(0, 0, 0, 0);
  const local = new Date(Date.UTC(t.getFullYear(), new Date().getMonth(), new Date().getDate()));
  const mon = new Date(local); mon.setUTCDate(local.getUTCDate() - ((local.getUTCDay() + 6) % 7) - 14);
  const end = new Date(mon); end.setUTCDate(mon.getUTCDate() + 280);
  return { start: iso(mon), end: iso(end) };
}

test('Planner in a plain browser: start a year, add a class, plan, bump, and a snow day moves the week', async () => {
  const { page, errors } = await open({ home: freshHome(), installed: false, planner: true });
  await go(page, 'planner');
  await page.getByRole('heading', { name: 'Start your school year' }).waitFor();
  const { start, end } = plannerDates();
  await page.getByLabel('First day').fill(start);
  await page.getByLabel('Last day').fill(end);
  await page.getByRole('button', { name: 'Create the year' }).click();
  await page.getByText(/Add a class for each course you teach/).waitFor();
  await page.locator('form[data-form="pl-class"]').getByLabel('Name').fill('Chemistry – Period 2');
  await page.locator('form[data-form="pl-class"] select[name="course"]').selectOption('chemistry');
  await page.getByRole('button', { name: 'Add class' }).click();
  await page.locator('table.week').waitFor();
  // Plan today (or the next teaching day) from the Today button, through the + in the grid.
  const adds = page.locator('.week .ladd');
  assert.equal(await adds.count(), 5, 'one + per teaching day');
  await adds.first().click({ force: true });
  await page.getByRole('dialog', { name: 'Lesson' }).waitFor();
  await page.getByLabel('Lesson topic').fill('Balance equations by inspection');
  await page.getByLabel('The lesson').fill('Notes: Balancing\nPractice: Worksheet');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.locator('.lcard', { hasText: 'Balance equations by inspection' }).waitFor();
  const firstDay = await page.locator('.week td.drop').first().getAttribute('data-date');
  // A second lesson the next day, then bump everything from the first one forward.
  await adds.nth(1).click({ force: true });
  await page.getByLabel('Lesson topic').fill('Limiting reagents');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.locator('.lcard', { hasText: 'Limiting reagents' }).waitFor();
  await shot(page, 'planner-week');
  await page.locator('.lcard', { hasText: 'Balance equations' }).click();
  // The lesson opens in a small window beside its card, with bump and pull back to hand.
  const pop = page.locator('.plpop');
  await pop.waitFor();
  const card = await page.locator('.lcard', { hasText: 'Balance equations' }).boundingBox(), win = await pop.boundingBox();
  assert.ok(win.x >= card.x + card.width - 1 || win.x + win.width <= card.x + 1, 'the window sits beside the card, not on it');
  await shot(page, 'planner-pop');
  await pop.locator('.pop-move.small').getByRole('button', { name: 'Bump →' }).click();
  await page.getByText('2 lessons moved forward 1 class day.').waitFor();
  const cellOf = async (t) => page.locator('.week td.drop', { has: page.locator('.lcard', { hasText: t }) }).getAttribute('data-date');
  const d1 = await cellOf('Balance equations');
  assert.ok(d1 > firstDay, 'moved off its first day');
  // A snow day on the lesson's day: it moves forward again, and the day shows as off.
  if (!(await page.locator('.plsettings').evaluate((e) => e.open))) await page.locator('.plsettings > summary').click();
  await page.getByLabel('From').fill(d1);
  await page.getByLabel('What').fill('Snow day');
  await page.getByLabel('Cancelled day (lessons move forward)').check();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByText(/2 lessons moved forward/).waitFor();
  assert.ok((await cellOf('Balance equations')) > d1);
  // The stored copy says the same (what the other computer would read).
  const stored = await page.evaluate(() => [...window.__db.docs.entries()].filter(([k]) => k.includes('/lessons/')).map(([, v]) => v.date).sort());
  assert.equal(stored.length, 2);
  assert.ok(stored[0] > d1);
  // Month and day views.
  await page.getByRole('button', { name: /^Monthly/ }).click();
  await page.locator('table.month').waitFor();
  await shot(page, 'planner-month');
  await page.getByRole('button', { name: /^Daily/ }).click();
  await page.locator('.dayview').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Scan a week: the scan is read, reviewed, and saved as that week\'s lessons with draft I can statements', async () => {
  const { page, errors } = await open({ home: freshHome(), installed: false, planner: true });
  await go(page, 'planner');
  await page.getByRole('heading', { name: 'Start your school year' }).waitFor();
  await page.getByLabel('First day').fill('2026-08-24');
  await page.getByLabel('Last day').fill('2027-06-03');
  await page.getByRole('button', { name: 'Create the year' }).click();
  for (const [name, course] of [['Chemistry', 'chemistry'], ['Physics', 'physics'], ['Geology', 'geology']]) {
    await page.evaluate(() => { document.querySelector('.plsettings').open = true; });
    await page.locator('form[data-form="pl-class"]').getByLabel('Name').fill(name);
    // Typing the course in the name picks that course, without touching the dropdown.
    assert.equal(await page.locator('form[data-form="pl-class"] select[name="course"]').inputValue(), course);
    await page.getByRole('button', { name: 'Add class' }).click();
    await page.locator('.plist li b', { hasText: name }).waitFor({ state: 'attached' });
  }
  // Edit a class: fix its name and the days it meets from the class list.
  await page.evaluate(() => { document.querySelector('.plsettings').open = true; });
  const phys = page.locator('.plist li', { has: page.locator('b', { hasText: 'Physics' }) });
  await phys.locator('summary').click();
  await phys.locator('input[name="name"]').fill('Physics – Period 4');
  await phys.locator('input[name="meets"][value="2"]').uncheck();
  await phys.getByRole('button', { name: 'Save class' }).click();
  await page.locator('.plist li b', { hasText: 'Physics – Period 4' }).waitFor({ state: 'attached' });
  assert.match(await page.locator('.plist li', { has: page.locator('b', { hasText: 'Physics – Period 4' }) }).locator('> span.muted').first().textContent(), /Mon Wed Thu Fri/);
  // Claude, faked: answers with the reading of Matt's real 12/7 week, and records what it was sent.
  const answer = readFileSync(join(here, 'fixtures', 'scan-week-2026-12-07.json'), 'utf8');
  await page.evaluate((text) => {
    const use = window.claude.use;
    const sample = async (input, opts) => { window.__sampled = { input, images: opts?.images?.length ?? 0, type: opts?.images?.[0]?.type }; return { text, truncated: false }; };
    sample.limits = async () => ({ images: true });
    window.claude = { use: async (n) => (n === 'sample' ? sample : use(n)) };
  }, answer);
  await page.locator('.pl-scanfile').first().setInputFiles({ name: 'week.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a', 'hex') });
  await page.getByRole('heading', { name: 'Your scanned week' }).waitFor();
  const sent = await page.evaluate(() => window.__sampled);
  assert.equal(sent.images, 1);
  assert.match(sent.input, /Weekly Class Planner/);
  assert.equal(await page.locator('.scell').count(), 15);
  assert.equal(await page.locator('.scell.unsure').count(), 1, 'the crossed-out heading is flagged');
  await shot(page, 'planner-scan-review');
  // Leave Geology Friday out, then add the rest.
  await page.locator('.scell[data-course="geology"]', { hasText: 'Friday' }).locator('input[name="keep"]').uncheck();
  await page.getByRole('button', { name: 'Add these lessons' }).click();
  await page.getByText(/13 lessons added/).waitFor(); // Physics no longer meets Tuesday, so that box is left out
  await page.locator('.lcard', { hasText: 'Naming test' }).waitFor();
  assert.equal(await page.locator('.week .lcard').count(), 13);
  assert.equal(await page.locator('.week .lcard .ldraft').count(), 13, 'every I can statement is a draft');
  await shot(page, 'planner-scan-week');
  // Open one: the I can statement is a draft until checked; ticking it and saving clears the mark.
  await page.locator('.lcard', { hasText: 'Friction lab: static' }).click();
  await page.locator('.plpop').getByRole('button', { name: 'Looks good' }).click();
  await page.getByText('1 lesson marked as checked.').waitFor();
  assert.equal(await page.locator('.week .lcard .ldraft').count(), 12);
  // The rest in one go.
  await page.getByRole('button', { name: 'Mark this week checked' }).click();
  await page.getByText('12 lessons marked as checked.').waitFor();
  assert.equal(await page.locator('.week .lcard .ldraft').count(), 0);
  // Remove one: it leaves the week, can be undone, and waits under "Removed lessons" otherwise.
  await page.locator('.lcard', { hasText: 'Naming test' }).first().click();
  await page.locator('.plpop').getByRole('button', { name: 'Remove' }).click();
  await page.getByText('1 lesson removed.').waitFor();
  assert.equal(await page.locator('.week .lcard').count(), 12);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByText('1 lesson restored.').waitFor();
  assert.equal(await page.locator('.week .lcard').count(), 13);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Talk to plan, Print or send, Google Calendar and the lesson template (playbook D3, D4)', async () => {
  const { page, errors } = await open({ home: freshHome(), installed: false, planner: true });
  await go(page, 'planner');
  await page.getByRole('heading', { name: 'Start your school year' }).waitFor();
  const { start, end } = plannerDates();
  await page.getByLabel('First day').fill(start);
  await page.getByLabel('Last day').fill(end);
  await page.getByRole('button', { name: 'Create the year' }).click();
  for (const name of ['Chemistry – Period 2', 'Chemistry – Period 6']) {
    await page.evaluate(() => { document.querySelector('.plsettings').open = true; });
    await page.locator('form[data-form="pl-class"]').getByLabel('Name').fill(name);
    await page.getByRole('button', { name: 'Add class' }).click();
    await page.locator('.plist li b', { hasText: name }).waitFor({ state: 'attached' });
  }
  await page.locator('table.week').waitFor();
  const day = await page.locator('.week td.drop').first().getAttribute('data-date');
  const p2 = await page.locator('.week tr', { hasText: 'Period 2' }).locator('td.drop').first().getAttribute('data-class');
  // Claude, the microphone, downloads and Google Calendar, faked. Dictation sends its words when started.
  await page.evaluate(({ day, p2 }) => {
    const use = window.claude.use;
    const answer = { lessons: [
      { class: p2, course: 'chemistry', date: day, said: 'chemistry period 2, balancing', topic: 'Balancing equations', ican: 'balance equations', parts: [{ kind: 'Notes', text: 'Balancing', minutes: 20 }], assessment: 'Exit ticket', materials: '', homework: '', prep: '', unit: null, section: null, unclear: [] },
      { class: null, course: 'chemistry', date: day, said: 'and the other chemistry, a lab', topic: 'Reaction lab', parts: [{ kind: 'Lab', text: 'Rates' }], unclear: [] },
    ] };
    const sample = async (input) => { window.__talked = input; return { text: JSON.stringify(answer), truncated: false }; };
    const handlers = {};
    const dictation = {
      onPartial: (f) => { handlers.partial = f; }, onFinal: (f) => { handlers.final = f; }, onState: (f) => { handlers.state = f; },
      start: async () => { handlers.state?.({ state: 'listening' }); handlers.partial?.({ text: 'chemistry per' }); handlers.final?.({ text: 'Chemistry period 2, balancing; and the other chemistry, a lab.' }); },
      stop: async () => { handlers.state?.({ state: 'idle', reason: 'stopped' }); },
    };
    const saves = window.__saves = [];
    const downloads = { save: async ({ filename, data }) => { const bytes = typeof data === 'string' ? data : new TextDecoder('latin1').decode(data); saves.push({ filename, head: bytes.slice(0, 20), size: bytes.length, text: filename.endsWith('.ics') ? bytes : null }); return { status: 'saved' }; } };
    const gcalls = window.__gcal = [];
    const mcp = { callTool: async (server, tool, input) => {
      gcalls.push({ server, tool, input });
      if (tool === 'list_calendars') return { payload: { calendars: [{ id: 'me@example.com', summary: 'Matt', primary: true, accessRole: 'owner' }] } };
      if (tool === 'create_event') return { payload: { id: `ev${gcalls.length}` } };
      return { payload: {} };
    } };
    window.claude = { use: async (n) => (n === 'sample' ? sample : n === 'dictation' ? dictation : n === 'downloads' ? downloads : n === 'mcp' ? mcp : use(n)) };
  }, { day, p2 });

  // Talk to plan: the mic fills the box, Claude writes it up, and nothing is saved until the cards are checked.
  await page.getByRole('button', { name: 'Talk to plan' }).click();
  await page.getByRole('heading', { name: 'Talk to plan' }).waitFor();
  await page.getByRole('button', { name: 'Start talking' }).click();
  await page.waitForFunction(() => document.querySelector('#pl-talk-text').value.includes('balancing'));
  await page.getByRole('button', { name: 'Write it up' }).click();
  await page.getByRole('heading', { name: 'Check your lessons' }).waitFor();
  assert.match(await page.evaluate(() => window.__talked), /Chemistry period 2, balancing/);
  assert.equal(await page.locator('.tcell').count(), 2);
  assert.equal(await page.evaluate(() => [...window.__db.docs.keys()].filter((k) => k.includes('/lessons/')).length), 0, 'nothing saved yet');
  // The second card didn't say which chemistry class: it's marked, and adding without one says why.
  const second = page.locator('.tcell', { hasText: 'Reaction lab' });
  assert.equal(await second.locator('label.blank', { hasText: 'Class' }).count(), 1);
  await shot(page, 'planner-talk-review');
  await page.getByRole('button', { name: 'Add these lessons' }).click();
  await page.getByText(/1 lesson added\. Left out: No class was chosen for Reaction lab\./).waitFor();
  await page.locator('.lcard', { hasText: 'Balancing equations' }).waitFor();
  // Again, this time with the class picked.
  await page.getByRole('button', { name: 'Talk to plan' }).click();
  await page.getByRole('button', { name: 'Start talking' }).click();
  await page.waitForFunction(() => document.querySelector('#pl-talk-text').value.includes('balancing'));
  await page.getByRole('button', { name: 'Write it up' }).click();
  await page.getByRole('heading', { name: 'Check your lessons' }).waitFor();
  await page.locator('.tcell', { hasText: 'Balancing equations' }).locator('input[name="keep"]').uncheck();
  await page.locator('.tcell', { hasText: 'Reaction lab' }).locator('select[name^="class:"]').selectOption({ label: 'Chemistry – Period 6' });
  await page.getByRole('button', { name: 'Add these lessons' }).click();
  await page.getByText(/^1 lesson added\./).waitFor();
  await page.locator('.lcard', { hasText: 'Reaction lab' }).waitFor();

  // Print or send: a PDF of the week, and a calendar file.
  await page.getByRole('button', { name: 'Print or send' }).click();
  await page.getByRole('heading', { name: 'Print or send your plans' }).waitFor();
  await page.getByRole('button', { name: 'Save as PDF' }).click();
  await page.waitForFunction(() => window.__saves.length === 1);
  const pdf = (await page.evaluate(() => window.__saves))[0];
  assert.match(pdf.filename, /^Plans week of \d{4}-\d{2}-\d{2}\.pdf$/);
  assert.match(pdf.head, /^%PDF-1\.4/);
  await page.getByRole('button', { name: 'Download calendar file' }).click();
  await page.waitForFunction(() => window.__saves.length === 2);
  const ics = (await page.evaluate(() => window.__saves))[1];
  assert.match(ics.filename, /\.ics$/);
  assert.match(ics.text, /SUMMARY:Chemistry – Period 2: Balancing equations/);
  // Google Calendar: choose the calendar, see what would change, then send.
  await page.getByRole('button', { name: 'Choose a calendar' }).click();
  await page.locator('select[name="calendar"]').waitFor();
  await page.getByRole('button', { name: 'Check what would change' }).click();
  await page.getByText(/2 new events/).waitFor();
  await shot(page, 'planner-print-or-send');
  await page.getByRole('button', { name: 'Send to Google Calendar' }).click();
  await page.getByText(/Google Calendar is up to date: 2 added\./).waitFor();
  const made = await page.evaluate(() => window.__gcal.filter((c) => c.tool === 'create_event').map((c) => c.input));
  assert.equal(made.length, 2);
  assert.ok(made.every((e) => e.allDay && e.calendarId === 'me@example.com' && e.startTime === `${e.startTime.slice(0, 10)}T00:00:00`));
  const links = await page.evaluate(() => [...window.__db.docs.entries()].find(([k]) => k.endsWith('/calendar/google'))?.[1]);
  assert.equal(Object.keys(links.events).length, 2);
  // Sending again changes nothing.
  await page.getByRole('button', { name: 'Check what would change' }).click();
  await page.getByText(/Nothing to change/).waitFor();
  await page.locator('[data-act="pl-out-close"]').click();

  // The lesson template: add a field, and it shows on the lesson editor.
  await page.evaluate(() => { document.querySelector('.plsettings').open = true; });
  await page.getByRole('tab', { name: 'Lesson template' }).click();
  await page.locator('form[data-form="pl-tpl-add"]').getByLabel('New field').fill('Differentiation');
  await page.getByRole('button', { name: 'Add field' }).click();
  await page.getByText('Differentiation added to SHULL lesson.').waitFor();
  await page.locator('.lcard', { hasText: 'Balancing equations' }).click();
  await page.locator('.plpop').getByRole('button', { name: 'Edit' }).click();
  await page.locator('.pleditor').getByLabel('Differentiation').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Planner without its storage says why, and the other tabs still say install', async () => {
  const { page, errors } = await open({ home: freshHome(), installed: false });
  await go(page, 'planner');
  await page.getByText(/isn't switched on in this copy of Fenix yet/).waitFor();
  await go(page, 'create');
  await page.getByRole('button', { name: 'Install as app' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Planner on the desktop: sections come from WorkWork, Make it opens Create, and the Today card is on the dashboard', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const { page, errors } = await open({ home, planner: true, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.tab').first().waitFor({ timeout: 60000 });
  await go(page, 'planner');
  const { start, end } = plannerDates();
  await page.getByLabel('First day').fill(start);
  await page.getByLabel('Last day').fill(end);
  await page.getByRole('button', { name: 'Create the year' }).click();
  await page.locator('form[data-form="pl-class"]').getByLabel('Name').fill('Chemistry – Period 2');
  await page.getByRole('button', { name: 'Add class' }).click();
  await page.locator('.week .ladd').first().click({ force: true });
  const unitSel = page.locator('#pl-unit');
  const firstUnit = await unitSel.locator('option').nth(1).getAttribute('value');
  await unitSel.selectOption(firstUnit);
  const secOpt = page.locator('#pl-section option').nth(1);
  const code = await secOpt.getAttribute('value');
  await page.locator('#pl-section').selectOption(code);
  await page.getByRole('button', { name: 'Save' }).click();
  await page.locator('.lcard', { hasText: code }).waitFor();
  await page.locator('.lcard', { hasText: code }).click();
  await page.locator('.plpop').getByRole('button', { name: 'Edit' }).click();
  await shot(page, 'planner-card');
  await page.locator('form[data-form="pl-lesson"] [name="f:topic"]').fill('Naming acids from their anions');
  await page.getByRole('button', { name: 'Make it' }).click();
  await at(page, 'create');
  // What the lesson says goes along, even before it is saved.
  await page.locator('.tcard', { hasText: 'Worksheet / practice set' }).getByRole('button', { name: 'Choose' }).click();
  assert.equal(await page.locator(`textarea[data-note="${code}"]`).inputValue(), 'This lesson is about: Naming acids from their anions.');
  await go(page, 'map');
  await page.locator('.dcard.today').waitFor();
  assert.match(await page.locator('.dcard.today').textContent(), /Chemistry – Period 2/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Today: what the next two teaching days need, one press makes what is missing, and what waits on Matt', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox'), root = join(home, 'Library');
  mkdirSync(settingsDir, { recursive: true }); mkdirSync(outbox, { recursive: true }); mkdirSync(join(root, 'Chem'), { recursive: true });
  await fs.writeFile(join(root, 'Chem', 'notes.pdf'), 'x');
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const { page, errors } = await open({ home, planner: true, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.tab').first().waitFor({ timeout: 60000 });
  await go(page, 'today');
  await page.getByText('Add your school year to see each day here.').waitFor();
  await page.getByRole('button', { name: 'Open the Planner' }).click();
  const { start, end } = plannerDates();
  await page.getByLabel('First day').fill(start);
  await page.getByLabel('Last day').fill(end);
  await page.getByRole('button', { name: 'Create the year' }).click();
  await page.locator('form[data-form="pl-class"]').getByLabel('Name').fill('Chemistry – Period 2');
  await page.getByRole('button', { name: 'Add class' }).click();
  await page.locator('.week').waitFor();
  // Nothing planned yet: Today says so, and "Plan it" opens a new lesson on that day.
  await go(page, 'today');
  await page.locator('.td-class').first().waitFor();
  assert.equal(await page.locator('.td-class').count(), 2, 'the next two teaching days');
  assert.match(await page.locator('.today .lede').textContent(), /2 classes have nothing planned/);
  await page.getByRole('button', { name: 'Plan it' }).first().click();
  await at(page, 'planner');
  await page.locator('#pl-unit').selectOption('6');
  await page.locator('#pl-section').selectOption('6.4');
  await page.locator('form[data-form="pl-lesson"] [name="f:topic"]').fill('Naming acids from their anions');
  await page.locator('form[data-form="pl-lesson"] [name="f:lesson"]').fill('Notes: acid names from the anion\nPractice: name twenty acids\nWork time: finish the lab');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.locator('.lcard', { hasText: 'Naming acids' }).waitFor();
  // The notes are filed; the practice set is not. Work time needs no document.
  await fs.writeFile(join(outbox, 'library-index.json'), JSON.stringify({
    schema: 'shull.generation/1', kind: 'library-index', writtenAt: '2026-12-04T10:00:00Z', fileButler: { version: '0.8.8', rules: 'x' }, libraryRoot: root,
    resources: [{ resourceId: 'R1', title: 'C6.4 Guided Notes', course: 'chemistry', scope: 'section', unit: 6, sections: ['6.4'], type: 'Guided_Notes', files: ['docx', 'pdf'].map((f) => ({ role: 'student', version: '', topic: 'x', format: f, path: `Chem/notes.${f}`, revisionId: null, sha256: null })) }],
  }));
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await go(page, 'today');
  await page.locator('.td-need .have', { hasText: 'Guided notes' }).waitFor();
  assert.deepEqual((await page.locator('.td-need li').allTextContents()).map((x) => x.trim()), ['Guided notesOpen', 'Practice setnot made yet']);
  assert.match(await page.locator('.today .lede').textContent(), /1 document is still to make/);
  await shot(page, 'cf-today');
  await page.locator('.td-doc button').click();
  assert.equal(await page.evaluate(() => window.__opened), join(root, 'Chem', 'notes.pdf'), 'the PDF opens, ready to print');
  // One press: the practice set goes to the queue, with what the lesson says.
  await page.getByRole('button', { name: 'Make the missing practice set' }).click();
  await at(page, 'queue', { timeout: 20000 });
  await page.locator('#qnow .st.big', { hasText: 'Generating' }).waitFor({ timeout: 20000 });
  const job = (await fs.readdir(outbox)).find((x) => /^[0-9A-Z]{26}$/.test(x));
  const ticket = JSON.parse(await fs.readFile(join(outbox, job, 'job.json'), 'utf8'));
  assert.deepEqual([ticket.course, ticket.unit, ticket.type, ticket.resources[0].sections[0]], ['chemistry', 6, 'Practice_Set', '6.4']);
  assert.match(await fs.readFile(join(outbox, job, 'prompt.md'), 'utf8'), /Naming acids from their anions/);
  await go(page, 'today');
  await page.locator('.td-need .way', { hasText: 'Practice set' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^Make the/ }).count(), 0, 'nothing is left to make');
  assert.match(await page.locator('.today .lede').textContent(), /1 document is on the way/);
  if (process.env.DUMP_PLAN) await fs.writeFile(process.env.DUMP_PLAN, await page.evaluate(() => JSON.stringify([...window.__db.docs], null, 1)));
  // The app opens on Today once there is a plan.
  assert.equal(await page.evaluate(() => localStorage.getItem('cf.hasPlan')), 'true');
  assert.deepEqual(errors, []);
  // The same plan with one more lesson, for a section WorkWork no longer has: it is named, and the rest is still made.
  const seed = Object.fromEntries(await page.evaluate(() => [...window.__db.docs]));
  await page.close();
  const [key, lesson] = Object.entries(seed).find(([k, d]) => k.includes('/lessons/') && /Naming acids/.test(JSON.stringify(d)));
  seed[key.replace(/[^/]+$/, 'GONE')] = { ...lesson, order: (lesson.order ?? 0) - 1, section: { ...lesson.section, code: '6.99' } };
  await fs.rm(outbox, { recursive: true }); mkdirSync(outbox, { recursive: true });
  const again = await open({ home, planner: true, seed, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await again.page.locator('.tab').first().waitFor({ timeout: 60000 });
  await go(again.page, 'today');
  await again.page.getByRole('button', { name: /^Make the \d missing documents/ }).first().click();
  const said = again.page.locator('.toast', { hasText: "couldn't be made" });
  await said.waitFor({ timeout: 20000 });
  assert.match(await said.textContent(), /Practice set 6\.99 couldn't be made: 6\.99 isn't in Ember's chemistry units any more\..*in the queue\./);
  await go(again.page, 'queue');
  await again.page.locator('#qnow:not([hidden]), .qitem', { hasText: 'Section 6.4' }).first().waitFor();
  assert.ok((await fs.readdir(outbox)).filter((x) => /^[0-9A-Z]{26}$/.test(x)).length >= 1);
  assert.deepEqual(again.errors, []);
  await again.page.close();
});

/* ---------- small windows: nothing spills out of its card ---------- */
test('small windows: every tab fits, with nothing overlapping or poking out', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  // A cancelled job whose files never appeared: File Butler says they don't match (the longest status label).
  const crypto = await import('node:crypto');
  const ticket = JSON.parse(readFileSync(join(here, '../../../packages/generation-schema/examples/ticket-new.json'), 'utf8'));
  const dir = join(outbox, ticket.jobId);
  mkdirSync(dir);
  const text = `${JSON.stringify(ticket, null, 2)}\n`;
  await fs.writeFile(join(dir, 'job.json'), text);
  const sha = crypto.createHash('sha256').update(text).digest('hex');
  await fs.writeFile(join(dir, 'finished.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'finished', jobId: ticket.jobId, ticketSha256: sha, finishedAt: '2026-12-05T10:00:00Z', outcome: 'cancelled', claudeExitCode: null, attempt: 1 }));
  await fs.writeFile(join(dir, 'receipt.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'receipt', jobId: ticket.jobId, ticketSha256: sha, writtenAt: '2026-12-05T10:05:00Z', sequence: 2, state: 'mismatch', problems: [], outputs: [], unexpected: [] }));
  const { page } = await open({ home, planner: true, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.locator('.tab').first().waitFor({ timeout: 60000 });
  /** Elements in #main whose box leaves its nearest card/parent horizontally, outside a scroller. */
  const spill = () => page.evaluate(() => {
    const out = [];
    const main = document.querySelector('#main');
    const scroller = (el) => { for (let p = el.parentElement; p && p !== main; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
    for (const el of main.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || scroller(el)) continue;
      const box = el.parentElement.getBoundingClientRect();
      if (r.right > box.right + 2 && el.parentElement !== main && !el.matches('.pickbar')) out.push(`${el.tagName}.${el.className} ${(el.textContent || '').trim().slice(0, 40)}`);
    }
    // Two sibling text spans drawn on top of each other.
    for (const row of main.querySelectorAll('.qs')) {
      const k = [...row.children].map((c) => c.getBoundingClientRect());
      for (let i = 0; i < k.length; i++) for (let j = i + 1; j < k.length; j++) if (k[i].left < k[j].right - 1 && k[j].left < k[i].right - 1 && k[i].top < k[j].bottom - 1 && k[j].top < k[i].bottom - 1) out.push(`overlap in ${row.textContent.trim().slice(0, 50)}`);
    }
    if (main.scrollWidth > main.clientWidth + 2) out.push(`#main scrolls sideways (${main.scrollWidth} > ${main.clientWidth}) ${[...main.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > main.getBoundingClientRect().right + 2).slice(0, 4).map((e) => `${e.tagName}.${e.className}`).join(' ')}`);
    return out;
  });
  const problems = [];
  for (const [w, h] of [[1360, 860], [1120, 700], [980, 640], [760, 700]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const tab of ['create', 'planner', 'map', 'curriculum', 'queue', 'review', 'library', 'rules', 'settings']) {
      await go(page, tab);
      await page.waitForTimeout(250);
      if (tab === 'queue' && !await page.locator('.qrow.open').count()) { await page.locator('.qitem').first().click(); await page.locator('.qrow.open .qoutputs').waitFor(); }
      await shot(page, `narrow-${w}-${tab}`);
      for (const s of await spill()) problems.push(`${w}px ${tab}: ${s}`);
    }
  }
  assert.deepEqual(problems, []);
  await page.close();
});

test('Planner: three levels of detail, and dragging a lesson to a day with a choice when one is there', async () => {
  const { page, errors } = await open({ home: freshHome(), installed: false, planner: true });
  await go(page, 'planner');
  const { start, end } = plannerDates();
  await page.getByLabel('First day').fill(start);
  await page.getByLabel('Last day').fill(end);
  await page.getByRole('button', { name: 'Create the year' }).click();
  await page.locator('form[data-form="pl-class"]').getByLabel('Name').fill('Physics');
  await page.locator('form[data-form="pl-class"] select[name="course"]').selectOption('physics');
  await page.getByRole('button', { name: 'Add class' }).click();
  await page.locator('table.week').waitFor();
  const adds = page.locator('.week .ladd');
  for (const [i, topic] of ['Alpha', 'Bravo'].entries()) {
    await adds.nth(i).click({ force: true });
    await page.getByLabel('Lesson topic').fill(topic);
    await page.getByLabel('The lesson').fill('Notes: Taking notes\nLab: Friction');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.locator('.lcard', { hasText: topic }).waitFor();
  }
  await page.getByRole('button', { name: 'Dynamic', exact: true }).click();
  const alpha = page.locator('.d-dynamic', { hasText: 'Alpha' });
  await alpha.hover();
  const preview = page.locator('.dynamic-preview:popover-open');
  await preview.waitFor();
  assert.match(await preview.innerText(), /Taking notes/);
  assert.doesNotMatch(await alpha.innerText(), /Taking notes/);
  await page.keyboard.press('Escape');
  await preview.waitFor({ state: 'hidden' });
  const bravo = page.locator('.d-dynamic', { hasText: 'Bravo' });
  await bravo.focus();
  await preview.waitFor();
  assert.match(await preview.innerText(), /Bravo/);
  await page.keyboard.press('Escape');
  // Detail: compact shows the title only; semi previews the first procedure; full lists them.
  await page.getByRole('button', { name: 'Compact' }).click();
  assert.equal(await page.locator('.lcard.d-compact').count(), 2);
  assert.equal(await page.locator('.lcard .ldetail', { hasText: 'Procedures' }).count(), 0);
  await page.getByRole('button', { name: 'Semi' }).click();
  assert.equal(await page.locator('.lcard .ldetail', { hasText: 'Procedures' }).count(), 2);
  await page.getByRole('button', { name: 'Full' }).click();
  await page.locator('.lcard .lparts').first().waitFor();
  assert.match(await page.locator('.lcard', { hasText: 'Alpha' }).innerText(), /Friction/);
  await page.getByRole('button', { name: 'Semi' }).click();
  // Copy the entire outline onto another meeting day, then edit the new lesson independently.
  await page.locator('.lcard', { hasText: 'Alpha' }).click();
  await page.getByRole('button', { name: 'Copy lesson' }).click();
  await page.locator('.week .plpaste').nth(2).click();
  const pasted = page.locator('.week td.drop').nth(2).locator('.lcard');
  await pasted.click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  assert.equal(await page.getByLabel('The lesson').inputValue(), 'Notes: Taking notes\nLab: Friction');
  await page.getByLabel('Lesson topic').fill('Alpha follow-up');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await pasted.filter({ hasText: 'Alpha follow-up' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await pasted.waitFor({ state: 'detached' });
  // Drag Alpha onto Bravo's day: the day glows, and letting go asks what to do.
  const cell = (t) => page.locator('.week td.drop', { has: page.locator('.lcard', { hasText: t }) });
  const bravoDate = await cell('Bravo').getAttribute('data-date');
  const alphaDate = await cell('Alpha').getAttribute('data-date');
  const target = cell('Bravo');
  await page.locator('.lcard', { hasText: 'Alpha' }).dispatchEvent('dragstart', { dataTransfer: await page.evaluateHandle(() => new DataTransfer()) });
  const dt = await page.evaluateHandle(() => new DataTransfer());
  await target.dispatchEvent('dragover', { dataTransfer: dt });
  assert.ok(await target.evaluate((e) => e.classList.contains('dropping')), 'the day under the lesson glows');
  await target.dispatchEvent('drop', { dataTransfer: dt, clientX: 600, clientY: 300 });
  const ask = page.locator('.pldrop');
  await ask.waitFor();
  await shot(page, 'planner-drop');
  for (const name of ['Replace it', 'Bump it forward', 'Bump it back', 'Cancel']) await ask.getByRole('button', { name }).waitFor();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await cell('Alpha').getAttribute('data-date'), alphaDate, 'cancel leaves it where it was');
  // Bump it forward: Alpha takes Bravo's day, Bravo moves on.
  await page.locator('.lcard', { hasText: 'Alpha' }).dispatchEvent('dragstart', { dataTransfer: await page.evaluateHandle(() => new DataTransfer()) });
  await target.dispatchEvent('dragover', { dataTransfer: dt });
  await target.dispatchEvent('drop', { dataTransfer: dt, clientX: 600, clientY: 300 });
  await page.locator('.pldrop').getByRole('button', { name: 'Bump it forward' }).click();
  await page.getByText(/Moved here; 1 lesson moved forward a class day/).waitFor();
  assert.equal(await cell('Alpha').getAttribute('data-date'), bravoDate);
  assert.ok((await cell('Bravo').getAttribute('data-date')) > bravoDate);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Planner: breaks look different, can be edited, and common days off can be ticked', async () => {
  const { page, errors } = await open({ home: freshHome(), installed: false, planner: true });
  await go(page, 'planner');
  await page.getByLabel('First day').fill('2026-08-24');
  await page.getByLabel('Last day').fill('2027-06-03');
  await page.getByRole('button', { name: 'Create the year' }).click();
  await page.locator('form[data-form="pl-class"]').getByLabel('Name').fill('Physics');
  await page.locator('form[data-form="pl-class"] select[name="course"]').selectOption('physics');
  await page.getByRole('button', { name: 'Add class' }).click();
  await page.locator('table.week').waitFor();
  if (!(await page.locator('.plsettings').evaluate((e) => e.open))) await page.locator('.plsettings > summary').click();
  await page.getByRole('tab', { name: 'Common days off' }).click();
  const box = (t) => page.locator('.plcommon label', { hasText: t }).locator('input');
  await box('Labor Day').check();
  await box('Thanksgiving break').check();
  await box('Winter break').check();
  await page.getByRole('button', { name: 'Add the ticked days off' }).click();
  await page.getByText('3 days off added.').waitFor();
  assert.ok(await box('Labor Day').isDisabled(), 'what is already on the calendar can\'t be added twice');
  // Back on the first tab the days off are listed and editable; a break is renamed and re-dated.
  await page.getByRole('tab', { name: 'Classes and days off' }).click();
  const row = page.locator('.offrow', { hasText: 'Winter break' });
  await row.locator('summary').click();
  await row.getByLabel('What').fill('Christmas break');
  await row.getByLabel('From').fill('2026-12-21');
  await row.getByRole('button', { name: 'Save' }).click();
  await page.locator('.offrow', { hasText: 'Christmas break' }).waitFor();
  // The month view shows it apart from a teaching day: a sage wash and a label.
  await page.getByRole('button', { name: /^Monthly/ }).click();
  await page.getByRole('button', { name: 'Forward' }).click();
  for (let i = 0; i < 3 && !(await page.locator('.month td.brk').count()); i++) await page.getByRole('button', { name: 'Forward' }).click();
  await page.locator('.month td.brk .doff').first().waitFor();
  assert.ok((await page.locator('.month td.brk').count()) > 2);
  await shot(page, 'planner-break');
  // And one can be removed again.
  await page.locator('.plsettings').evaluate((e) => { e.open = true; });
  const gone = page.locator('.offrow', { hasText: 'Labor Day' });
  await gone.locator('summary').click();
  await gone.getByRole('button', { name: 'Remove' }).click();
  await page.getByText('Taken off the calendar.').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Planner: import chosen lessons from a stored year into a class of the open year', async () => {
  const { page, errors } = await open({ home: freshHome(), installed: false, planner: true });
  page.on('dialog', (d) => d.accept());
  await go(page, 'planner');
  const { start, end } = plannerDates();
  await page.getByLabel('First day').fill(start);
  await page.getByLabel('Last day').fill(end);
  await page.getByRole('button', { name: 'Create the year' }).click();
  await page.locator('form[data-form="pl-class"]').getByLabel('Name').fill('Physics');
  await page.locator('form[data-form="pl-class"] select[name="course"]').selectOption('physics');
  await page.getByRole('button', { name: 'Add class' }).click();
  await page.locator('table.week').waitFor();
  const adds = page.locator('.week .ladd');
  for (const [i, topic] of ['Alpha', 'Bravo'].entries()) {
    await adds.nth(i).click({ force: true });
    await page.getByLabel('Lesson topic').fill(topic);
    await page.getByRole('button', { name: 'Save' }).click();
    await page.locator('.lcard', { hasText: topic }).waitFor();
  }
  // Next year, started from this one (a stored year now exists behind it).
  if (!(await page.locator('.plsettings').evaluate((e) => e.open))) await page.locator('.plsettings > summary').click();
  await page.getByRole('tab', { name: 'School years' }).click();
  const y = Number(start.slice(0, 4));
  await page.locator('form[data-form="pl-next"]').getByLabel('First day').fill(`${y + 1}${start.slice(4)}`);
  await page.locator('form[data-form="pl-next"]').getByLabel("Last day").fill(`${Number(end.slice(0, 4)) + 1}${end.slice(4)}`);
  await page.getByRole('button', { name: 'Start next year from this one' }).click();
  await page.getByText(/started from/).waitFor({ timeout: 8000 }).catch(async () => { throw new Error('next year: ' + (await page.locator('.err, .notice').allInnerTexts()).join(' | ')); });
  await page.getByRole('tab', { name: 'Import lessons' }).click();
  // Pick the stored (previous) year, its class, and just one lesson.
  const stored = page.locator('form[data-form="pl-imp-load"] select');
  const options = await stored.locator('option').allTextContents();
  assert.ok(options.length >= 2, 'both years are stored and listed');
  await stored.selectOption({ index: options.findIndex((o) => !/open now/.test(o)) });
  await page.getByRole('button', { name: 'Show its classes' }).click();
  await page.locator('.segs button', { hasText: 'Physics' }).click();
  assert.equal(await page.locator('.pimp input[type=checkbox]').count(), 2);
  await page.getByRole('button', { name: 'None' }).click();
  await page.locator('.pimp label', { hasText: 'Bravo' }).locator('input').check();
  await shot(page, 'planner-import');
  // This class already holds copies from "start next year": nothing is added twice.
  await page.getByRole('button', { name: 'Import 1 lesson' }).click();
  await page.getByText(/already imported/).waitFor();
  // A second class gets the chosen one.
  await page.getByRole('tab', { name: 'Classes and days off' }).click();
  await page.locator('form[data-form="pl-class"]').getByLabel('Name').fill('Physics – Period 4');
  await page.locator('form[data-form="pl-class"] select[name="course"]').selectOption('physics');
  await page.getByRole('button', { name: 'Add class' }).click();
  await page.getByRole('tab', { name: 'Import lessons' }).click();
  await page.locator('form[data-form="pl-imp-load"] select').selectOption({ index: options.findIndex((o) => !/open now/.test(o)) });
  await page.getByRole('button', { name: 'Show its classes' }).click();
  await page.locator('.segs button', { hasText: 'Physics' }).click();
  await page.getByRole('button', { name: 'None' }).click();
  await page.locator('.pimp label', { hasText: 'Bravo' }).locator('input').check();
  await page.locator('select[name="target"]').selectOption({ label: 'Physics – Period 4' });
  await page.getByRole('button', { name: 'Import 1 lesson' }).click();
  await page.getByText('1 lesson imported into Physics – Period 4.').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

/* ---------- phone mode (src/remote.mjs) ---------- */
const PHONE_ROOT = 'data/users/user_test/factory';
const phoneCatalog = {
  v: 1, kind: 'catalog', commit: 'abc1234def5678', device: 'SHULL-PC', updatedAt: '2026-12-08T08:00:00.000Z',
  courses: [
    { slug: 'chemistry', name: 'Chemistry', units: [{ number: 11, title: 'Solutions', sections: [{ code: '11.1', title: 'Solution Formation' }, { code: '11.2', title: 'Concentration' }] }] },
    { slug: 'physics', name: 'Physics', units: [{ number: 1, title: 'Motion in One Dimension', sections: [{ code: '1.1', title: 'Position and Displacement' }, { code: '1.2', title: 'Velocity' }, { code: '1.3', title: 'Acceleration' }] }] },
  ],
  templates: [{ id: 'worksheet', name: 'Practice Set' }, { id: 'notes', name: 'Guided Notes' }],
};
const phoneDocs = (page) => page.evaluate((root) => Object.fromEntries([...window.__db.docs.entries()].filter(([k]) => k.startsWith(root))), PHONE_ROOT);

test('Phone mode: before the PC has shared its courses, it says to open Content Factory there', async () => {
  const { page, errors } = await open({ home: freshHome(), installed: false, planner: true, viewport: { width: 390, height: 844 } });
  await page.getByText(/Open Fenix on your PC once/).waitFor();
  assert.deepEqual(await page.locator('.tab').allTextContents(), ['Create', 'Planner', 'Queue']);
  await go(page, 'queue');
  await page.getByText(/Your PC hasn't reported yet/).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Phone mode: pick a unit, sections and a template, send it, see it waiting, and cancel it', async () => {
  const status = { v: 1, kind: 'status', device: 'SHULL-PC', seenAt: new Date().toISOString(), waiting: 0, paused: false,
    running: { jobId: 'J1', title: 'Practice Set', where: 'Chemistry · Unit 11 · Section 11.1', files: 2, done: 1, startedAt: new Date(Date.now() - 65000).toISOString() },
    jobs: [{ jobId: 'J1', title: 'Practice Set', where: 'Chemistry · Unit 11 · Section 11.1', key: 'generating', label: 'Generating', tone: 'run', createdAt: '2026-12-08T07:00:00Z' },
      { jobId: 'J0', title: 'Guided Notes', where: 'Chemistry · Unit 11 · Section 11.2', key: 'filed', label: 'Filed', tone: 'ok', createdAt: '2026-12-07T07:00:00Z' }] };
  const { page, errors } = await open({ home: freshHome(), installed: false, planner: true, viewport: { width: 390, height: 844 }, seed: { [PHONE_ROOT]: phoneCatalog, [`${PHONE_ROOT}/status/pc`]: status } });
  await page.locator('.cchip', { hasText: 'Physics' }).click();
  assert.match(await page.locator('select[data-ph="unit"]').textContent(), /Unit 1 · Motion in One Dimension/);
  await page.locator('.ph-sec', { hasText: '1.2' }).click();
  await page.locator('.ph-sec', { hasText: '1.3' }).click();
  await shot(page, 'cf-phone-top');
  await page.locator('.ph-tpl', { hasText: 'Practice Set' }).click();
  await page.locator('.seg button', { hasText: 'One document' }).click();
  await page.locator('[data-ph-note=overall]').fill('Keep it to one page.');
  await page.locator('[data-ph-form=key]').check();
  assert.match(await page.locator('.ph-bar').textContent(), /Practice Set · Physics Unit 1 · Sections 1\.2, 1\.3/);
  await shot(page, 'cf-phone-create');
  await page.getByRole('button', { name: 'Send to my PC' }).click();
  await page.locator('.ph-req', { hasText: 'Waiting for your PC' }).waitFor();
  const docs = await phoneDocs(page);
  const [req] = Object.entries(docs).filter(([k]) => k.includes('/requests/')).map(([, v]) => v);
  assert.deepEqual([req.state, req.course, req.unit, req.codes, req.familyId, req.split, req.forms, req.notes.overall], ['waiting', 'physics', 1, ['1.2', '1.3'], 'worksheet', 'combined', { key: true }, 'Keep it to one page.']);
  assert.equal(req.ticket, undefined, 'the phone sends choices, never a ticket');
  await page.locator('.ph-req [data-act=ph-cancel]').click();
  await page.locator('.ph-req', { hasText: 'Cancelled' }).waitFor();
  // The Queue tab shows what the PC posted.
  await go(page, 'queue');
  await page.getByText(/SHULL-PC is open now/).waitFor();
  assert.match(await page.locator('#qsum').textContent(), /1 of 2 saved/);
  assert.match(await page.locator('#qsum .qsum-now').textContent(), /1 of 2 files written/);
  await shot(page, 'cf-phone-queue');
  // Nothing pokes out sideways on a phone.
  assert.ok(await page.evaluate(() => document.querySelector('#main').scrollWidth <= document.querySelector('#main').clientWidth + 1));
  assert.deepEqual(errors, []);
  await page.close();
});

test('The PC builds a job sent from the phone, holds one whose section is gone, and shares its courses and queue', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const req = (id, codes) => ({ v: 1, kind: 'request', id, createdAt: `2026-12-08T09:00:0${id.slice(-1)}.000Z`, updatedAt: '2026-12-08T09:00:00.000Z', state: 'waiting', course: 'physics', unit: 1, codes, familyId: 'worksheet', split: null, forms: {}, options: {}, notes: { overall: 'Sent from the phone.', sections: {} } });
  const seed = { [`${PHONE_ROOT}/requests/R1`]: req('R1', ['1.2']), [`${PHONE_ROOT}/requests/R2`]: req('R2', ['1.99']) };
  const { page, errors } = await open({ home, planner: true, seed, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  await page.waitForFunction((root) => ['queued', 'held'].includes(window.__db.docs.get(`${root}/requests/R1`)?.state) && window.__db.docs.get(`${root}/requests/R2`)?.state === 'held', PHONE_ROOT, { timeout: 30000 });
  const docs = await phoneDocs(page);
  const r1 = docs[`${PHONE_ROOT}/requests/R1`], r2 = docs[`${PHONE_ROOT}/requests/R2`];
  assert.equal(r1.state, 'queued', r1.reason);
  assert.match(r2.reason, /Section 1\.99 isn't in Physics Unit 1/);
  const job = JSON.parse(readFileSync(join(outbox, r1.jobId, 'job.json'), 'utf8'));
  assert.equal(job.course, 'physics');
  assert.deepEqual(job.resources.flatMap((r) => r.sections), ['1.2']);
  assert.match(readFileSync(join(outbox, r1.jobId, 'prompt.md'), 'utf8'), /Sent from the phone\./);
  // The catalog the phone picks from, straight from WorkWork's pack; and the queue picture.
  const cat = docs[PHONE_ROOT];
  assert.ok(cat.courses.find((c) => c.slug === 'physics').units.some((u) => u.sections.some((s) => s.code === '1.2')));
  assert.ok(cat.templates.some((t) => t.id === 'worksheet'));
  await page.waitForFunction((root) => window.__db.docs.get(`${root}/status/pc`)?.jobs?.length === 1, PHONE_ROOT, { timeout: 10000 });
  await go(page, 'settings');
  assert.match(await page.locator('.jobrow[data-row=phone]').textContent(), /On\. Open Fenix/);
  // Hand the running job over so its terminal ends with the test.
  await go(page, 'queue');
  await page.getByRole('button', { name: /Finished – hand to Nest/ }).click();
  await page.locator('.qdetail .st.big', { hasText: 'waiting for Nest' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Curriculum board: drag a section to another unit, review the exact change, apply it through a change record, approve it', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  // A throwaway WorkWork copy: only what Content Factory reads, so the stand-in Secretary can change it.
  const copy = join(home, 'WorkWork');
  for (const f of ['app/curriculum.mjs', 'templates/shull_name.cjs', 'standards/NAMING.md', 'templates/content-factory.json', ...['chemistry', 'physics', 'geology'].map((c) => `courses/${c}/DECISIONS.md`)]) {
    if (!existsSync(join(ww, f))) continue;
    mkdirSync(dirname(join(copy, f)), { recursive: true });
    await fs.copyFile(join(ww, f), join(copy, f));
  }
  await new Promise((ok) => execCb('git init -q && git add -A && git -c user.name=t -c user.email=t@t commit -qm copy', { cwd: copy }, ok));
  const settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: copy, setupDone: true, claude: join(here, 'fixtures', 'fake-secretary.mjs') }));
  const { page, errors } = await open({ home, fake: { "fake-secretary\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, 'git status --porcelain': { stdout: '' } } });
  await page.locator('.tab').first().waitFor();
  await go(page, 'curriculum');
  await page.locator('.uchip[data-c="physics"]').click();
  const cur = await import(new URL(`file://${join(ww, 'app/curriculum.mjs')}`).href);
  const phys = cur.curriculum(readFileSync(join(ww, 'courses/physics/DECISIONS.md'), 'utf8'), 'physics');
  assert.equal(await page.locator('.bcol[data-unit]').count(), phys.units.length);
  assert.deepEqual(await page.locator('.bcol[data-unit="u3"] .bcode').allTextContents(), phys.units.find((u) => u.unit === 3).sections.map((s) => s.code));
  await shot(page, 'cf-board');
  // Drag 3.5 Friction onto U4, before 4.2 (the drag events themselves, so a column off to the side still takes the drop).
  const drag = (from, to, dy) => page.evaluate(([a, b, y]) => {
    const src = document.querySelector(a), dst = document.querySelector(b), dt = new DataTransfer(), r = dst.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 20, clientY: r.top + y };
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('dragover', at));
    dst.dispatchEvent(new DragEvent('drop', at));
    document.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  }, [from, to, dy]);
  await drag('[data-card="s3.5"]', '[data-card="s4.2"]', 4);
  await page.locator('.bcol[data-unit="u4"] [data-card="s3.5"]').waitFor();
  assert.match(await page.locator('[data-card="s3.5"]').textContent(), /4\.2\s+Friction\s+was 3\.5/);
  assert.match(await page.locator('.bcol[data-unit="u3"] .bretired').textContent(), /3\.5\s*Retired, never reused/);
  assert.match(await page.locator('.btools').textContent(), /1 change on the board/);
  // Alt+Down moves it one place down; Undo puts it back.
  await page.locator('[data-card="s3.5"]').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await page.waitForFunction(() => /4\.3/.test(document.querySelector('[data-card="s3.5"] .bcode')?.textContent ?? ''));
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.waitForFunction(() => /4\.2/.test(document.querySelector('[data-card="s3.5"] .bcode')?.textContent ?? ''));
  await shot(page, 'cf-board-moved');
  await page.getByRole('button', { name: 'Review the change' }).click();
  await page.locator('#breview').waitFor();
  assert.match(await page.locator('#breview .bdiff').textContent(), /`4\.2` Friction/);
  assert.match(await page.locator('#breview .bknock').textContent(), /3\.5 → 4\.2\s*Friction/);
  await shot(page, 'cf-board-review');
  await page.getByRole('button', { name: 'Apply: write the change record' }).click();
  await page.locator('#bterm').waitFor();
  await page.waitForFunction(() => document.querySelector('#bterm')?.textContent.includes('Wrote the change record'), null, { timeout: 15000 });
  const base = join(settingsDir, 'Curriculum changes');
  const [id] = (await fs.readdir(base)).filter((n) => /^[0-9A-Z]{26}$/.test(n));
  const change = JSON.parse(readFileSync(join(base, id, 'change.json'), 'utf8'));
  assert.equal(change.course, 'physics');
  assert.equal(change.codes['3.5'], '4.2');
  assert.ok(change.hunks.some((h) => h.proposed.some((l) => l.includes('`4.2` Friction'))));
  assert.match(readFileSync(join(base, id, 'record-prompt.md'), 'utf8'), /§1a step 1/);
  assert.equal(await page.evaluate(() => window.__ptyLast.cwd), copy, 'Claude Code runs in the WorkWork clone');
  assert.match(readFileSync(join(copy, 'courses/physics/DECISIONS.md'), 'utf8'), /`3\.5` Friction/, 'nothing in DECISIONS.md changes yet');
  // The draft moved into the change folder: the board is back to what WorkWork says.
  assert.equal(await page.locator('.bcol[data-unit="u3"] [data-card="s3.5"]').count(), 1);
  await page.locator('.bterm').getByRole('button', { name: 'Finished' }).click();
  await page.locator('.bchange', { hasText: 'Waiting for your decision' }).waitFor({ timeout: 10000 });
  assert.match(await page.locator('.bchange').textContent(), /SHULL-CHG-9001\s*Ember says PENDING/);
  await shot(page, 'cf-board-pending');
  // Approve needs Matt's own words.
  await page.getByRole('button', { name: 'Approve and apply' }).click();
  await page.locator('.toast', { hasText: 'own words' }).waitFor();
  await page.locator('[data-bwords]').fill('Approve, move Friction into Unit 4.');
  await page.getByRole('button', { name: 'Approve and apply' }).click();
  await page.waitForFunction(() => document.querySelector('#bterm')?.textContent.includes('Recorded the decision'), null, { timeout: 15000 });
  assert.match(readFileSync(join(base, id, 'decision-prompt.md'), 'utf8'), /"Approve, move Friction into Unit 4\."/);
  await page.locator('.bterm').getByRole('button', { name: 'Finished' }).click();
  await page.locator('.bchange', { hasText: 'Applied to Ember' }).waitFor({ timeout: 10000 });
  await page.locator('.bchange', { hasText: 'exactly as the board showed' }).waitFor({ timeout: 10000 });
  assert.match(readFileSync(join(copy, 'courses/physics/DECISIONS.md'), 'utf8'), /`4\.2` Friction/);
  // The board now reads the new curriculum from WorkWork.
  assert.match(await page.locator('.bcol[data-unit="u4"]').textContent(), /4\.2\s*Friction/);
  await shot(page, 'cf-board-applied');
  assert.deepEqual(errors, []);
  await page.close();
});


test('Your own template: started from a page he likes, changed, saved, chosen, and the job is laid out by it', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome(), settingsDir = join(home, '.config', 'shull-content-factory');
  const outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const { page, errors } = await open({ home, planner: true, viewport: { width: 1440, height: 900 }, fake: { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } } });
  const templates = () => page.evaluate(() => [...window.__db.docs].filter(([k]) => k.includes('/make/templates/')).map(([k, v]) => ({ k, ...v })));
  await go(page, 'create');
  await page.locator('.cchip', { hasText: 'Physics' }).click();
  await page.locator('.ucard', { hasText: 'U1' }).first().click();
  await page.locator('.sec', { has: page.locator('.code:text-is("1.2")') }).click();
  await page.locator('.sec', { has: page.locator('.code:text-is("1.3")') }).click();
  await page.getByRole('heading', { name: "Ember's templates" }).waitFor();
  await page.getByRole('button', { name: 'Make a template' }).click();

  // The pages he can start from, his words on them, and the blank one last.
  await page.getByRole('heading', { name: 'Start from a page you already like' }).waitFor();
  const friction = page.locator('.tm-start', { hasText: 'P3.5' }).first();
  await friction.locator('.pp').waitFor();
  assert.ok(await page.locator('.tm-start').count() > 4, 'a card for each layout');
  assert.match(await page.locator('.tm-start').last().textContent(), /Blank page/);
  await shot(page, 'maker-start');
  await friction.getByRole('button', { name: /Keep the layout/ }).click();

  // The maker: seven problems on one page; pressing the drawing opens the piece.
  await page.getByRole('heading', { name: 'Make a template' }).waitFor();
  assert.match(await page.locator('#tm-bar').textContent(), /7 problems · \d+ points · 1 page/);
  assert.match(await page.locator('#tm-fit').textContent(), /Fits on 1 page/);
  await page.locator('.pp-g > button[aria-label="Change Problems"]').first().click();
  const problems = page.locator('.tm-piece.open');
  assert.match(await problems.textContent(), /Problems/);
  await shot(page, 'maker-edit');
  await problems.getByRole('button', { name: 'Fewer: How many' }).click();
  await problems.getByRole('button', { name: 'Fewer: How many' }).click();
  assert.match(await page.locator('#tm-bar').textContent(), /5 problems/);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Fewer: How many', 'the keyboard keeps its place');
  await page.locator('.tm-add').getByRole('button', { name: 'Fill-in table' }).click();
  assert.match(await page.locator('.tm-piece.open').textContent(), /table/i);
  // Without a name it can't be saved, and it says so.
  await page.locator('[data-tm=name]').fill('');
  assert.equal(await page.locator('[data-act=tm-save]').isDisabled(), true);
  assert.match(await page.locator('.tm-why').textContent(), /name/i);
  await page.locator('[data-tm=name]').fill('Friday <practice>');
  await page.locator('[data-act=tm-pages][data-v="0"]').click();
  await page.locator('[data-act=tm-save]').click();

  // Back in Make: saved to his storage, on the page, chosen; every section gets a document of its own.
  const card = page.locator('.tm-own', { hasText: 'Friday <practice>' });
  await card.waitFor();
  assert.ok((await card.getAttribute('class')).includes('chosen'));
  const [stored] = await templates();
  assert.match(stored.k, /^data\/users\/user_test\/make\/templates\/t[0-9a-z]+$/);
  assert.equal(stored.blocks.find((b) => b.kind === 'questions').n, 5);
  assert.doesNotMatch(JSON.stringify(stored.blocks), /coefficient/, 'the words stay behind');
  assert.match(await page.locator('#main').textContent(), /Each section gets its own document, all laid out like “Friday <practice>”/);
  assert.equal(await page.locator('.splitrow .seg').count(), 0);
  assert.equal(await page.locator('.tcard.chosen').count(), 1, "Ember's own worksheet is not chosen too");
  await shot(page, 'maker-chosen');

  // Another course has its own; coming back, it is still chosen.
  await page.locator('.cchip', { hasText: 'Geology' }).click();
  await page.getByText('1 more for your other courses.').waitFor();
  assert.equal(await page.locator('.tm-own').count(), 0);
  await page.locator('.cchip', { hasText: 'Physics' }).click();
  await card.waitFor();
  await page.locator('.ucard', { hasText: 'U1' }).first().click();

  await page.locator('.pickbar [data-act=generate]').click();
  await page.locator('#qnow:not([hidden]) .qjtop').waitFor();
  const [jobId] = (await fs.readdir(outbox)).filter((n) => /^[0-9A-Z]{26}$/.test(n)), dir = join(outbox, jobId);
  const prompt = readFileSync(join(dir, 'prompt.md'), 'utf8'), plan = JSON.parse(readFileSync(join(dir, '.page-plan.json'), 'utf8'));
  assert.match(prompt, /\n## Page plan\n/);
  assert.match(prompt, /\.page-spec\./);
  assert.ok(JSON.stringify(plan).includes('questions'));
  const ticket = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
  assert.equal(ticket.template, 'worksheet');
  assert.ok(ticket.resources.length === 2 && ticket.resources.every((r) => r.outputs.length >= 2), 'two sections, a sheet and a key each');
  assert.deepEqual(errors, []);
  await page.close();
});

/** Claude Code stands in and WorkWork is already up to date. */
const OWN = { "fake-claude\\.mjs'? --version": { stdout: '2.1.4 (Claude Code)' }, '^git .*(fetch origin|merge --ff-only)': { stdout: 'Already up to date.' } };
test('Your own templates: one changed on another computer is never overwritten', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome(), settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const key = 'data/users/user_test/make/templates/tone', at0 = '2026-12-20T10:00:00.000Z';
  const mine = { v: 1, kind: 'template', id: 'tone', course: 'geology', name: 'Rock review', pages: 0, blocks: [{ id: 'a', kind: 'directions' }, { id: 'b', kind: 'match', n: 5 }], from: null, updatedAt: at0 };
  const { page, errors } = await open({ home, planner: true, seed: { [key]: mine }, fake: OWN });
  await go(page, 'create');
  await page.locator('.cchip', { hasText: 'Geology' }).click();
  const card = (name) => page.locator('.tm-own', { has: page.getByRole('heading', { name, exact: true }) });
  await card('Rock review').getByRole('button', { name: /^Change/ }).click();
  await page.getByRole('heading', { name: 'Change this template' }).waitFor();
  // Meanwhile, on the other PC …
  await page.evaluate(([k, m]) => window.__db.docs.set(k, { ...m, name: 'Rock review (work)', updatedAt: '2026-12-21T10:00:00.000Z' }), [key, mine]);
  await page.locator('[data-tm=name]').fill('Rock review (home)');
  await page.locator('[data-act=tm-save]').click();
  await page.getByText('This template was changed on another computer.').waitFor();
  assert.equal(await page.evaluate((k) => window.__db.docs.get(k).name, key), 'Rock review (work)', 'the other copy is untouched');
  await page.getByRole('button', { name: 'Save mine as new' }).click();
  await card('Rock review (home)').waitFor();
  assert.equal(await page.evaluate(() => [...window.__db.docs.keys()].filter((k) => k.includes('/make/templates/')).length), 2);
  await card('Rock review (work)').waitFor();
  assert.equal(await page.locator('.tm-own').count(), 2);
  assert.equal(await page.locator('.tm-own.chosen').count(), 1);
  // One made on the other computer shows up here without opening the window again.
  await page.evaluate(([k, m]) => { window.__db.docs.set(k.replace('tone', 'ttwo'), { ...m, id: 'ttwo', name: 'From work' }); const now = Date.now; Date.now = () => now() + 90000; }, [key, mine]);
  await go(page, 'queue');
  await go(page, 'create');
  await card('From work').waitFor();
  // A save that doesn't go through says so and keeps what he made.
  await card('From work').getByRole('button', { name: /^Change/ }).click();
  await page.locator('[data-tm=name]').fill('From home');
  await page.evaluate(() => { const d = window.__db.db.doc; window.__db.db.doc = (x) => ({ ...d(x), set: async () => { throw { code: 'unavailable' }; } }); });
  await page.locator('[data-act=tm-save]').click();
  await page.getByText("Your templates couldn't be reached just now.").waitFor();
  assert.equal(await page.locator('[data-tm=name]').inputValue(), 'From home');
  assert.equal(await page.locator('[data-act=tm-save]').isEnabled(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Your own templates: a blank page, and removing one asks first', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome(), settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const { page, errors } = await open({ home, planner: true, fake: OWN });
  await go(page, 'create');
  await page.locator('.cchip', { hasText: 'Chemistry' }).click();
  await page.getByRole('button', { name: 'Make a template' }).click();
  await page.getByRole('button', { name: 'Start blank' }).click();
  await page.getByRole('heading', { name: 'Make a template' }).waitFor();
  assert.equal(await page.locator('[data-act=tm-save]').isDisabled(), true, 'nothing to save yet');
  await page.locator('[data-tm=name]').fill('Bell work');
  for (const name of ['Problems', 'Match']) { const b = page.locator('.tm-add').getByRole('button', { name }); if (await b.count()) await b.first().click(); }
  // Move the last piece up, by its button.
  const names = () => page.locator('.tm-piece .tm-name b').allTextContents(), before = await names();
  assert.ok(before.length >= 2);
  await page.locator('[data-act=tm-pages][data-v="0"]').click();
  // Two pages, each a whole sheet: the first is not squashed to make room for the second.
  const sheets = await page.locator('#tm-paper .pp').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { shape: r.width / r.height, top: r.top, bottom: r.bottom }; }));
  assert.equal(sheets.length, 2);
  for (const s of sheets) assert.ok(Math.abs(s.shape - 17 / 22) < 0.01, `a sheet of paper: ${s.shape}`);
  assert.ok(sheets[1].top > sheets[0].bottom);
  await shot(page, 'maker-blank');
  // Pressing a piece on the second page leaves the drawing there, and opens it in the list.
  const drawn = () => page.locator('#tm-paper').evaluate((e) => e.scrollTop);
  await page.locator('#tm-paper .pp').nth(1).locator('.pp-g > button').first().click();
  assert.ok(await drawn() > 100, 'the drawing stays on the second page');
  assert.equal(await page.locator('.tm-piece.open').count(), 1);
  await page.locator('[data-act=tm-save]').click();
  const card = page.locator('.tm-own', { hasText: 'Bell work' });
  await card.waitFor();
  await card.getByRole('button', { name: /^Change/ }).click();
  await page.getByRole('button', { name: 'Remove this template' }).click();
  await page.getByText('Remove “Bell work”?').waitFor();
  await page.getByRole('button', { name: 'Keep it' }).click();
  await page.getByRole('button', { name: 'Remove this template' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await card.waitFor({ state: 'detached' });
  const [doc] = await page.evaluate(() => [...window.__db.docs].filter(([k]) => k.includes('/make/templates/')).map(([, v]) => v));
  assert.equal(doc.removed, true, 'marked, never deleted');
  assert.equal(await page.locator('.tcard.chosen').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Your own templates: without Claude storage Make says so and still works', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome(), settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const { page, errors } = await open({ home, fake: OWN });
  await go(page, 'create');
  await page.getByText('Your own templates are kept in your private Claude storage').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Make a template' }).isDisabled(), true);
  await page.locator('.tcard', { hasText: 'Worksheet / practice set' }).getByRole('button', { name: 'Choose' }).click();
  await page.locator('.tcard.chosen', { hasText: 'Worksheet / practice set' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('Your own templates: a worksheet finished on this PC is the first page he can start from', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome(), settingsDir = join(home, '.config', 'shull-content-factory'), outbox = join(home, 'Documents', 'Shull', 'Content Factory Outbox');
  mkdirSync(join(home, 'Library'));
  const [older, done, unfinished] = seedJobs({ outbox, settingsDir, library: join(home, 'Library'), jobs: [{ state: 'filed', ago: 60 * 24 * 9, course: 'geology', sec: '4.1' }, { state: 'filed', ago: 60 * 24 * 3, course: 'geology', sec: '4.1' }, { state: 'interrupted', ago: 60 * 24 * 2, course: 'geology', sec: '4.1' }] });
  const spec = (title) => { const d = JSON.parse(readFileSync(join(ww, 'templates/worksheet/specs/geo_u04_s04.1.json'), 'utf8')), c = d.sectionsContent[0]; c.title = title; c.priorKnowledge = { items: ['One reminder'] }; return JSON.stringify(d); };
  await fs.writeFile(join(outbox, done, '.page-spec.r1.json'), `\uFEFF${spec('Mine from Tuesday')}`);
  await fs.writeFile(join(outbox, older, '.page-spec.r1.json'), spec('Mine from last week'));
  await fs.writeFile(join(outbox, unfinished, '.page-spec.r1.json'), '{"course": "geo');
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true, claude: join(here, 'fixtures', 'fake-claude.mjs') }));
  const { page, errors } = await open({ home, planner: true, fake: OWN });
  await go(page, 'create');
  await page.locator('.cchip', { hasText: 'Geology' }).click();
  await page.getByRole('button', { name: 'Make a template' }).click();
  await page.locator('.tm-start').first().waitFor();
  assert.match(await page.locator('.tm-start h3').first().textContent(), /Mine from Tuesday/, 'the newest first');
  assert.match(await page.locator('.tm-start').first().textContent(), /Same layout: G4\.1 Mine from last week/);
  await page.locator('.tm-start').first().getByRole('button', { name: /Keep the layout/ }).click();
  await page.getByText('Started from G4.1 Mine from Tuesday.').waitFor();
  // Back to the pages, and out again: nothing was saved.
  await page.getByRole('button', { name: 'Pick another page' }).click();
  await page.getByRole('button', { name: 'New document' }).click();
  await page.getByRole('heading', { name: 'New document' }).waitFor();
  assert.equal(await page.evaluate(() => [...window.__db.docs.keys()].filter((k) => k.includes('/make/')).length), 0);
  assert.deepEqual(errors, []);
  await page.close();
});
