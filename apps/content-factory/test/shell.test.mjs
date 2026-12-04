/* The page in a real browser, served from the same file map it is published from (publish.json), with
 * a stand-in for the Claude desktop app's `desktop` API whose files and commands are Node's own,
 * against a fake home folder and the real WorkWork checkout. Screenshots go to $SHOT_DIR. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, mkdirSync, existsSync, promises as fs } from 'node:fs';
import { exec as execCb } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workworkDir } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const map = JSON.parse(readFileSync(join(here, '../publish.json'), 'utf8')).files;
const TYPES = { html: 'text/html', css: 'text/css', mjs: 'text/javascript' };
const ww = workworkDir();
const SHOT = process.env.SHOT_DIR;
let server, browser, url;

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
after(async () => { await browser?.close(); server?.close(); });

/** A page with the stand-in desktop API. `fake` answers commands by pattern (Claude Code isn't on CI). */
async function open({ home, permission = 'granted', fake = {}, theme = 'dark', installed = true } = {}) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, colorScheme: theme, deviceScaleFactor: SHOT ? 2 : 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const writes = [];
  await page.exposeFunction('__node', async (op, a, b) => {
    switch (op) {
      case 'exists': return existsSync(a);
      case 'read': return fs.readFile(a, b === 'base64' ? 'base64' : 'utf8');
      case 'write': writes.push(a); return fs.writeFile(a, b, 'utf8');
      case 'rename': writes.push(b); return fs.rename(a, b);
      case 'readdir': return (await fs.readdir(a, { withFileTypes: true })).map((d) => ({ name: d.name, isFile: d.isFile(), isDirectory: d.isDirectory(), isSymbolicLink: false }));
      case 'mkdir': writes.push(a); return fs.mkdir(a, { recursive: true });
      case 'exec': {
        for (const [re, r] of Object.entries(fake)) if (new RegExp(re).test(a)) return { stdout: '', stderr: '', code: 0, signal: null, truncated: false, ...r };
        return new Promise((ok) => execCb(a, { cwd: b?.cwd, timeout: 20000 }, (e, stdout, stderr) => ok({ stdout, stderr, code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, signal: null, truncated: false })));
      }
    }
    throw new Error(`ENOSYS: ${op}`);
  });
  await page.addInitScript(({ home, permission, installed }) => {
    const n = (...a) => window.__node(...a);
    let perm = permission;
    const desktop = !installed ? { install: { state: async () => 'available', request: async () => 'installed' } } : {
      install: { state: async () => 'installed' },
      permissions: { state: async () => perm, request: async () => { perm = 'granted'; return { 'full-access': perm }; }, manage: async () => {} },
      os: { platform: async () => 'linux', homedir: async () => home },
      app: { dock: { setIcon: async (d) => { window.__icon = d; return { written: true }; } } },
      window: { setOptions: async () => ({ applied: 'now' }) },
      fs: {
        exists: (p) => n('exists', p), readFile: (p, enc) => n('read', p, enc), writeFile: (p, t) => n('write', p, t), rename: (a, b) => n('rename', a, b),
        readdir: (p) => n('readdir', p), mkdir: (p) => n('mkdir', p),
      },
      childProcess: { exec: (c, o) => n('exec', c, o) },
      shell: {},
    };
    window.claude = { use: async (name) => (name === 'desktop' ? desktop : null) };
  }, { home, permission, installed });
  await page.goto(url);
  return { page, errors, writes };
}
const freshHome = () => mkdtempSync(join(tmpdir(), 'cf-shell-'));
const shot = (page, name) => SHOT && page.screenshot({ path: join(SHOT, `${name}.png`) });
const CLAUDE = { 'claude --version': { stdout: '2.1.4 (Claude Code)' } };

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
  await page.getByRole('button', { name: 'Open Content Factory' }).click();
  assert.ok(writes.some((w) => w.endsWith('Content Factory Outbox')), 'the outbox was made');
  assert.ok(writes.every((w) => w.startsWith(home)), 'nothing written outside the home folder');
  // The tree: three courses, with WorkWork's real units.
  await page.locator('.tree-row.course').first().waitFor();
  assert.deepEqual(await page.locator('.tree-row.course .tname').allTextContents(), ['Chemistry', 'Physics', 'Geology']);
  const cur = await import(new URL(`file://${join(ww, 'app/curriculum.mjs')}`).href);
  const geo = cur.curriculum(readFileSync(join(ww, 'courses/geology/DECISIONS.md'), 'utf8'), 'geology');
  await page.locator('[data-toggle="geology"]').click();
  const u = geo.units.find((x) => x.unit === 4) ?? geo.units[1];
  await page.locator(`[data-unit="geology:${u.unit}"]`).click();
  await page.locator('.sections .sec').first().waitFor();
  assert.equal(await page.locator('.page-title').textContent(), u.title);
  assert.deepEqual(await page.locator('.sec .code').allTextContents(), u.sections.map((s) => s.code));
  assert.match(await page.locator('#status').textContent(), /WorkWork [0-9a-f]{7}/);
  assert.match(await page.locator('#status').textContent(), /Claude Code 2\.1\.4/);
  assert.match(await page.evaluate(() => window.__icon ?? ''), /^data:image\/png;base64,/);
  await shot(page, 'cf-unit-dark');
  await page.locator('.tab[data-tab="rules"]').click();
  assert.match(await page.locator('#main').textContent(), /Document types/);
  await shot(page, 'cf-rules');
  assert.deepEqual(errors, []);
  await page.close();
});

test('light theme, and the sidebar folds to a rail', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const home = freshHome();
  const settingsDir = join(home, '.config', 'shull-content-factory');
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(join(home, 'Documents', 'Shull', 'Content Factory Outbox'), { recursive: true });
  await fs.writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ workwork: ww, setupDone: true }));
  const { page, errors } = await open({ home, fake: CLAUDE, theme: 'light' });
  await page.locator('.sections .sec').first().waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await shot(page, 'cf-unit-light');
  await page.locator('#rail-toggle').click();
  assert.ok(await page.locator('#body.rail').count());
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
  await page.waitForFunction(() => document.querySelector('.seg [aria-pressed=true]')?.textContent === 'Key');
  await page.waitForFunction((b) => { const i = [...document.querySelectorAll('.tcard')].find((c) => c.textContent.includes('Guided / Cornell notes'))?.querySelector('img'); return i && i.src !== b; }, before);
  // Choose toggles, and is remembered across a reload of the card list
  await notes.getByRole('button', { name: 'Choose' }).click();
  assert.ok(await page.locator('.tcard.chosen', { hasText: 'Guided / Cornell notes' }).count());
  assert.match(await page.locator('.next-note').textContent(), /Guided \/ Cornell notes is chosen/);
  // Click a preview: every page opens, Escape closes
  await notes.locator('.tprev').click();
  await page.locator('.sheet-pages img').first().waitFor();
  assert.ok(await page.locator('.sheet-pages img').count() >= 2);
  await shot(page, 'cf-gallery-pages');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal').count(), 0);
  // Another course: the tint follows, the previews follow
  await page.locator('[data-toggle="physics"]').click();
  await page.locator('[data-unit^="physics:"]').first().click();
  assert.equal(await page.locator('#main [data-course]').first().getAttribute('data-course'), 'physics');
  await page.waitForFunction(() => [...document.querySelectorAll('.tprev img')].every((i) => i.complete && i.naturalWidth > 100));
  assert.deepEqual(writes, [], 'looking at templates writes nothing');
  assert.deepEqual(errors, []);
  await page.close();
});
