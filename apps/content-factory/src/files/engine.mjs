/* File Butler, reached from this window (docs/architecture/ONE_APP_PLAN.md, stage 1). File Butler runs by itself
 * near the clock and does all the work on files; this starts `file-butler.exe --bridge` and passes requests to it,
 * one line of JSON each (crates/engine-link). File Butler leaves bridge.json in its data folder, which says where
 * the program is and what it speaks, so nothing is run to find that out. */

import { APP } from '../core/name.mjs';
/** What this window speaks. File Butler raises its number when an older window could no longer use it. */
export const PROTOCOL = 1;
/** The first File Butler that answers. */
export const FIRST_VERSION = '0.9.0';

const WORDS = {
  off: ['Not open yet', ''],
  missing: ["File Butler isn't on this computer", 'It saves what you make into SHULL Science. One press installs it.'],
  old: ['File Butler needs an update', APP + " does that by itself when it opens, and it didn't work this time. Check the internet connection, then try again."],
  newer: [APP + ' needs an update', "This File Butler is newer than this window. Close this window and open it again: it updates itself."],
  starting: ['Starting File Butler…', ''],
  ready: ['Connected', ''],
  updating: [APP + ' is updating…', 'Nothing to press: your files are back in a moment.'],
  closed: ['File Butler is closed', "Nothing is saved while it is closed."],
  failed: ["File Butler didn't answer", 'Try again. If it keeps happening, restart the computer.'],
};

/**
 * @param {object} o
 * @param {object} o.sys   files (host.mjs)
 * @param {(program: string, args: string[]) => object} o.spawn  starts a program and gives its input and output
 * @param {() => Promise<string|null>} o.dataDir  File Butler's data folder, or null when there is none
 * @param {(ms: number) => Promise<void>} [o.wait]
 */
export function makeEngine({ sys, spawn, dataDir, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let state = 'off', detail = '', version = null, line = null, opening = null, peek = null, last = 0, updating = false, looking = false, tried, held = null, decided = null;
  const waiting = new Map(), hearing = new Set(), watching = new Set();

  const set = (s, why = '') => {
    if (s === state && why === detail) return;
    state = s; detail = why;
    for (const f of watching) f(status());
  };
  const status = () => ({ state, version, title: WORDS[state][0], text: WORDS[state][1], detail });

  /** What File Butler says about itself, or null. */
  async function about() {
    const dir = await dataDir();
    if (!dir) return null;
    try { return JSON.parse(await sys.readText(sys.join(dir, 'bridge.json'))); } catch { return null; }
  }

  function receive(m) {
    if (m.event) {
      if (m.event === 'update-progress') updating = true;
      for (const f of hearing) f(m.event, m.payload);
      return;
    }
    const w = waiting.get(m.id);
    if (!w) return;
    if ('progress' in m) return void w.progress?.(m.progress);
    waiting.delete(m.id);
    if ('err' in m) w.no(m.err); else w.ok(m.ok);
  }

  /** Start the bridge. Resolves once File Butler answers, or with the reason that it didn't. */
  function join(program, args) {
    return new Promise((done) => {
      const c = spawn(program, args);
      let rest = '', said = '', over = false;
      const me = { send: (m) => c.stdin.write(`${JSON.stringify(m)}\n`), stop: () => c.kill().catch(() => {}) };
      const ended = (why) => {
        if (over) return;
        over = true;
        done({ ok: false, why: said.trim() || why });
        if (line === me) lost();
      };
      c.stdout.on('data', (d) => {
        rest += d;
        const lines = rest.split('\n');
        rest = lines.pop();
        for (const l of lines) if (l.trim()) { try { receive(JSON.parse(l)); } catch (e) { console.error('File Butler:', e); } }
      });
      c.stderr.on('data', (d) => { said = (said + d).slice(-500); });
      c.on('error', (e) => ended(e.message));
      c.on('close', (code) => ended(`it ended (${code ?? 'stopped'})`));
      c.on('exit', (code) => setTimeout(() => ended(`it ended (${code ?? 'stopped'})`), 200));
      ask(me, 'hello').then((h) => { if (!over) done({ ok: true, me, hello: h }); }, (e) => ended(String(e)));
    });
  }

  function ask(to, cmd, args = {}, progress) {
    return new Promise((ok, no) => {
      const id = ++last;
      waiting.set(id, { ok, no, progress });
      Promise.resolve(to.send({ id, cmd, args })).catch((e) => { if (waiting.delete(id)) no(e.message ?? String(e)); });
    });
  }

  /** The line to File Butler is gone: say so to whoever waits, and look for it for a while without starting it. */
  function lost() {
    line = null;
    const update = updating;
    for (const w of waiting.values()) w.no(update ? APP + ' is updating.' : 'File Butler closed before it answered.');
    waiting.clear();
    opening = (update ? afterUpdate() : comesBack()).finally(() => { opening = null; });
  }

  async function comesBack() {
    set('starting');
    for (let i = 0; i < 5; i++) {
      await wait(1000);
      if (await connect([])) return true;
    }
    set('closed');
    return false;
  }

  /** The installer replaces the program, so nothing is run until the new File Butler has said that it is there. */
  async function afterUpdate() {
    set('updating');
    const was = (await about())?.startedAt;
    updating = false;
    for (let i = 0; i < 150; i++) {
      await wait(2000);
      const now = await about();
      if (now && now.startedAt !== was) return connect([]).then((ok) => ok || comesBack());
    }
    set('closed');
    return false;
  }

  /** There is no File Butler here that this window can use. One that is being installed or updated, or that starts for
   *  the first time, says so only once it is up: look for that for an hour, and run nothing until then. */
  async function keepLooking() {
    if (looking) return;
    looking = true;
    for (let i = 0; i < 1200 && !line; i++) {
      await wait(3000);
      const now = await about();
      if (now?.startedAt && now.startedAt !== tried) await api.open();
    }
    looking = false;
  }

  async function connect(args) {
    const a = await about();
    tried = a?.startedAt;
    if (!a?.program) { set(await dataDir() ? 'old' : 'missing'); return false; }
    if (a.protocol !== PROTOCOL) { set(a.protocol > PROTOCOL ? 'newer' : 'old'); return false; }
    if (!(await sys.exists(a.program))) { set('missing'); return false; }
    const r = await join(a.program, ['--bridge', ...args]);
    if (!r.ok) { detail = r.why; return false; }
    if (r.hello?.protocol !== PROTOCOL) { r.me.stop(); set(r.hello?.protocol > PROTOCOL ? 'newer' : 'old'); return false; }
    line = r.me; version = r.hello.version;
    set('ready');
    return true;
  }

  const api = {
    status,
    about,
    /** Before File Butler is asked anything: `work` brings it up to date when it has to (update.mjs), and calls the
     *  function it is given once it really starts on that. Until it is done, everything else here waits. */
    prepare(work) {
      if (held) return held;
      let decide;
      decided = new Promise((r) => { decide = r; });
      const begin = () => {
        const old = line;
        line = null; // its end is no surprise
        for (const w of waiting.values()) w.no(APP + ' is updating.');
        waiting.clear();
        old?.stop();
        set('updating');
        decide(true);
      };
      return (held = (async () => {
        try { return await work(begin); } finally { held = null; decide(false); if (state === 'updating') set('off'); }
      })());
    },
    /** A File Butler this window can work with is on this computer. Runs nothing. */
    async here() {
      if (line || (held && await decided)) return true;
      const a = await about().catch(() => null);
      return !!a?.program && a.protocol === PROTOCOL && sys.exists(a.program);
    },
    /** Connect, and start File Butler if it isn't running. Safe to call again and again. */
    open() {
      if (held) return held.then(() => api.open(), () => api.open());
      if (line) return Promise.resolve(true);
      if (peek) return peek.then((ok) => ok || api.open()); // a look starts nothing
      return (opening ??= (async () => {
        set('starting');
        const ok = await connect(['--start']);
        if (!ok && state === 'starting') set('failed', detail);
        if (state === 'old' || state === 'missing') keepLooking();
        return ok;
      })().finally(() => { opening = null; }));
    },
    /** Connect only if File Butler is running already, without a word when it isn't. */
    look() {
      if (held) return held.then(() => api.look(), () => api.look());
      if (line || opening || peek || state !== 'off') return Promise.resolve(!!line);
      return (peek = connect([]).then((ok) => { if (!ok) set('off'); return ok; }).finally(() => { peek = null; }));
    },
    /** One request. `progress` hears about it until the answer comes. */
    ask: (cmd, args, progress) => (line ? ask(line, cmd, args, progress) : Promise.reject(status().title)),
    onEvent(f) { hearing.add(f); return () => hearing.delete(f); },
    onStatus(f) { watching.add(f); return () => watching.delete(f); },
  };
  return api;
}
