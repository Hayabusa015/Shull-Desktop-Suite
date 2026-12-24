/* First-run setup (plan §4): find Claude Code, get WorkWork, connect File Butler, check Python and
 * LibreOffice. Every check takes `sys` (the desktop API, wrapped in host.mjs; a fake in tests) and
 * returns { ok, detail, problem, fix } in plain words. Nothing here is written over or deleted that exists nowhere else:
 * what makes way for GitHub's version of WorkWork is the same as that, or copied first (makeWay). */
import { readIndex } from './connect.mjs';
import { checkWorkWork, WORKWORK_URL } from './workwork.mjs';
import { claudeConfigPath } from '../run/runner.mjs';

const run = async (sys, cmd, opts = {}) => {
  try {
    const r = await sys.exec(cmd, { timeout: 20000, ...opts });
    return { code: r.code, out: `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim(), stdout: r.stdout ?? '' };
  } catch (e) {
    return { code: -1, out: String(e?.message ?? e), stdout: '' };
  }
};
const firstLine = (s) => s.split(/\r?\n/).find((l) => l.trim())?.trim() ?? '';

/** Where things go by default on this computer. */
export function defaults(sys) {
  const shull = sys.join(sys.home, 'Documents', 'Shull');
  return {
    workwork: sys.join(shull, 'WorkWork'),
    outbox: sys.join(shull, 'Content Factory Outbox'),
  };
}

/** The `claude` program and its version. `path` is a location the person chose, if any. */
export async function findClaude(sys, path) {
  const candidates = [];
  if (path) candidates.push(path);
  candidates.push('claude');
  if (sys.platform === 'win32') {
    candidates.push(sys.join(sys.home, '.local', 'bin', 'claude.exe'), sys.join(sys.home, 'AppData', 'Roaming', 'npm', 'claude.cmd'));
  } else {
    candidates.push(sys.join(sys.home, '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude');
  }
  for (const c of candidates) {
    if (c !== 'claude' && !(await sys.exists(c))) continue;
    const r = await run(sys, `${quote(c)} --version`);
    const m = r.code === 0 && r.out.match(/(\d+\.\d+\.\d+)/);
    if (m) return { ok: true, path: c, version: m[1], detail: `Claude Code ${m[1]}`, problem: null };
  }
  return {
    ok: false, path: null, version: null, detail: null,
    problem: "Claude Code wasn't found.",
    fix: 'Install it from claude.com/claude-code, or choose where claude is.',
  };
}

/**
 * Bring Claude Code up to date: a new model comes with a new version of it. Only where its own installer put it, for
 * that one keeps a new version beside the last and isn't harmed when the window closes halfway. One from npm updates
 * itself while a job runs; one from a package manager is left to that.
 * @param {() => void} [begin]  called when there is something to do here
 * @returns {Promise<{how: 'updated'|'current'|'failed', claude: object}|null>} null when it isn't Fenix's to do
 */
export async function updateClaude(sys, had, begin = () => {}) {
  let method = null;
  try { method = JSON.parse((await sys.readText(claudeConfigPath(sys))).replace(/^\uFEFF/, '')).installMethod; } catch { /* unknown */ }
  if (method !== 'native') return null;
  begin();
  const r = await run(sys, `${quote(had.path)} update`, { timeout: 600000 });
  const claude = await findClaude(sys, had.path);
  return { claude, how: claude.version !== had.version ? 'updated' : r.code === 0 && /up to date/i.test(r.out) ? 'current' : 'failed' };
}

/** Python 3, for WorkWork's builders and previews. The Windows Store stub doesn't count. */
export async function findPython(sys) {
  const cmds = sys.platform === 'win32' ? ['py -3 --version', 'python --version'] : ['python3 --version', 'python --version'];
  for (const c of cmds) {
    const r = await run(sys, c);
    const m = r.code === 0 && r.out.match(/Python (3\.\d+(?:\.\d+)?)/);
    if (m) return { ok: true, command: c.split(' --')[0], version: m[1], detail: `Python ${m[1]}`, problem: null };
  }
  return { ok: false, detail: null, problem: "Python 3 wasn't found.", fix: 'Install Python 3 from python.org (tick "Add to PATH"). Claude Code can then install Ember\'s Python requirements.' };
}

/** LibreOffice, which turns Word and PowerPoint files into PDFs and page previews. */
export async function findLibreOffice(sys) {
  const paths = sys.platform === 'win32'
    ? ['C:\\Program Files\\LibreOffice\\program\\soffice.exe', 'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe']
    : sys.platform === 'darwin'
      ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice']
      : ['/usr/bin/soffice', '/usr/bin/libreoffice'];
  for (const p of paths) if (await sys.exists(p)) return { ok: true, path: p, detail: 'LibreOffice', problem: null };
  const r = await run(sys, 'soffice --version');
  if (r.code === 0 && /LibreOffice/i.test(r.out)) return { ok: true, path: 'soffice', detail: firstLine(r.out), problem: null };
  return { ok: false, detail: null, problem: "LibreOffice wasn't found.", fix: 'Install it from libreoffice.org. Without it there are no PDFs or page previews.' };
}

/** Git, which gets WorkWork and keeps it current. */
export async function findGit(sys) {
  const r = await run(sys, 'git --version');
  const m = r.code === 0 && r.out.match(/git version (\S+)/);
  if (m) return { ok: true, detail: `Git ${m[1]}`, problem: null };
  return { ok: false, detail: null, problem: "Git wasn't found.", fix: 'Install Git for Windows from git-scm.com, then check again.' };
}

/** The WorkWork clone: the chosen folder, or the default one. Says whether it can be cloned there. */
export async function findWorkWork(sys, chosen) {
  const dir = chosen || defaults(sys).workwork;
  const c = await checkWorkWork(sys, dir);
  if (c.ok) {
    const origin = await run(sys, 'git remote get-url origin', { cwd: dir });
    const fromGitHub = origin.code === 0 && /Hayabusa015\/WorkWork(\.git)?$/i.test(origin.out.trim());
    return { ok: true, dir, detail: dir, problem: null, canPull: fromGitHub };
  }
  const exists = await sys.exists(dir);
  const empty = exists && (await sys.readdir(dir)).length === 0;
  return { ok: false, dir, detail: null, problem: chosen ? c.problem : "Ember isn't on this computer yet.", canClone: !exists || empty };
}

/** Clone WorkWork into `dir`. Only into a folder that doesn't exist yet or is empty. */
export async function cloneWorkWork(sys, dir) {
  if (await sys.exists(dir)) {
    if ((await sys.readdir(dir)).length) throw new Error(`${dir} already has files in it, so Ember wasn't put there.`);
  } else {
    await sys.mkdir(sys.dirname(dir));
  }
  const r = await run(sys, `git clone ${WORKWORK_URL} ${quote(dir)}`, { timeout: 600000 });
  if (r.code !== 0) throw new Error(`git clone didn't finish: ${firstLine(r.out.split('\n').reverse().join('\n')) || 'no message'}`);
  return findWorkWork(sys, dir);
}

/** Git's message without its "hint:" lines, which say nothing on their own. */
const gitMessage = (s) => firstLine(String(s).split(/\r?\n/).filter((l) => !/^\s*hint:/i.test(l)).join('\n'));

/**
 * Why git stopped, in plain words. It prints what it was about to do ("Updating 1a2b..3c4d") before the reason, so the
 * first line says nothing. When files on this computer are in the way, they are named: git lists them under its error, one
 * to a line after a tab.
 */
function gitReason(s) {
  const lines = String(s).split(/\r?\n/);
  const at = lines.findIndex((l) => /^(error|fatal):/i.test(l));
  if (at < 0) return `${gitMessage(s) || 'git gave no reason'}.`;
  if (!/would be overwritten/i.test(lines[at])) return `${lines[at].replace(/^(error|fatal):\s*/i, '').replace(/[.\s]+$/, '')}.`;
  // A second list can follow the first: files changed here, then files git doesn't know.
  return newerThere(lines.slice(at + 1).filter((l) => /^\t/.test(l)).map((l) => l.trim()));
}
function newerThere(files) {
  const more = files.length > 3 ? ` and ${files.length - 3} more` : '';
  return `GitHub has a newer version of ${files.length === 1 ? 'a file that was' : `${files.length} files that were`} changed or added on this computer: ${files.slice(0, 3).join(', ')}${more}. Nothing was changed.`;
}

/** Names that are safe in quotes on every command line. A file with another one is left to git. */
const PLAIN = /^[^"$`%!\\\x00-\x1f]+$/;
/** Files for one git command at a time: Windows takes only so many characters. Never an empty one, which means all files to git. */
function handfuls(files) {
  const out = [];
  let long = Infinity;
  for (const f of files) {
    if (long + f.length > 6000) { out.push([]); long = 0; }
    out.at(-1).push(f); long += f.length + 3;
  }
  return out;
}
/** Run a git command on these files, by their exact names. @returns {Promise<string[]|null>} the lines it printed; null when it failed */
async function onFiles(git, cmd, files) {
  const printed = [];
  for (const some of handfuls(files)) {
    const r = await git(`-c core.quotePath=false --literal-pathspecs ${cmd} -- ${some.map((f) => `"${f}"`).join(' ')}`, 120000);
    if (r.code !== 0) return null;
    printed.push(...r.stdout.split(/\r?\n/).filter(Boolean));
  }
  return printed;
}
const inside = (sys, dir, file) => sys.join(dir, ...file.split('/'));
const names = async (git, cmd) => { const r = await git(`-c core.quotePath=false ${cmd}`); return r.code === 0 ? r.stdout.split(/\r?\n/).filter(Boolean) : []; };
/** What GitHub changed since this computer last had its version, and what the commits made here changed. */
const FROM_GITHUB = 'diff --name-only --no-renames "HEAD...@{u}"', FROM_HERE = 'diff --name-only --no-renames "@{u}...HEAD"';

/**
 * The files in the way of GitHub's version: changed or added on this computer without a commit, and changed on GitHub
 * since. Git doesn't write over those. `same`: with just what GitHub has in them now.
 */
async function inTheWay(sys, git, dir) {
  const there = await names(git, FROM_GITHUB);
  if (!there.length) return [];
  const here = new Set((await Promise.all([names(git, 'diff --name-only --no-renames HEAD'), names(git, 'ls-files --others --exclude-standard')])).flat());
  const way = [];
  for (const f of there) if (here.has(f) && PLAIN.test(f) && (await sys.exists(inside(sys, dir, f)))) way.push(f);
  const mine = await onFiles(git, 'hash-object', way) ?? [];
  const theirs = new Map((await onFiles(git, 'ls-tree -r "@{u}"', way) ?? []).map((l) => l.match(/^\d+ \w+ (\w+)\t(.*)$/)).filter(Boolean).map(([, id, f]) => [f, id]));
  return way.map((name, i) => ({ name, same: mine.length === way.length && mine[i] === theirs.get(name) }));
}

/** Beside the WorkWork folder: what was changed there on this computer when GitHub's version took its place. */
const KEPT = 'Ember - kept files';
/**
 * Get those files ready to make way: every one that isn't the same as GitHub's is copied into a folder of its own beside
 * WorkWork, and the copy compared. Nothing in WorkWork has changed yet.
 * @returns {Promise<{ kept: string|null, clear: () => Promise<boolean>, putBack: () => Promise<boolean> }>}  the folder;
 *   `clear` puts git's last version in their place, or nothing where git has none; `putBack` has it all as it was
 */
async function makeWay(sys, git, dir, way, now = new Date()) {
  const own = way.filter((f) => !f.same).map((f) => f.name), same = way.filter((f) => f.same).map((f) => f.name);
  const two = (n) => String(n).padStart(2, '0');
  const kept = own.length ? sys.join(sys.dirname(dir), KEPT, `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`) : null;
  const equal = async (f) => (await sys.exists(inside(sys, dir, f))) && (await sys.readBase64(inside(sys, kept, f))) === (await sys.readBase64(inside(sys, dir, f)));
  try {
    for (const f of own) {
      await sys.mkdir(sys.dirname(inside(sys, kept, f)));
      await sys.copy(inside(sys, dir, f), inside(sys, kept, f));
      if (!(await equal(f))) throw new Error(`the copy of ${f} isn't the same as the file`);
    }
  } catch (e) { for (const f of own) await sys.remove(inside(sys, kept, f)).catch(() => {}); throw e; }
  return {
    kept,
    clear: async () => {
      const all = way.map((f) => f.name), known = await onFiles(git, 'ls-tree -r --name-only HEAD', all);
      if (!known) return false;
      const added = all.filter((f) => !known.includes(f));
      if (!(await onFiles(git, 'checkout HEAD', known)) || !(await onFiles(git, 'rm -q -f --cached --ignore-unmatch', added))) return false;
      try { for (const f of added) await sys.remove(inside(sys, dir, f)); return true; } catch { return false; }
    },
    putBack: async () => {
      try {
        // One that is open in another program was never replaced, and can't be written now either.
        for (const f of own) if (!(await equal(f))) await sys.copy(inside(sys, kept, f), inside(sys, dir, f));
      } catch { return false; }
      // As they were: with GitHub's content, not committed.
      if (!(await onFiles(git, 'checkout "@{u}"', same)) || !(await onFiles(git, 'reset -q', same))) return false;
      for (const f of own) if (await equal(f).catch(() => false)) await sys.remove(inside(sys, kept, f)).catch(() => {});
      return true;
    },
  };
}

/**
 * Bring the clone up to date with GitHub. A fast-forward when it can be one. When this computer has
 * commits GitHub doesn't (a Content Factory job commits its build specs in the clone) and GitHub has
 * moved on too, those local commits are replayed on top of GitHub's (`git rebase --autostash`), the
 * way `git pull --rebase` would; loose files are set aside and put back. Nothing is discarded or
 * pushed: if the replay can't finish it is undone (`git rebase --abort`) and the clone stays as it was.
 * `commit` is where the clone stands afterwards. `offline`: GitHub didn't answer, which needs nobody's hand.
 * `inTheWay`: files changed or added here that GitHub has a newer version of. They stay as they are and so does the
 * clone, until someone says `keep`: then they are copied beside it (`kept`: where, and which) and GitHub's come in.
 * The same goes for commits that can't be replayed; what else is in them stays in the folder, not committed.
 */
export async function pullWorkWork(sys, dir, { keep = false } = {}) {
  const git = (args, timeout) => run(sys, `git ${args}`, { cwd: dir, ...(timeout ? { timeout } : {}) });
  const stale = (why, more) => ({ ok: false, why, problem: `Ember couldn't be brought up to date: ${why} The last copy is used.`, ...more });
  const done = async (detail) => { const r = await git('rev-parse HEAD'); return { ok: true, detail, commit: r.code === 0 ? r.out.trim() : null }; };
  const busyGit = async () => {
    for (const d of ['rebase-merge', 'rebase-apply', 'MERGE_HEAD']) {
      const r = await git(`rev-parse --git-path ${d}`);
      if (r.code === 0 && (await sys.exists(sys.join(dir, r.out.trim())))) return true;
    }
    return false;
  };
  if (await busyGit()) return stale(`a git merge or rebase was left unfinished in ${dir}. Finish it or run "git rebase --abort" there.`);
  // A connection that says nothing for 20 seconds is given up; a slow one that goes on isn't.
  const fetched = await git('-c http.lowSpeedLimit=1000 -c http.lowSpeedTime=20 fetch origin', 120000);
  if (fetched.code !== 0) return stale(`GitHub couldn't be reached (${gitMessage(fetched.out) || 'no message'}).`, { offline: true });
  const bringIn = async () => {
    const ff = await git('merge --ff-only "@{u}"', 120000);
    if (ff.code === 0) return done(gitMessage(ff.out));
    const counts = await git('rev-list --left-right --count "HEAD...@{u}"');
    const [ahead, behind] = counts.code === 0 ? counts.out.trim().split(/\s+/).map(Number) : [NaN, NaN];
    if (!(ahead > 0 && behind > 0)) return stale(gitReason(ff.out));
    if ((await git('var GIT_COMMITTER_IDENT')).code !== 0) {
      return stale(`this computer has ${ahead} commit${ahead === 1 ? '' : 's'} GitHub doesn't, and git doesn't know your name to replay ${ahead === 1 ? 'it' : 'them'}. In ${dir} run: git config user.name "Your Name" and git config user.email "you@users.noreply.github.com".`);
    }
    const rebased = await git('rebase --autostash "@{u}"', 120000);
    if (rebased.code === 0) {
      return done(`Your ${ahead} local commit${ahead === 1 ? ' was' : 's were'} kept and put on top of GitHub's ${behind} new one${behind === 1 ? '' : 's'}.`);
    }
    await git('rebase --abort');
    const [theirs, mine] = [await names(git, FROM_GITHUB), await names(git, FROM_HERE)], both = mine.filter((f) => theirs.includes(f));
    const why = `this computer's ${ahead} commit${ahead === 1 ? '' : 's'} and GitHub's ${behind} new one${behind === 1 ? '' : 's'} change the same lines, so they weren't combined. Nothing was changed.`;
    return both.length ? { ...ask(why, both), clash: true } : stale(why);
  };
  const ask = (why, files) => stale(why, { inTheWay: files, problem: `Ember isn't up to date: ${why} Press “Update Ember” on the Sync screen.` });
  const update = async () => {
    const way = await inTheWay(sys, git, dir), own = way.filter((f) => !f.same).map((f) => f.name);
    if (own.length && !keep) return ask(newerThere(own), own);
    if (!way.length) return bringIn();
    let made;
    try { made = await makeWay(sys, git, dir, way); } catch (e) { return stale(`a file that was changed on this computer couldn't be copied: ${String(e?.message ?? e).replace(/[.\s]+$/, '')}. Nothing was changed.`); }
    const r = (await made.clear()) ? await bringIn() : stale('git couldn\'t replace a file that was changed on this computer. It may be open in another program. Nothing was changed.');
    if (r.ok) return made.kept ? { ...r, kept: { folder: made.kept, files: own } } : r;
    if (await made.putBack()) return r;
    return stale(`it stopped halfway. ${made.kept ? `What was changed on this computer is in ${made.kept}` : 'Press Sync now on the Sync screen'}.`);
  };
  const { clash, ...first } = await update();
  if (!clash || !keep) return first;
  // The commits are undone and their files stay: those make way like any other.
  const [was, base] = [await git('rev-parse HEAD'), await git('merge-base HEAD "@{u}"')];
  if (was.code !== 0 || base.code !== 0 || (await git(`reset -q ${base.out.trim()}`)).code !== 0) return first;
  const again = await update();
  if (!again.ok) await git(`reset -q ${was.out.trim()}`);
  return again;
}

/**
 * The Content Factory outbox File Butler watches (ADR-0022 §4). Made if it isn't there (File Butler
 * adopts the default one by itself). File Butler writes library-index.json into it once it watches it.
 */
export async function findOutbox(sys, chosen, { create = false } = {}) {
  const dir = chosen || defaults(sys).outbox;
  if (!(await sys.exists(dir))) {
    if (!create) return { ok: false, dir, detail: null, problem: "The outbox isn't made yet.", watched: false };
    await sys.mkdir(dir);
  }
  const index = await readIndex(sys, dir);
  const watched = index.state === 'ok';
  return {
    ok: true, dir, watched, detail: dir, problem: null,
    note: watched ? 'Nest has indexed this folder.' : index.state === 'unreadable' ? 'Cannot read the library index. Open Library, so Nest writes it again.' : 'Nest has not looked here yet. Open Library once.',
  };
}

/** Is File Butler on this computer? Its data folder appears once it has run. */
export async function findFileButler(sys) {
  const dirs = sys.platform === 'win32'
    ? [sys.join(sys.home, 'AppData', 'Roaming', 'org.shull.filebutler')]
    : sys.platform === 'darwin'
      ? [sys.join(sys.home, 'Library', 'Application Support', 'org.shull.filebutler')]
      : [sys.join(sys.home, '.local', 'share', 'org.shull.filebutler'), sys.join(sys.home, '.config', 'org.shull.filebutler')];
  for (const d of dirs) if (await sys.exists(d)) return { ok: true, dir: d, detail: 'On this computer', problem: null };
  return { ok: false, detail: null, problem: "Nest hasn't run on this computer yet.", fix: 'It is one part of this app, installed once on each computer.' };
}

/** Run every check. `settings` holds the folders the person chose. */
export async function checkAll(sys, settings = {}, ms = 30000) {
  // Each check gets a time limit and can't throw: one stuck or broken check reports itself in plain
  // words instead of leaving the whole app waiting with nothing on screen.
  const guard = (name, p) => Promise.race([
    Promise.resolve().then(() => p).catch((e) => ({ ok: false, detail: null, problem: `The ${name} check failed: ${String(e?.message ?? e)}`, fix: 'Check again.' })),
    new Promise((res) => setTimeout(() => res({ ok: false, detail: null, timedOut: true, problem: `The ${name} check didn't answer within ${ms / 1000} seconds.`, fix: 'Check again. If it keeps happening, the Claude desktop app may be holding back commands or file reads for this app.' }), ms)),
  ]);
  const [claude, codex, git, workwork, outbox, fileButler, python, libreoffice] = await Promise.all([
    guard('Claude Code', findClaude(sys, settings.claude)),
    guard('Codex', run(sys, 'codex login status').then(r =>
      r.code === 0 && /Logged in using ChatGPT/i.test(r.out)
        ? { ok: true, detail: 'Signed in with ChatGPT' }
        : { ok: false, problem: 'Codex is optional. ChatGPT sign-in was not detected.', fix: 'Install Codex CLI, run codex login and choose ChatGPT. Then check again.' })),
    guard('Git', findGit(sys)),
    guard('Ember', findWorkWork(sys, settings.workwork)),
    guard('outbox', findOutbox(sys, settings.outbox)),
    guard('Nest', findFileButler(sys)),
    guard('Python', findPython(sys)),
    guard('LibreOffice', findLibreOffice(sys)),
  ]);
  return { claude, codex, git, workwork, outbox, fileButler, python, libreoffice };
}

/** Setup is done when Claude Code, WorkWork and the outbox are ready; Python and LibreOffice are advised. */
export const ready = (c) => !!(c?.claude?.ok && c?.workwork?.ok && c?.outbox?.ok);

export function quote(p) {
  return /[\s"&()^]/.test(p) ? `"${p.replace(/"/g, '\\"')}"` : p;
}
