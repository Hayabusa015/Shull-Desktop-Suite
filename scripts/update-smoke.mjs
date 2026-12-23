#!/usr/bin/env node
/* Fenix bringing File Butler up to date by itself, on a real Windows PC (apps/content-factory/src/files/update.mjs).
 * It installs, updates and removes the signed-in user's File Butler, so it only runs on a throwaway machine (CI):
 *
 *   node scripts/update-smoke.mjs <new installer: file or URL> <its version> <older version>...
 *
 * From each older released version: install and start it, update it the way the window does, and check that the new
 * one answers, that there is one of it, near the clock and without a window. Once with the window closed in the
 * middle. Then an installer that can't be fetched, one that isn't the released one, and a PC without File Butler. */
import { spawn, exec, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync, mkdtempSync, promises as fs } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeEngine } from '../apps/content-factory/src/files/engine.mjs';
import { makeUpdate } from '../apps/content-factory/src/files/update.mjs';

const data = join(homedir(), 'AppData', 'Roaming', 'org.shull.filebutler');
const from = Date.now();
const say = (...a) => console.log(`${((Date.now() - from) / 1000).toFixed(1)}s`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sys = {
  home: homedir(), join, exists: async (p) => existsSync(p), readText: (p) => fs.readFile(p, 'utf8'), rename: fs.rename, remove: (p) => fs.rm(p, { force: true }), tmpdir: async () => tmpdir(),
  exec: (c, o) => new Promise((ok) => { const t = Date.now(); exec(c, { ...o, windowsHide: true }, (e, stdout, stderr) => { if (process.env.LOUD) say(`  ${Date.now() - t} ms, code ${e ? e.code : 0}: ${c.slice(0, 150)}`); ok({ stdout, stderr, code: e ? e.code ?? 1 : 0 }); }); }),
};
let bridge;
const makeWindow = () => makeEngine({
  sys, dataDir: async () => (existsSync(data) ? data : null),
  spawn: (program, args) => {
    const c = bridge = spawn(program, args);
    c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8'); c.stdin.on('error', () => {});
    return { stdout: c.stdout, stderr: c.stderr, on: (e, f) => c.on(e, f), kill: async () => c.kill(), stdin: { write: async (d) => c.stdin.write(d) } };
  },
});

if (process.argv[2] === '--window') { // the window: what opens it, in a process of its own, so it can be closed in the middle
  const { wanted, install, connect } = JSON.parse(process.argv[3]);
  const engine = makeWindow();
  engine.onStatus((s) => say(`  window: ${s.state} ${s.detail}`));
  if (connect) { await engine.open(); say('  window: connected to', engine.status().version); }
  const update = makeUpdate({ sys, wanted, about: engine.about });
  const how = await engine.prepare((begin) => update.bring({ install, begin }));
  await engine.open();
  console.log(`RESULT ${JSON.stringify({ how, state: engine.status().state, version: engine.status().version })}`);
  process.exit(0);
}

if (process.platform !== 'win32' || !process.env.CI) { console.error('Only on a throwaway Windows machine.'); process.exit(1); }
const need = (ok, what) => { if (!ok) { console.error(`FAILED: ${what}`); process.exit(1); } say('ok:', what); };
const [installer, version, ...olds] = process.argv.slice(2);
const work = mkdtempSync(join(tmpdir(), 'update-smoke-'));
const fetchTo = async (url, name) => { const p = join(work, name); execFileSync('curl.exe', ['-fsSL', '--retry', '3', '-o', p, url]); return p; };
const released = (v) => fetchTo(`https://github.com/Hayabusa015/shull-file-butler-releases/releases/download/file-butler-v${v}/Shull-File-Butler_${v}_x64-setup.exe`, `old-${v}.exe`);
const bytes = readFileSync(/^https:/.test(installer) ? await fetchTo(installer, 'new.exe') : installer);
const broken = Buffer.from(bytes); broken[broken.length >> 1] ^= 1;
const server = createServer((q, r) => { if (q.url === '/new.exe') r.end(bytes); else if (q.url === '/broken.exe') r.end(broken); else r.writeHead(404).end(); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const at = (n) => ({ version, url: `http://127.0.0.1:${server.address().port}/${n}`, sha256: createHash('sha256').update(bytes).digest('hex') });

const ps = (s) => execFileSync('powershell', ['-NoProfile', '-Command', s], { encoding: 'utf8' }).trim();
const running = () => JSON.parse(ps("ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter \"Name='file-butler.exe'\" | ForEach-Object { @{ id = $_.ProcessId; line = $_.CommandLine} })") || '[]');
/** The windows of a program that are on the screen, by class, title and size. */
const SEE = `Add-Type -TypeDefinition 'using System; using System.Text; using System.Runtime.InteropServices; public class W { public delegate bool F(IntPtr h, IntPtr l); [StructLayout(LayoutKind.Sequential)] public struct R { public int a,b,c,d; } [DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l); [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r); [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i); public static string See(uint want) { var o = new StringBuilder(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want) { var c = new StringBuilder(200); var t = new StringBuilder(200); GetClassName(h, c, 200); GetWindowText(h, t, 200); R r; GetWindowRect(h, out r); o.AppendLine((IsWindowVisible(h) ? "SHOWN " : "hidden ") + c + " [" + t + "] " + (r.c - r.a) + "x" + (r.d - r.b) + " at " + r.a + "," + r.b + " style " + GetWindowLong(h, -16).ToString("x") + " ex " + GetWindowLong(h, -20).ToString("x")); } return true; }, IntPtr.Zero); return o.ToString(); } }'; [W]::See(`;
const see = (id) => { const f = join(work, 'see.ps1'); writeFileSync(f, `${SEE}${id})`); return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f], { encoding: 'utf8' }).trim().split(/\r?\n/); };
const butlers = () => running().filter((p) => !/--bridge/.test(p.line));
const folder = join(process.env.LOCALAPPDATA, 'Shull File Butler');
const registered = () => { try { return /DisplayVersion\s+REG_SZ\s+(\S+)/.exec(execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Shull File Butler'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))?.[1]; } catch { return null; } };
const startup = () => { try { return readFileSync(join(tmpdir(), 'shull-file-butler-startup.log'), 'utf8'); } catch { return ''; } };
async function clean() {
  for (const p of running()) try { process.kill(p.id, 'SIGKILL'); } catch { /* gone */ }
  await sleep(1000);
  if (existsSync(join(folder, 'uninstall.exe'))) { execFileSync(join(folder, 'uninstall.exe'), ['/S']); for (let i = 0; i < 60 && registered(); i++) await sleep(500); await sleep(2000); }
  await fs.rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
async function older(v) {
  await clean();
  execFileSync(await released(v), ['/S']);
  spawn(join(folder, 'file-butler.exe'), ['--minimized'], { detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 120 && !/window created/.test(startup()); i++) await sleep(500);
  await sleep(3000);
  need(registered() === v && butlers().length === 1, `File Butler ${v} is installed and runs`);
  say(see(butlers()[0].id).join('\n      '));
}
/** Open the window. `closeAfter`: it is closed, with everything it started, this long after the installer began. */
function open(o, closeWhenInstalling = false) {
  return new Promise((done) => {
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url), '--window', JSON.stringify(o)], { env: { ...process.env, LOUD: '1' } });
    let out = '';
    c.stdout.setEncoding('utf8'); c.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    c.stderr.pipe(process.stderr);
    c.on('close', () => { const r = /^RESULT (.*)$/m.exec(out); done(r ? JSON.parse(r[1]) : null); });
    if (closeWhenInstalling) {
      const look = setInterval(() => {
        if (!execFileSync('tasklist', ['/FI', `IMAGENAME eq Fenix-File-Butler-${version}-setup.exe`, '/NH', '/FO', 'CSV'], { encoding: 'utf8' }).includes('Fenix')) return;
        clearInterval(look);
        say('the installer runs: closing the window and everything it started');
        execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F']);
      }, 200);
    }
  });
}
async function isNew(r, what) {
  need(r?.how === 'updated' && r.state === 'ready' && r.version === version, `${what}: updated, and it answers as ${version} (${JSON.stringify(r)})`);
  await sleep(2000);
  const b = butlers();
  say(JSON.stringify(b));
  need(registered() === version && b.length === 1 && /--engine/.test(b[0].line), `${what}: one File Butler, started for the window`);
  const w = see(b[0].id);
  say(w.join('\n      '));
  need(w.some((l) => /^hidden Tauri Window/.test(l)) && !w.some((l) => /^SHOWN Tauri Window/.test(l)), `${what}: near the clock, without a window`);
  need(!existsSync(join(tmpdir(), `Fenix-File-Butler-${version}-setup.exe`)), `${what}: the installer is cleared away`);
}

for (const v of olds) {
  const connect = v.split('.').map(Number)[1] >= 9;
  await older(v);
  let t = Date.now();
  await isNew(await open({ wanted: at('new.exe'), connect }), `from ${v}`);
  say(`from ${v}: ${Math.round((Date.now() - t) / 1000)} s`);
  const again = await open({ wanted: at('new.exe') });
  need(again.how === 'current' && again.state === 'ready', 'opened again: nothing to do');

  await older(v);
  const was = butlers()[0].id;
  for (const n of ['gone.exe', 'broken.exe']) {
    const r = await open({ wanted: at(n), connect });
    need(r.how === 'offline' && butlers().length === 1 && butlers()[0].id === was && registered() === v, `${n}: not installed, and ${v} goes on running`);
    need(connect ? r.state === 'ready' : r.state === 'old', `${n}: the window works with ${v} as far as it can`);
  }
  need(await open({ wanted: at('new.exe'), connect }, true) === null, 'the window was closed in the middle');
  await isNew(await open({ wanted: at('new.exe') }), `from ${v}, closed in the middle and opened again`).catch((e) => need(false, e.message));
}
await clean();
need((await open({ wanted: at('new.exe') })).how === 'missing' && !registered(), 'a PC without File Butler: nothing is installed unasked');
await isNew(await open({ wanted: at('new.exe'), install: true }), 'installed when asked');
await clean();
writeFileSync(join(work, 'done'), '');
say('all well');
process.exit(0);
