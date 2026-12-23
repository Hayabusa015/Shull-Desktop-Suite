#!/usr/bin/env node
/* The installed File Butler, reached the way Content Factory reaches it (apps/content-factory/src/files/engine.mjs).
 * Run by windows.yml after the installer's smoke test, with File Butler running:
 *
 *   node scripts/bridge-smoke.mjs <File Butler's data folder> <process id of the running File Butler>
 *
 * It connects, however early in File Butler's first start that is, stops that File Butler, starts one through the
 * bridge, opens a document that Windows has no program for and looks at the folders meanwhile, then ends the bridge
 * and everything it started, as the Claude desktop app does when its window closes: File Butler has to go on running. */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeEngine } from '../apps/content-factory/src/files/engine.mjs';

const [data, pid] = process.argv.slice(2);
const win = process.platform === 'win32';
const from = Date.now();
const say = (...a) => console.log(`${((Date.now() - from) / 1000).toFixed(1)}s`, ...a);
const need = (ok, what) => { if (!ok) { console.error(`FAILED: ${what}`); process.exit(1); } say('ok:', what); };
setTimeout(() => need(false, 'it ends within two minutes'), 120000).unref();

let bridge;
const engine = makeEngine({
  sys: { join, exists: async (p) => existsSync(p), readText: (p) => fs.readFile(p, 'utf8') },
  dataDir: async () => (existsSync(data) ? data : null),
  spawn: (program, args) => {
    const c = bridge = spawn(program, args);
    c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8');
    return { stdout: c.stdout, stderr: c.stderr, on: (e, f) => c.on(e, f), kill: async () => c.kill(), stdin: { write: async (d) => c.stdin.write(d) } };
  },
});
engine.onStatus((s) => say(s.state, s.detail));
const until = async (state) => { while (engine.status().state !== state) await new Promise((r) => setTimeout(r, 50)); };
const about = async () => JSON.parse(await fs.readFile(join(data, 'bridge.json'), 'utf8'));

if (!(await engine.open())) await until('ready');
need(true, 'the running File Butler answers');
need((await engine.ask('app_info')).dataDir, 'it answers a question');
need(await engine.ask('list_profiles').then(Array.isArray), 'and another');
const first = await about();

process.kill(Number(pid), 'SIGKILL');
await until('closed');
need(true, 'a File Butler that was closed is noticed');

need(await engine.open(), 'the bridge starts File Butler');
const second = await about();
need(second.startedAt !== first.startedAt, 'it is a new one');

// Windows asks which program opens a kind of document it doesn't know, and says that the document is open only once
// that's answered. Up to 0.9.1 no folder was shown meanwhile: "Loading…" on every screen.
need(!(await engine.ask('list_profiles')).length, 'there is no library here that this could touch');
const root = join(mkdtempSync(join(tmpdir(), 'bridge-smoke-')), 'Notes'), more = join(root, '..', 'More');
const notes = (dir, n) => { for (let i = 0; i < n; i++) { const d = join(dir, `Folder ${i % 8}`); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `Note ${i}.unknown-kind`), `${dir} ${i}`); } };
notes(root, 24); notes(more, 400);
await engine.ask('create_profile', { name: 'Smoke test', kind: 'personal', root });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Asks for the folders again and again while something goes on, for eight seconds at most. */
async function meanwhile(what, goingOn) {
  const t0 = Date.now(), shown = `the folders are shown while ${what}`;
  let how = '', worst = 0;
  goingOn.then(() => { how = 'done'; }, (e) => { how = `refused (${e.message ?? e})`; });
  do {
    const t = Date.now(), late = setTimeout(() => need(false, shown), 10000);
    const list = await engine.ask('library_list', { path: '' });
    clearTimeout(late);
    worst = Math.max(worst, Date.now() - t);
    if (list.filter((e) => /^Folder \d$/.test(e.name)).length !== 8) need(false, `${shown}, all eight of them`);
    await wait(20);
  } while (!how && Date.now() - t0 < 8000);
  say(`  ${how || 'still going on'} after ${Date.now() - t0} ms; the longest wait for the folders: ${worst} ms`);
  need(worst < 3000, shown);
}
const note = 'Folder 0/Note 0.unknown-kind';
await meanwhile('Windows asks which program opens a document', engine.ask('open_entry', { path: note }));
if (win) try { execFileSync('taskkill', ['/IM', 'OpenWith.exe', '/F'], { stdio: 'ignore' }); say('  Windows was asking'); } catch { say("  Windows didn't ask"); }
// Changes, the Recycle Bin and Explorer have left the window's thread too.
async function change(what, cmd, args, there, gone) {
  const p = engine.ask(cmd, args);
  await meanwhile(what, p); await p;
  need((!there || existsSync(join(root, there))) && (!gone || !existsSync(join(root, gone))), `${what}: done`);
}
await change('400 documents are copied in', 'library_import', { paths: [more], dest: '' }, 'More/Folder 7/Note 399.unknown-kind');
await change('a folder gets another name', 'library_rename', { path: 'More', newName: 'Others' }, 'Others/Folder 7/Note 399.unknown-kind', 'More');
await change('a document goes to another folder', 'library_move', { paths: [note], dest: 'Others' }, 'Others/Note 0.unknown-kind', note);
await change('a folder goes to the Recycle Bin', 'library_recycle', { paths: ['Others'] }, null, 'Others');
if (win) await change('Explorer shows a document', 'reveal_entry', { path: 'Folder 1/Note 1.unknown-kind' });

if (win) execFileSync('taskkill', ['/PID', String(bridge.pid), '/T', '/F']); else bridge.kill('SIGKILL');
await until('starting');
while (engine.status().state === 'starting') await new Promise((r) => setTimeout(r, 50));
need(engine.status().state === 'ready', "it goes on running when the window that started it is gone");
need((await about()).startedAt === second.startedAt, 'it is still the same one');
process.exit(0);
