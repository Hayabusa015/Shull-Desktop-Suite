#!/usr/bin/env node
/* The installed File Butler, reached the way Content Factory reaches it (apps/content-factory/src/files/engine.mjs).
 * Run by windows.yml after the installer's smoke test, with File Butler running:
 *
 *   node scripts/bridge-smoke.mjs <File Butler's data folder> <process id of the running File Butler>
 *
 * It connects, however early in File Butler's first start that is, stops that File Butler, starts one through the
 * bridge, then ends the bridge and everything it started, as the Claude desktop app does when its window closes:
 * File Butler has to go on running. */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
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

if (win) execFileSync('taskkill', ['/PID', String(bridge.pid), '/T', '/F']); else bridge.kill('SIGKILL');
await until('starting');
while (engine.status().state === 'starting') await new Promise((r) => setTimeout(r, 50));
need(engine.status().state === 'ready', "it goes on running when the window that started it is gone");
need((await about()).startedAt === second.startedAt, 'it is still the same one');
process.exit(0);
