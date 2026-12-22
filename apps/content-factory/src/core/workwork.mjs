/* The course tree, read live from the WorkWork clone with WorkWork's OWN parsers (plan §3).
 *
 * app/curriculum.mjs and templates/shull_name.cjs are loaded from the clone, unchanged, and run here,
 * then packages/rule-pack/build.mjs (the same file File Butler runs live and CI runs) turns their output
 * into courses, units, sections and short titles. Nothing is parsed here and nothing is stored.
 *
 * curriculum.mjs loads shull_name.cjs through Node's createRequire. In the app there is no Node, so
 * the one import it makes ("node:module") is pointed at a stand-in that hands back the shull_name.cjs
 * module already loaded from the clone, and nothing else (as File Butler's embedded engine does).
 */
import { buildPack, COURSES } from '../build.mjs';
import { sectionTitle } from './titles.mjs';

export const WORKWORK_URL = 'https://github.com/Hayabusa015/WorkWork.git';
const FILES = ['app/curriculum.mjs', 'templates/shull_name.cjs', 'standards/NAMING.md', ...COURSES.map((c) => `courses/${c}/DECISIONS.md`)];

/** Is `dir` a WorkWork clone? Says what is missing, in plain words. */
export async function checkWorkWork(sys, dir) {
  if (!dir) return { ok: false, problem: 'No WorkWork folder chosen yet.' };
  if (!(await sys.exists(dir))) return { ok: false, problem: `${dir} isn't there.` };
  const missing = [];
  for (const f of FILES) if (!(await sys.exists(sys.join(dir, f)))) missing.push(f);
  if (missing.length) return { ok: false, problem: `${dir} doesn't look like WorkWork: it has no ${missing.join(', ')}.` };
  return { ok: true, problem: null };
}

/** The clone's commit, and whether it has changes not yet committed (shown, never touched). */
export async function cloneState(sys, dir) {
  const run = (cmd) => Promise.race([
    sys.exec(cmd, { cwd: dir, timeout: 15000 }),
    new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), 15000)),
  ]).then((r) => (r.code === 0 ? r.stdout.trim() : null), () => null);
  const commit = await run('git rev-parse HEAD');
  const at = await run('git log -1 --format=%ct');
  const dirty = await run('git status --porcelain');
  return {
    commit,
    committedAt: at ? new Date(Number(at) * 1000).toISOString() : null,
    localChanges: dirty === null ? null : dirty.length > 0,
  };
}

/** The one import curriculum.mjs makes, pointed at `shim`. Anything else means WorkWork changed shape. */
export function pointNodeModule(src, shim) {
  const imports = [...src.matchAll(/^\s*import\s[^;]*?from\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  const bad = imports.filter((s) => s !== 'node:module');
  if (bad.length || imports.length !== 1) {
    throw new Error(`WorkWork's app/curriculum.mjs now imports ${imports.join(', ') || 'nothing'}; Content Factory expects only node:module. It needs updating to read this WorkWork.`);
  }
  return src.replace(/(from\s*)['"]node:module['"]/, `$1${JSON.stringify(shim)}`);
}

/**
 * Read the course tree from the clone at `dir`. `toUrl(code)` makes an importable URL for module
 * source text: a blob: URL in the app, a data: URL in tests.
 */
export async function loadCourses(sys, dir, toUrl) {
  const importSource = (code) => import(toUrl(code));
  const text = {};
  for (const f of FILES) text[f] = await sys.readText(sys.join(dir, f));
  const cjs = await importSource(
    `const module = { exports: {} }; const exports = module.exports;\n${text['templates/shull_name.cjs']}\n;export default module.exports;`,
  );
  const naming = cjs.default;
  const key = `__shullNaming_${Math.random().toString(36).slice(2)}`;
  globalThis[key] = naming;
  try {
    const shim = toUrl(
      `export function createRequire() { return (p) => { if (!/shull_name\\.cjs$/.test(p)) throw new Error('Only shull_name.cjs can be loaded: ' + p); return globalThis[${JSON.stringify(key)}]; }; }`,
    );
    const cur = await importSource(pointNodeModule(text['app/curriculum.mjs'], shim));
    const state = await cloneState(sys, dir);
    const pack = buildPack({
      cur,
      naming,
      read: (p) => {
        if (!(p in text)) throw new Error(`Content Factory didn't read ${p}`);
        return text[p];
      },
      commit: state.commit ?? 'unknown',
      committedAt: state.committedAt ?? new Date(0).toISOString(),
    });
    for (const c of Object.values(pack.courses)) for (const u of c.units) for (const s of u.sections) s.title = sectionTitle(s.title);
    const loaded = { ...pack, origin: { dir, localChanges: state.localChanges } };
    // WorkWork's own naming module, for expected file names (documentName). Not part of the tree.
    Object.defineProperty(loaded, 'naming', { value: naming, enumerable: false });
    // WorkWork's own curriculum module and the decisions text it was read from, for the curriculum
    // editor (plan §11), which must see the exact lines. Not part of the tree.
    Object.defineProperty(loaded, 'cur', { value: cur, enumerable: false });
    Object.defineProperty(loaded, 'decisions', { value: Object.fromEntries(COURSES.map((c) => [c, text[`courses/${c}/DECISIONS.md`]])), enumerable: false });
    return loaded;
  } finally {
    delete globalThis[key];
  }
}

/** Courses as a list, in the suite's order, for the sidebar. */
export const courseList = (pack) => COURSES.map((c) => pack.courses[c]).filter(Boolean);
