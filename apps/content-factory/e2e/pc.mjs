/* A whole PC for the end-to-end tests: a home folder, the real File Butler program, and the window in Chromium with
 * real files and real programs behind it. Three things are stand-ins: Claude Code (test/fixtures/fake-claude.mjs),
 * the Claude desktop app's `desktop` API (over Node, below), and Google Drive for desktop (a folder that can be
 * closed and opened).
 *
 *   FILE_BUTLER   the program to test (target/debug/file-butler, or the installed file-butler.exe)
 *   WORKWORK_DIR  a WorkWork checkout; the PC gets a clone of it
 *
 * On Linux every PC has its own home, desktop session and temp folder, so two can run side by side. On Windows the
 * program uses the signed-in user's own folders, so there it runs only on a throwaway machine (CI). */
import { spawn, exec as execCb, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { promises as fs, existsSync, readFileSync, mkdirSync, writeFileSync, readdirSync, statSync, renameSync, symlinkSync, unlinkSync, chmodSync, lstatSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeEngine } from '../src/files/engine.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const win = process.platform === 'win32';
export const PROGRAM = process.env.FILE_BUTLER ?? join(root, 'target', 'debug', win ? 'file-butler.exe' : 'file-butler');
const TYPES = { woff2: 'font/woff2', svg: 'image/svg+xml', html: 'text/html', css: 'text/css', mjs: 'text/javascript' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

/** Wait until `f` gives something, and say what was waited for when it never does. */
export async function until(what, f, ms = 30000, every = 100) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try { last = await f(); } catch (e) { last = undefined; if (Date.now() > end) throw new Error(`${what}: ${e?.message ?? e}`); }
    if (last) return last;
    if (Date.now() > end) throw new Error(`Waited ${ms / 1000} s for: ${what}`);
    await sleep(every);
  }
}

/** Every file below a folder, by its path from there with forward slashes. */
export function files(dir, { hidden = false } = {}) {
  const out = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (!hidden && e.name.startsWith('.')) continue; const p = join(d, e.name); if (e.isDirectory()) walk(p); else out.push(relative(dir, p).split(sep).join('/')); } };
  if (existsSync(dir)) walk(dir);
  return out.sort();
}

/** Google Drive for desktop, as far as a program can see it: `My Drive` on this PC, there or not. */
export class Drive {
  /** `store`: the folder that holds what is in Google Drive. Two PCs on one store are always up to date. */
  constructor(store) { this.store = store; this.links = new Set(); mkdirSync(store, { recursive: true }); }
  plug(at) { mkdirSync(dirname(at), { recursive: true }); this.links.add(at); this.open(at); }
  open(at) { if (existsSync(`${this.store} (closed)`)) renameSync(`${this.store} (closed)`, this.store); if (!existsSync(at)) { try { lstatSync(at); unlinkSync(at); } catch { /* nothing there */ } symlinkSync(this.store, at, win ? 'junction' : 'dir'); } }
  /** File Butler keeps the folder's real path, so on the only PC that has it the folder itself goes, as G: does. */
  close(at) { unlinkSync(at); if (this.links.size === 1) renameSync(this.store, `${this.store} (closed)`); }
}

/** The page exactly as it is published (publish.json), on a local address. */
export async function servePage() {
  const map = JSON.parse(readFileSync(join(here, '../publish.json'), 'utf8')).files;
  const server = createServer((req, res) => {
    const want = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1)) || 'index.html';
    const f = map.find((m) => m.as === want);
    if (!f) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[want.split('.').pop()] ?? 'text/plain' }).end(readFileSync(join(root, f.path)));
  });
  await new Promise((ok) => server.listen(0, ok));
  return { url: `http://localhost:${server.address().port}/`, close: () => { server.closeAllConnections?.(); server.close(); } };
}
export const launchBrowser = () => createRequire(import.meta.url)('playwright').chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});

export class PC {
  /** @param {{name: string, base: string, drive?: Drive, workwork?: string, url: string, browser: object}} o */
  constructor(o) {
    Object.assign(this, o);
    if (win && !process.env.CI) throw new Error("On Windows this uses the signed-in user's own File Butler folders, so it only runs on a throwaway machine.");
    this.home = win ? homedir() : join(this.base, this.name);
    this.data = win ? join(this.home, 'AppData', 'Roaming', 'org.shull.filebutler') : join(this.home, '.local', 'share', 'org.shull.filebutler');
    this.settings = win ? join(this.home, 'AppData', 'Roaming', 'Shull Content Factory') : join(this.home, '.config', 'shull-content-factory');
    this.shull = join(this.home, 'Documents', 'Shull');
    this.outbox = join(this.shull, 'Content Factory Outbox');
    this.workwork = join(this.shull, 'WorkWork');
    this.temp = win ? tmpdir() : join(this.home, 'tmp');
    this.myDrive = join(this.home, 'My Drive');
    this.science = join(this.myDrive, 'SHULL Science');
    this.kids = new Set();
    this.pages = [];
    for (const d of [this.home, this.temp, this.shull, this.settings]) mkdirSync(d, { recursive: true });
    this.env = win ? process.env : {
      ...process.env, HOME: this.home, XDG_DATA_HOME: join(this.home, '.local', 'share'), XDG_CONFIG_HOME: join(this.home, '.config'), XDG_CACHE_HOME: join(this.home, '.cache'), TMPDIR: this.temp,
      WEBKIT_DISABLE_COMPOSITING_MODE: '1', LIBGL_ALWAYS_SOFTWARE: '1', GIO_USE_VFS: 'local', GTK_USE_PORTAL: '0',
    };
  }

  /** WorkWork, the outbox and the settings of a PC that has been set up; Google Drive when there is one. */
  async prepare({ setUp = true } = {}) {
    if (this.drive) this.drive.plug(this.myDrive);
    mkdirSync(join(this.home, 'Downloads'), { recursive: true });
    if (!win) {
      mkdirSync(this.env.XDG_CONFIG_HOME, { recursive: true });
      writeFileSync(join(this.env.XDG_CONFIG_HOME, 'user-dirs.dirs'), 'XDG_DOWNLOAD_DIR="$HOME/Downloads"\n');
      const bus = this.start('dbus-daemon', ['--session', '--nofork', '--print-address']);
      this.env.DBUS_SESSION_BUS_ADDRESS = await new Promise((ok, no) => { bus.stdout.once('data', (d) => ok(String(d).trim())); bus.once('error', no); });
    }
    if (this.from && !existsSync(this.workwork)) execFileSync('git', ['clone', '-q', this.from, this.workwork], { env: this.env });
    if (setUp) {
      mkdirSync(this.outbox, { recursive: true });
      this.claude = join(this.shull, win ? 'claude.cmd' : 'claude');
      const fake = join(here, '../test/fixtures/fake-claude.mjs');
      writeFileSync(this.claude, win ? `@"${process.execPath}" "${fake}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`);
      if (!win) chmodSync(this.claude, 0o755);
      writeFileSync(join(this.settings, 'settings.json'), JSON.stringify({ workwork: this.workwork, outbox: this.outbox, claude: this.claude, setupDone: true }));
    }
    return this;
  }
  start(program, args = [], opts = {}) {
    const c = spawn(program, args, { env: this.env, cwd: this.home, windowsHide: true, ...opts });
    this.kids.add(c);
    c.on('exit', () => this.kids.delete(c));
    c.on('error', () => this.kids.delete(c));
    return c;
  }

  /* ---------- File Butler ---------- */
  /** Its first start, as after installing or signing in to Windows. */
  async startButler() {
    const c = this.start(PROGRAM, ['--minimized'], { stdio: 'ignore', detached: !win });
    c.unref();
    await until('File Butler starts', () => existsSync(join(this.data, 'bridge.json')) && this.butlers().length, 60000);
    return this;
  }
  /** The running File Butlers of this PC (not the bridges to them). */
  butlers() {
    if (win) {
      const out = execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='file-butler.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: 'utf8' });
      return out.split(/\r?\n/).filter((l) => l.trim() && !/--bridge|--start-engine/.test(l)).map((l) => Number(l.trim().split(' ')[0]));
    }
    return readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => {
      try {
        const cmd = readFileSync(`/proc/${p}/cmdline`, 'utf8').split('\0');
        return cmd[0].endsWith('file-butler') && !cmd.includes('--bridge') && !cmd.includes('--start-engine') && readFileSync(`/proc/${p}/environ`, 'utf8').split('\0').includes(`HOME=${this.home}`);
      } catch { return false; }
    }).map(Number);
  }
  /** As a power cut or Task Manager would: no goodbye. */
  async killButler() {
    for (const p of this.butlers()) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }
    await until('File Butler is gone', () => !this.butlers().length, 10000);
  }
  /** Ask File Butler something directly, for the checks: over a bridge of its own, starting nothing. */
  async ask(cmd, args = {}) {
    this.line ??= makeEngine({
      sys: { join, exists: async (p) => existsSync(p), readText: (p) => fs.readFile(p, 'utf8') },
      dataDir: async () => (existsSync(this.data) ? this.data : null),
      spawn: (program, a) => {
        const c = this.start(program, a.filter((x) => x !== '--start'));
        c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8'); c.stdin.on('error', () => {});
        return { stdout: c.stdout, stderr: c.stderr, on: (e, f) => c.on(e, f), kill: async () => c.kill(), stdin: { write: async (d) => c.stdin.write(d) } };
      },
    });
    if (this.line.status().state !== 'ready') await until('File Butler answers', () => this.line.open(), 60000);
    return this.line.ask(cmd, args);
  }

  /* ---------- the window ---------- */
  /** `exec(line)`: answers a command in place of this computer (null: it runs). `windows`: the page is told that it is
   * on Windows, with C:\\Users\\T standing for this PC's home folder. */
  async openWindow({ viewport = { width: 1360, height: 860 }, scale = 1, theme = 'dark', claude = {}, exec = null, windows = false } = {}) {
    const real = windows ? (p) => (typeof p === 'string' ? p.replace(/C:\\Users\\T([^"'\r\n]*)/g, (_, rest) => this.home + rest.replace(/\\/g, '/')) : p) : (p) => p;
    const page = await this.browser.newPage({ viewport, colorScheme: theme, deviceScaleFactor: scale });
    const pc = this, procs = new Map(), errors = [];
    this.pages.push(page);
    page.on('pageerror', (e) => errors.push(String(e?.stack ?? e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); if (process.env.DEBUG_CF) console.log('[page]', m.type(), m.text().slice(0, 300)); });
    const tell = (id, kind, x) => page.evaluate(([i, k, v]) => window.__proc.tell(i, k, v), [id, kind, x]).catch(() => {});
    const run = (id, c) => {
      procs.set(id, c);
      let chain = Promise.resolve(); // in order: evaluate calls can overtake one another
      const say = (kind, x) => { chain = chain.then(() => tell(id, kind, x)); };
      c.stdout?.setEncoding('utf8'); c.stderr?.setEncoding('utf8');
      c.stdout?.on('data', (d) => say('out', d)); c.stderr?.on('data', (d) => say('err', d));
      c.stdin?.on('error', () => {});
      c.on('error', (e) => say('error', String(e?.message ?? e)));
      c.on('close', (code, signal) => { procs.delete(id); say('close', [code, signal]); });
    };
    await page.exposeFunction('__node', async (op, a, b) => {
      if (op === 'exec') { const said = await exec?.(a); if (said) return { stdout: '', stderr: '', code: 0, signal: null, truncated: false, ...said }; }
      a = real(a);
      if (op === 'rename' || op === 'copy') b = real(b);
      if (b?.cwd) b = { ...b, cwd: real(b.cwd) };
      if (b?.program) b = { ...b, program: real(b.program) };
      switch (op) {
        case 'exists': return existsSync(a);
        case 'read': return fs.readFile(a, b === 'base64' ? 'base64' : 'utf8');
        case 'write': return fs.writeFile(a, b, 'utf8');
        case 'bytes': return fs.writeFile(a, Buffer.from(b, 'base64'));
        case 'rename': return fs.rename(a, b);
        case 'copy': return fs.copyFile(a, b);
        case 'rm': return fs.rm(a, b ?? {});
        case 'readdir': return (await fs.readdir(a, { withFileTypes: true })).map((d) => ({ name: d.name, isFile: d.isFile(), isDirectory: d.isDirectory(), isSymbolicLink: d.isSymbolicLink() }));
        case 'mkdir': await fs.mkdir(a, { recursive: true }); return null;
        case 'exec': {
          // The stand-in Claude Code uses no template of WorkWork's, so the answer to that one check is a stand-in too.
          if (a.includes('check_factory_template')) return { stdout: 'Template check passed', stderr: '', code: 0, signal: null, truncated: false };
          return new Promise((ok) => execCb(a, { cwd: b?.cwd, timeout: b?.timeout ?? 20000, env: pc.env, windowsHide: true, maxBuffer: 1 << 26 }, (e, stdout, stderr) => ok({ stdout, stderr, code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, signal: null, truncated: false })));
        }
        case 'spawn': run(a, pc.start(b.program, b.args)); return null;
        // The terminal: a login shell that is given one line to run. What is typed after it goes to that program.
        case 'pty': procs.set(a, { line: '', cwd: b.cwd }); return null;
        case 'write-in': {
          const c = procs.get(a);
          if (!c) return null;
          if ('line' in c) {
            c.line += b;
            const end = c.line.indexOf('\r');
            if (end < 0) return null;
            const env = { ...pc.env, ...claude };
            run(a, win ? pc.start('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', c.line.slice(0, end)], { cwd: c.cwd, env }) : pc.start('sh', ['-c', c.line.slice(0, end)], { cwd: c.cwd, env }));
            return null;
          }
          c.stdin.write(b.replace(/\r/g, '\n'));
          return null;
        }
        case 'kill': { const c = procs.get(a); if (c?.pid) { if (win) { try { execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } } else c.kill('SIGKILL'); } return null; }
      }
      throw new Error(`ENOSYS: ${op}`);
    });
    await page.addInitScript(({ home, temp, platform, name }) => {
      if (window.parent !== window) return; // File Butler's screens have no desktop API of their own
      const n = (...a) => window.__node(...a), hear = new Map();
      window.__proc = { tell: (id, kind, x) => { const h = hear.get(id); if (h) h(kind, x); }, spawned: [] };
      const on = () => { const l = { out: [], err: [], close: [], exit: [], error: [], data: [] }; return l; };
      const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
      const seen = window.__seen = { told: [], opened: [], shown: [], badge: '' };
      const desktop = {
        install: { state: async () => 'installed' },
        permissions: { state: async () => 'granted', request: async () => ({ 'full-access': 'granted' }), manage: async () => {} },
        os: { platform: async () => platform, homedir: async () => home, hostname: async () => name, tmpdir: async () => temp },
        app: { dock: { setIcon: async () => ({ written: true }), setBadge: async (t) => { seen.badge = t; return true; } } },
        window: { setOptions: async () => ({ applied: 'now' }), hide: async () => {}, show: async () => {} },
        notification: { show: async ({ body }) => { seen.told.push(body); } },
        tray: { set: async (o) => { seen.tray = o; return true; } },
        shell: { openPath: async (p) => { seen.opened.push(p); }, showItemInFolder: async (p) => { seen.shown.push(p); } },
        fs: {
          exists: (p) => n('exists', p), readFile: (p, enc) => n('read', p, enc), rename: (a, b) => n('rename', a, b), copyFile: (a, b) => n('copy', a, b),
          writeFile: (p, t) => (typeof t === 'string' ? n('write', p, t) : n('bytes', p, b64(new Uint8Array(t)))),
          readdir: (p) => n('readdir', p), mkdir: (p) => n('mkdir', p), rm: (p, o) => n('rm', p, o),
        },
        childProcess: {
          exec: (c, o) => n('exec', c, o),
          spawn: (program, args) => {
            const id = crypto.randomUUID(), l = on();
            window.__proc.spawned.push(args.join(' '));
            hear.set(id, (kind, x) => { if (kind === 'out') l.out.forEach((f) => f(x)); else if (kind === 'err') l.err.forEach((f) => f(x)); else if (kind === 'error') l.error.forEach((f) => f(new Error(x))); else { l.exit.forEach((f) => f(...x)); l.close.forEach((f) => f(...x)); } });
            n('spawn', id, { program, args });
            return { pid: Promise.resolve(1), stdout: { on: (_, f) => l.out.push(f) }, stderr: { on: (_, f) => l.err.push(f) }, on: (e, f) => l[e].push(f), kill: () => n('kill', id), stdin: { write: (d) => n('write-in', id, d), end: async () => {} } };
          },
        },
        pty: {
          spawn(file, args, opts) {
            const id = crypto.randomUUID(), l = on();
            hear.set(id, (kind, x) => { if (kind === 'out' || kind === 'err') l.data.forEach((f) => f(x.replace(/\n/g, '\r\n'))); else if (kind === 'error') l.error.forEach((f) => f(new Error(x))); else l.exit.forEach((f) => f({ exitCode: x[0] ?? 1 })); });
            const ready = n('pty', id, { cwd: opts?.cwd });
            return { pid: Promise.resolve(1), onData: (f) => l.data.push(f), onExit: (f) => l.exit.push(f), onError: (f) => l.error.push(f), write: async (d) => { await ready; return n('write-in', id, d); }, resize: async () => {}, kill: () => n('kill', id) };
          },
        },
      };
      window.claude = { use: async (what) => (what === 'desktop' ? desktop : null) };
    }, { home: windows ? 'C:\\Users\\T' : this.home, temp: windows ? 'C:\\Users\\T\\tmp' : this.temp, platform: windows ? 'win32' : process.platform, name: this.name });
    // What the page loads from jsdelivr in the app comes from the same pinned versions in node_modules here.
    for (const [pattern, folder] of [[/cdn\.jsdelivr\.net\/npm\/pdfjs-dist@[^/]+\//, 'pdfjs-dist'], [/cdn\.jsdelivr\.net\/npm\/@xterm\//, '@xterm']]) {
      await page.route(pattern, (r) => {
        const path = new URL(r.request().url()).pathname, m = folder === '@xterm' ? path.match(/@xterm\/([a-z-]+)@[^/]+\/(.+)$/) : path.match(/pdfjs-dist(@)[^/]+\/(.+)$/);
        const file = join(here, '../node_modules', folder, ...(folder === '@xterm' ? [m[1]] : []), m[2]);
        r.fulfill({ contentType: file.endsWith('js') ? 'text/javascript' : 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body: readFileSync(file) }).catch(() => {});
      });
    }
    page.setDefaultTimeout(15000);
    await page.goto(this.url);
    return { page, errors, screens: page.frameLocator('iframe[name="shull-files"]') };
  }

  /** Everything this PC started ends; its folders stay for a look. */
  async off() {
    for (const p of this.pages) await p.close().catch(() => {});
    await this.killButler().catch(() => {});
    for (const c of this.kids) c.kill('SIGKILL');
  }

  /* ---------- what is on it ---------- */
  jobs() { return existsSync(this.outbox) ? readdirSync(this.outbox).filter((n) => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(n)).sort() : []; }
  json(jobId, name) { try { return JSON.parse(readFileSync(join(this.outbox, jobId, name), 'utf8')); } catch { return null; } }
  documents() { return files(this.science); }
  size(p) { return statSync(p).size; }
}
