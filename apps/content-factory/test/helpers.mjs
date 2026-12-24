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
    remove: (p) => fs.rm(p, { force: true }),
    readdir: (p) => fs.readdir(p),
    mkdir: (p) => fs.mkdir(p, { recursive: true }),
    exec: (cmd, opts = {}) => {
      for (const [re, r] of Object.entries(fake)) if (new RegExp(re).test(cmd)) return Promise.resolve({ stdout: '', stderr: '', code: 0, ...r });
      return new Promise((ok) => execCb(cmd, { cwd: opts.cwd, timeout: opts.timeout ?? 20000 }, (e, stdout, stderr) => ok({ stdout, stderr, code: e ? (e.code ?? 1) : 0 })));
    },
  };
}

export const dataUrl = (code) => `data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`;

/** Which place of the side menu a screen is in (src/main.mjs PLACES). On a phone every screen is a place of its own. */
const PLACE = { planner: 'plan', map: 'plan', curriculum: 'plan', create: 'make', library: 'make', queue: 'make', inbox: 'files', filerules: 'files', versions: 'files', duplicates: 'files', onehome: 'files', sync: 'files', filesettings: 'settings', backup: 'settings', rules: 'settings', activity: 'settings' };
const place = (screen) => PLACE[screen] ?? screen;
/** The menu button of a screen: its own under an open place, else its place's (a browser and a phone show places only). */
export const menu = (screen) => `:is(.screen[data-screen="${screen}"], .tab[data-place="${place(screen)}"]:not(:has(+ .screens)))`;
/** Go to a screen the way a person does: its place, then the screen. */
export async function go(page, screen) {
  const own = page.locator(`.screen[data-screen="${screen}"]`), tab = page.locator(`.tab[data-place="${place(screen)}"], .tab[data-place="${screen}"]`).last();
  if (!(await own.count())) await tab.click();
  if (await own.count()) await own.click();
}
/** Wait until the window shows a screen. */
export const at = (page, screen, opts) => page.locator(`${menu(screen)}[aria-current="page"]`).waitFor(opts);
/** What was copied. Found by pasting it, because reading the clipboard needs a permission. */
export async function pasted(page) {
  await page.evaluate(() => document.body.append(Object.assign(document.createElement('textarea'), { id: 'pasted' })));
  await page.locator('#pasted').focus();
  await page.keyboard.press('Control+v');
  return page.locator('#pasted').evaluate((t) => { t.remove(); return t.value; });
}

/** The WorkWork some tests read is the one on this computer: the window must not bring that up to date. What git would
 * say to each step of that when there is nothing new; null for any other command. */
export const nothingNew = (line) => (/^git .*(fetch origin|merge --ff-only|rebase)/.test(line) ? { stdout: 'Already up to date.' }
  : /^git .*"HEAD\.\.\.@\{u\}"/.test(line) ? { stdout: '' } : null);
