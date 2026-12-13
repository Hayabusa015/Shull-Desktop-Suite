/* A `sys` over Node's own fs and child_process, for tests (the app's comes from host.mjs). */
import { promises as fs, existsSync } from 'node:fs';
import { exec as execCb } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** The WorkWork checkout tests read: WORKWORK_DIR, CI's .workwork, or a clone beside the suite. */
export function workworkDir() {
  const c = [process.env.WORKWORK_DIR, resolve(here, '../../../.workwork'), resolve(here, '../../../../WorkWork')].filter(Boolean);
  return c.find((d) => existsSync(join(d, 'app/curriculum.mjs'))) ?? null;
}

export function nodeSys({ home, platform = 'linux', fake = {} } = {}) {
  return {
    platform, home, sep: '/',
    join: (...p) => join(...p.filter(Boolean)),
    dirname,
    exists: async (p) => existsSync(p),
    readText: (p) => fs.readFile(p, 'utf8'),
    readBase64: (p) => fs.readFile(p, 'base64'),
    writeText: (p, t) => fs.writeFile(p, t, 'utf8'),
    writeBytes: (p, b) => fs.writeFile(p, b),
    rename: (a, b) => fs.rename(a, b),
    copy: (a, b) => fs.copyFile(a, b),
    readdir: (p) => fs.readdir(p),
    mkdir: (p) => fs.mkdir(p, { recursive: true }),
    exec: (cmd, opts = {}) => {
      for (const [re, r] of Object.entries(fake)) if (new RegExp(re).test(cmd)) return Promise.resolve({ stdout: '', stderr: '', code: 0, ...r });
      return new Promise((ok) => execCb(cmd, { cwd: opts.cwd, timeout: opts.timeout ?? 20000 }, (e, stdout, stderr) => ok({ stdout, stderr, code: e ? (e.code ?? 1) : 0 })));
    },
  };
}

export const dataUrl = (code) => `data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`;
