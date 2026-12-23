/* Fenix is one program in two parts: this window, which the Claude app keeps up to date, and File Butler, the part
 * near the clock (ADR-0020). Every published window names the File Butler that belongs to it (BUILD.engine, stamped
 * by scripts/release.mjs), and this brings that one onto the computer when the window opens: fetch the installer,
 * check that it is byte for byte the one that was released, run it without a window, wait until the new File Butler
 * says that it is there. Nothing older is ever put back, and nothing is installed on a computer without it unless
 * asked. Windows only: that is where the installer runs. */
import { compareVersions } from '../core/connect.mjs';

const NAME = 'Shull File Butler', PROGRAM = 'file-butler.exe';
const KEY = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${NAME}`;
/** Longest an update may take once the installer runs. */
const PATIENCE = 5 * 60_000;

/** Is this what release.mjs stamps? Anything else is never fetched or run. */
export const known = (e) => !!e && /^\d+\.\d+\.\d+$/.test(e.version) && /^https:\/\/[\w./-]+\.exe$/.test(e.url) && /^[0-9a-f]{64}$/.test(e.sha256);

/**
 * @param {object} o
 * @param {object} o.sys      files and commands (host.mjs)
 * @param {{version: string, url: string, sha256: string}} o.wanted
 * @param {() => Promise<object|null>} o.about  bridge.json: what the File Butler that last started says about itself
 */
export function makeUpdate({ sys, wanted, about, wait = (ms) => new Promise((r) => setTimeout(r, ms)), clock = Date.now }) {
  const run = async (command, timeout = 30_000) => {
    try { const r = await sys.exec(command, { timeout }); return { ok: r.code === 0, out: `${r.stdout ?? ''}\n${r.stderr ?? ''}` }; } catch (e) { return { ok: false, out: String(e?.message ?? e) }; }
  };
  const quoted = (s) => `'${s.replace(/'/g, "''")}'`;
  const powershell = (script, timeout) => run(`powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "${script}"`, timeout);
  const enough = (v) => { const c = compareVersions(v, wanted.version); return c !== null && c >= 0; };
  const setupName = `Fenix-File-Butler-${wanted.version}-setup.exe`;

  /** The File Butler on this computer, or null. One that has run says so itself; the rest is what Windows was told. */
  async function installed() {
    const a = await about();
    const there = async (p) => !!p && !!(await sys.exists(p).catch(() => false));
    if (enough(a?.version) && await there(a.program)) return { version: a.version, program: a.program, told: true };
    const { out } = await run(`reg query "${KEY}"`);
    const said = (name) => out.match(new RegExp(`^\\s*${name}\\s+REG_SZ\\s+(.+?)\\s*$`, 'm'))?.[1].replace(/"/g, '');
    const folder = said('InstallLocation');
    for (const p of [folder && sys.join(folder, PROGRAM), a?.program, sys.join(sys.home, 'AppData', 'Local', NAME, PROGRAM)]) {
      if (await there(p)) return { version: said('DisplayVersion') ?? a?.version ?? null, program: p, told: false };
    }
    return null;
  }

  /** Byte for byte the installer that was released. When that can't be told, it isn't. */
  async function right(p) {
    if (!(await sys.exists(p).catch(() => false))) return false;
    const hash = (s) => s.split(/\r?\n/).map((l) => l.replace(/\s/g, '').toLowerCase()).find((l) => /^[0-9a-f]{64}$/.test(l));
    const h = hash((await run(`certutil -hashfile "${p}" SHA256`, 60_000)).out) ?? hash((await powershell(`(Get-FileHash -LiteralPath ${quoted(p)} -Algorithm SHA256).Hash`, 60_000)).out);
    return h === wanted.sha256;
  }
  async function fetched(p) {
    if (await right(p)) return true;
    const part = `${p}.${Math.floor(clock()).toString(36)}.part`;
    // A connection that is lost is given up; a slow one that goes on isn't, up to ten minutes.
    const ways = [
      () => run(`curl.exe -fsSL --ssl-revoke-best-effort --connect-timeout 15 --speed-limit 1000 --speed-time 30 -o "${part}" "${wanted.url}"`, 600_000),
      () => powershell(`$ProgressPreference = 'SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -TimeoutSec 20 -Uri ${quoted(wanted.url)} -OutFile ${quoted(part)}`, 600_000),
    ];
    try {
      for (const way of ways) {
        await way();
        if (await right(part)) { await sys.remove(p); await sys.rename(part, p); return true; }
      }
    } finally { await sys.remove(part).catch(() => {}); }
    return false;
  }

  const running = async () => (await run(`tasklist /FI "IMAGENAME eq ${setupName}" /NH /FO CSV`)).out.toLowerCase().includes(setupName.toLowerCase());
  /** Started by Windows, not by this page: what a page starts ends when the page does. */
  async function start(program, args) {
    if ((await powershell(`Start-Process -FilePath ${quoted(program)} -ArgumentList ${quoted(args)}`)).ok) return;
    run(`start "" "${program}" ${args}`, PATIENCE); // may answer only once the program ends
  }

  /** Wait for a File Butler that started since `was` and is new enough. `gone`: nothing is going to bring it any more. */
  async function up(was, limit, gone = async () => false) {
    const from = clock();
    for (let i = 1; clock() - from < limit; i++) {
      await wait(1000);
      const a = await about();
      if (a?.startedAt && a.startedAt !== was && enough(a.version)) return true;
      if (i % 3 === 0 && await gone()) return false;
    }
    return false;
  }

  return {
    installed,
    enough,
    /**
     * Bring it up to date. `begin` is called once something is really going to be done.
     * @returns {Promise<'current'|'missing'|'updated'|'offline'|'failed'>}
     */
    async bring({ install = false, begin = () => {} } = {}) {
      const was = (await about())?.startedAt;
      const have = await installed();
      if (have?.told) return 'current';
      if (!have && !install) return 'missing';
      begin();
      const setup = sys.join(await sys.tmpdir(), setupName);
      let now = have;
      if (!enough(have?.version)) {
        // It goes on by itself when this page is closed or loaded again in the middle: then it is only waited for.
        if (!(await running())) {
          if (!(await fetched(setup))) return 'offline';
          await start(setup, have ? '/S /UPDATE /R /ARGS --engine' : '/S /NS /R /ARGS --engine');
        }
        let quiet = 0;
        const gone = async () => (quiet = (await running()) ? 0 : quiet + 1) >= 3;
        const done = await up(was, PATIENCE, gone);
        if (!(await running())) await sys.remove(setup).catch(() => {});
        if (done) return 'updated';
        now = await installed();
      }
      // It is on the computer and hasn't started, or the installer gave up and closed the one before.
      if (now) await start(now.program, now.version && compareVersions(now.version, '0.9.0') >= 0 ? '--engine' : '--minimized');
      return enough(now?.version) && await up(was, 60_000) ? 'updated' : 'failed';
    },
  };
}
