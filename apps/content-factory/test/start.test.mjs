/* What happens by itself when Fenix opens: WorkWork is brought up to date, and so is File Butler. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PC, servePage, launchBrowser, until } from '../e2e/pc.mjs';
import { go, workworkDir } from './helpers.mjs';

const ww = workworkDir(), skip = { skip: ww ? false : 'no WorkWork checkout' };
const SHOT = process.env.SHOT_DIR;
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const fixture = (n) => fileURLToPath(new URL(`fixtures/${n}`, import.meta.url));
let site, browser, base, hub, other;
before(async () => {
  site = await servePage(); browser = await launchBrowser();
  if (!ww) return;
  // GitHub, and the other computer.
  base = mkdtempSync(join(tmpdir(), 'cf-start-'));
  hub = join(base, 'Hayabusa015', 'WorkWork.git'); mkdirSync(join(base, 'Hayabusa015')); other = join(base, 'other');
  git(base, 'clone', '-q', '--bare', ww, hub);
  git(hub, 'branch', '-f', 'main', 'HEAD'); git(hub, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(base, 'clone', '-q', hub, other);
});
// The WorkWork copy in there is over a gigabyte: left behind, a few runs fill the disk.
after(async () => { await browser?.close(); site?.close(); if (base) rmSync(base, { recursive: true, force: true, maxRetries: 3 }); });
const pushed = (what) => { writeFileSync(join(other, 'note.txt'), what); git(other, 'add', '-A'); git(other, 'commit', '-qm', what); git(other, 'push', '-q'); return git(other, 'rev-parse', 'HEAD'); };

/** A PC that has been set up, with its own copy of WorkWork and a File Butler that answers. */
function setUp(name, { windows = false, version = '0.9.0' } = {}) {
  const pc = new PC({ name, base, url: site.url, browser });
  const home = windows ? 'C:\\Users\\T' : pc.home, at = (...p) => [home, ...p].join(windows ? '\\' : '/');
  if (windows) { pc.data = join(pc.home, 'AppData', 'Roaming', 'org.shull.filebutler'); pc.settings = join(pc.home, 'AppData', 'Roaming', 'Shull Content Factory'); }
  for (const d of [pc.outbox, pc.data, pc.settings]) mkdirSync(d, { recursive: true });
  git(base, 'clone', '-q', hub, pc.workwork);
  writeFileSync(join(pc.settings, 'settings.json'), JSON.stringify({ workwork: at('Documents', 'Shull', 'WorkWork'), outbox: at('Documents', 'Shull', 'Content Factory Outbox'), claude: fixture('fake-claude.mjs'), setupDone: true }));
  pc.says = (v, startedAt, program = fixture('fake-butler.mjs')) => writeFileSync(join(pc.data, 'bridge.json'), JSON.stringify({ protocol: 1, version: v, program, startedAt }));
  pc.says(version, 'one');
  pc.head = () => git(pc.workwork, 'rev-parse', 'HEAD');
  pc.done = () => { for (const c of pc.kids) c.kill('SIGKILL'); };
  return pc;
}
const lineOf = (page, text) => page.locator('#opencheck li', { hasText: text });
const shot = (page, name) => SHOT && page.screenshot({ path: join(SHOT, `${name}.png`) });

test('WorkWork is checked every time Fenix opens, and what is new there is in use without a press', skip, async () => {
  const pc = setUp('fresh');
  const newer = pushed('a new rule');
  let let_go; const slow = new Promise((r) => { let_go = r; });
  try {
    const { page, errors } = await pc.openWindow({ exec: async (l) => { if (/ fetch origin/.test(l)) await slow; return null; } });
    await lineOf(page, 'Checking Ember').waitFor();
    await shot(page, 'start-checking');
    // The copy that is there can be used meanwhile.
    await page.locator('#status', { hasText: `Ember ${git(other, 'rev-parse', 'HEAD~1').slice(0, 7)}` }).waitFor();
    let_go();
    await until('it is brought in', () => pc.head() === newer);
    await page.locator('#status', { hasText: `Ember ${newer.slice(0, 7)}` }).waitFor();
    assert.deepEqual(errors.filter((e) => !/not in the stand-in/.test(e)), []);
    await page.close();
    // Nothing new: said in a line, and the window gets out of the way by itself.
    const again = await pc.openWindow();
    await lineOf(again.page, 'Ember is up to date').waitFor();
    assert.equal(await lineOf(again.page, 'Claude Code').count(), 0, 'a Claude Code that its own installer did not put there is left alone');
    await again.page.locator('#opencheck').waitFor({ state: 'hidden', timeout: 15000 });
    await again.page.close();
  } finally { pc.done(); }
});

test('Claude Code is brought up to date every time Fenix opens, for a new model comes with it', skip, async () => {
  const pc = setUp('claude');
  writeFileSync(join(pc.home, '.claude.json'), '{"installMethod": "native"}');
  let version = '2.1.4', latest = '2.1.9', let_go; const slow = new Promise((r) => { let_go = r; }), ran = [];
  const exec = async (l) => {
    if (!/fake-claude/.test(l)) return null;
    ran.push(l);
    if (!/ update$/.test(l)) return { stdout: `${version} (Claude Code)` };
    if (!latest) return { code: 1, stderr: 'Error: Failed to fetch version' };
    if (version === latest) return { stdout: `Claude Code is up to date (${version})` };
    await slow; version = latest;
    return { stdout: `Successfully updated from 2.1.4 to version ${version}` };
  };
  try {
    const { page, errors } = await pc.openWindow({ exec });
    await lineOf(page, 'Checking Claude Code').waitFor();
    let_go();
    await lineOf(page, 'Claude Code was updated to 2.1.9').waitFor();
    await shot(page, 'start-claude');
    assert.equal(ran.filter((l) => / update$/.test(l)).length, 1);
    assert.deepEqual(errors.filter((e) => !/not in the stand-in/.test(e)), []);
    await page.reload();
    await lineOf(page, 'Claude Code is up to date').waitFor();
    latest = '';
    await page.reload();
    await lineOf(page, 'Claude Code couldn’t look for a new version').waitFor();
    assert.match(await lineOf(page, 'Claude Code').textContent(), /Version 2\.1\.9 on this PC is used/);
    await page.locator('#opencheck').waitFor({ state: 'hidden', timeout: 15000 });
    await page.close();
  } finally { pc.done(); }
});

test('files changed on this PC that GitHub has newer ones of: kept beside WorkWork at a press, and it is up to date', skip, async () => {
  const pc = setUp('way'), had = pc.head();
  const mine = ['templates/README.md', 'output/physics/u03/P Unit 3 Reference (mine).html'];
  for (const f of mine) { mkdirSync(join(pc.workwork, f, '..'), { recursive: true }); writeFileSync(join(pc.workwork, f), `made on this PC: ${f}`); mkdirSync(join(other, f, '..'), { recursive: true }); writeFileSync(join(other, f), `from GitHub: ${f}`); }
  const newer = pushed('two files both sides have');
  try {
    const { page, errors } = await pc.openWindow();
    const line = lineOf(page, 'Ember');
    await line.filter({ hasText: 'Ember isn’t up to date on this PC' }).waitFor();
    assert.match(await line.innerText(), /2 files were changed here, and GitHub has newer ones/);
    assert.match(await line.innerText(), /P Unit 3 Reference \(mine\)\.html\nREADME\.md/);
    await page.locator('#opencheck li', { hasText: 'Google Drive is open' }).waitFor();
    await shot(page, 'start-in-the-way');
    assert.equal(await page.locator('#toast').isVisible(), false, 'what the check says needs no notice as well');
    assert.equal(pc.head(), had);
    // It waits for a hand, and the Sync screen has the same button.
    await page.locator('#opencheck button', { hasText: 'Continue' }).click();
    await go(page, 'sync');
    await page.locator('.syncpage button', { hasText: 'Update Ember' }).click();
    const kept = page.locator('.syncpage li', { hasText: 'Ember was brought up to date' });
    await kept.waitFor();
    await shot(page, 'sync-kept');
    assert.equal(pc.head(), newer);
    await page.locator('#status', { hasText: `Ember ${newer.slice(0, 7)}` }).waitFor();
    const folder = (await kept.innerText()).match(/is kept in (.*)/)[1];
    assert.equal(join(folder, '..'), join(pc.workwork, '..', 'Ember - kept files'));
    for (const f of mine) assert.deepEqual([readFileSync(join(folder, f), 'utf8'), readFileSync(join(pc.workwork, f), 'utf8')], [`made on this PC: ${f}`, `from GitHub: ${f}`]);
    await kept.locator('button', { hasText: 'Show it' }).click();
    await until('the folder is opened', () => page.evaluate((f) => window.__seen.opened.includes(f), folder));
    // Another one later in the day, met by the Update button in Settings: the Sync screen has the way out then too.
    writeFileSync(join(pc.workwork, mine[0]), 'changed here again');
    writeFileSync(join(other, mine[0]), 'and on GitHub'); const last = pushed('and again');
    await go(page, 'settings');
    await page.locator('.thispc summary').first().click();
    await page.locator('[data-act="pull"]').click();
    await page.locator('#toast', { hasText: 'Press “Update Ember” on the Sync screen' }).waitFor();
    await go(page, 'sync');
    await page.locator('.syncpage li', { hasText: 'A file was changed here, and GitHub has a newer one.' }).locator('button').click();
    await until('it is brought in', () => pc.head() === last);
    assert.equal(readFileSync(join(pc.workwork, mine[0]), 'utf8'), 'and on GitHub');
    assert.deepEqual(errors.filter((e) => !/not in the stand-in/.test(e)), []);
    await page.close();
  } finally { pc.done(); }
});

test('without internet Fenix opens with the WorkWork it has, and says so', skip, async () => {
  const pc = setUp('offline');
  const had = pc.head();
  git(pc.workwork, 'remote', 'set-url', 'origin', join(base, 'gone', 'Hayabusa015', 'WorkWork.git'));
  try {
    const { page } = await pc.openWindow();
    await lineOf(page, 'GitHub didn’t answer').waitFor();
    await shot(page, 'start-offline');
    await page.locator('#opencheck').waitFor({ state: 'hidden', timeout: 15000 });
    assert.equal(pc.head(), had);
    await page.close();
  } finally { pc.done(); }
});

test('an older File Butler is replaced when Fenix opens, with nothing to press', skip, async () => {
  const pc = setUp('windows', { windows: true });
  const sha256 = 'a'.repeat(64), page_ = {}, ran = [];
  let installing = false, installed = '0.9.0';
  const exec = async (l) => {
    ran.push(l);
    if (/^reg query/.test(l)) return { stdout: `    DisplayVersion    REG_SZ    ${installed}\r\n` };
    if (/^curl\.exe/.test(l)) { writeFileSync(join(pc.home, 'tmp', l.match(/tmp\\([^"]+)"/)[1]), 'installer'); return {}; }
    if (/^certutil/.test(l)) return { stdout: `SHA256\r\n${sha256}\r\n` };
    if (/^tasklist/.test(l)) return { stdout: installing ? '"Fenix-File-Butler-0.9.1-setup.exe","9"' : 'INFO: none' };
    if (/Start-Process/.test(l)) { installing = true; setTimeout(() => { installed = '0.9.1'; installing = false; pc.says('0.9.1', 'two'); }, 2500); return {}; }
    if (/fake-claude/.test(l)) return { stdout: '2.1.4 (Claude Code)' };
    if (/^git /.test(l)) return null;
    return { code: 1 };
  };
  // The window as it is published: it names the File Butler that belongs to it.
  // No wing opening: it would outlast this pretend update.
  const stamped = await browser.newContext({ reducedMotion: 'reduce' });
  await stamped.route('**/build-info.mjs', (r) => r.fulfill({ contentType: 'text/javascript', body: `export const BUILD = ${JSON.stringify({ version: '1', commit: 'c'.repeat(40), committedAt: '2026-12-23T00:00:00Z', publishedAt: '2026-12-23T00:00:00Z', engine: { version: '0.9.1', url: 'https://github.com/x/y/Setup.exe', sha256, size: 9 } })};` }));
  pc.browser = { newPage: (o) => stamped.newPage(o).catch(() => stamped.newPage()) };
  try {
    const { page, errors } = await pc.openWindow({ windows: true, exec });
    Object.assign(page_, { page });
    await lineOf(page, 'Fenix is updating').waitFor();
    await shot(page, 'start-updating');
    assert.equal(await page.locator('#opencheck').getByRole('button', { name: /update/i }).count(), 0, 'nothing to press');
    await lineOf(page, 'Fenix was updated').waitFor({ timeout: 20000 });
    await shot(page, 'start-updated');
    await page.locator('#status', { hasText: 'Everything is in Google Drive' }).waitFor();
    assert.equal(ran.filter((l) => /Start-Process/.test(l)).length, 1);
    assert.ok(!existsSync(join(pc.home, 'tmp', 'Fenix-File-Butler-0.9.1-setup.exe')), 'the installer is cleared away');
    assert.equal(JSON.parse(readFileSync(join(pc.settings, 'settings.json'), 'utf8')).fileButlerUpdate, undefined);
    assert.deepEqual(errors.filter((e) => !/not in the stand-in/.test(e)), []);
    // The next time there is nothing to do, and nothing is fetched.
    ran.length = 0;
    await page.reload();
    await lineOf(page, 'Ember is up to date').waitFor();
    assert.deepEqual(ran.filter((l) => /curl|Start-Process|reg query/.test(l)), []);
  } finally { pc.done(); await stamped.close(); }
});
