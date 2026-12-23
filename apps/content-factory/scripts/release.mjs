#!/usr/bin/env node
/* Content Factory releases (docs/setup/CONTENT_FACTORY_UPDATES.md). Content Factory is an artifact
 * installed as a desktop app, so publishing a new version of the artifact is its update: the installed
 * app moves to it by itself. This script prepares that publish so it is always the same:
 *
 *   node apps/content-factory/scripts/release.mjs           checks, stamps the build, prints the publish list
 *   node apps/content-factory/scripts/release.mjs --check   only checks the publish map (also run by the tests)
 *
 * Checks: the working tree is clean and HEAD is origin/main (a publish from a branch would overwrite
 * other merged work in the installed app), every file in publish.json exists, every module a
 * published file imports is published too, and the title is the page's own (a publish under another
 * title renames the installed app). The stamp (version, commit, date) goes into a copy of
 * src/core/build-info.mjs outside the repository, so the repository's copy stays the unstamped one.
 * The publish tool refuses files outside the project, links and files with more than one hard link (pnpm
 * links node_modules files), so the stamp and every such file are staged as plain copies in target/fenix-release,
 * which git ignores.
 * File Butler's screens (the Files tab) are built first, into apps/file-butler/dist-files, which isn't committed;
 * every file of that build has to be in publish.json too.
 * The printed JSON is what a Claude session passes to the artifact publish tool: slug, title, label
 * and files ({ as, path }). */
import { readFileSync, existsSync, mkdirSync, writeFileSync, lstatSync, copyFileSync, rmSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyUpdate, appPublicKey } from '../../../scripts/updater-key.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, '../../..');
export const BUILD_INFO_AS = 'src/core/build-info.mjs';
/** File Butler's screens, as built for the Files tab. */
export const FILES_DIR = 'apps/file-butler/dist-files';

export const readMap = (root = ROOT) => JSON.parse(readFileSync(join(root, 'apps/content-factory/publish.json'), 'utf8'));

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;

/** Problems with the publish map: missing files, and relative imports that point at nothing published. */
export function checkMap(map, root = ROOT) {
  const problems = [];
  const served = new Set(map.files.map((f) => f.as));
  if (!map.artifact) problems.push('publish.json has no "artifact" slug, so a publish could make a second app');
  if (!served.has(BUILD_INFO_AS)) problems.push(`${BUILD_INFO_AS} is not published`);
  const page = map.files.find((f) => f.as === 'index.html');
  const title = page && existsSync(join(root, page.path)) ? readFileSync(join(root, page.path), 'utf8').match(/<title>([^<]*)<\/title>/)?.[1] : null;
  if (page && title !== map.title) problems.push(`publish.json's title is "${map.title}", but the page is called "${title}"`);
  const listed = new Set(map.files.map((f) => f.path));
  for (const n of existsSync(join(root, FILES_DIR)) ? readdirSync(join(root, FILES_DIR)) : []) {
    if (!listed.has(`${FILES_DIR}/${n}`)) problems.push(`${FILES_DIR}/${n} was built but isn't in publish.json`);
  }
  for (const f of map.files) {
    const abs = join(root, f.path);
    if (!existsSync(abs)) { problems.push(`${f.path} (served as ${f.as}) doesn't exist`); continue; }
    if (!f.as.endsWith('.mjs')) continue;
    for (const [, spec] of readFileSync(abs, 'utf8').matchAll(IMPORT)) {
      const target = posix.normalize(posix.join(posix.dirname(f.as), spec));
      if (!served.has(target)) problems.push(`${f.as} imports ${spec}, but ${target} isn't in publish.json`);
    }
  }
  return problems;
}

/** Why publishing from this checkout would be wrong, or null. */
export function refuse({ dirty, head, originMain }) {
  if (dirty.length) return `the working tree has changes (${dirty.slice(0, 3).join(', ')}${dirty.length > 3 ? ', …' : ''}): publish from a clean checkout`;
  if (!originMain) return "origin/main couldn't be read";
  if (head !== originMain) return `HEAD (${head.slice(0, 7)}) isn't origin/main (${originMain.slice(0, 7)}): Content Factory is published from main only, so the installed app never loses merged work`;
  return null;
}

export const buildInfoSource = (info) =>
  `/* Stamped by apps/content-factory/scripts/release.mjs when this version was published. */\nexport const BUILD = ${JSON.stringify(info, null, 2)};\n`;

/** The publish list: publish.json with absolute paths and the stamped build-info in place of the stub.
 *  With `stage`, a file that is a link or has more than one hard link is copied there and listed by its copy. */
export function releaseFiles(map, stampedPath, root = ROOT, stage = null) {
  return map.files.map((f) => {
    if (f.as === BUILD_INFO_AS) return { as: f.as, path: stampedPath };
    const abs = join(root, f.path);
    if (!stage) return { as: f.as, path: abs };
    const st = lstatSync(abs);
    if (!st.isSymbolicLink() && st.nlink === 1) return { as: f.as, path: abs };
    const copy = join(stage, 'files', f.as);
    mkdirSync(dirname(copy), { recursive: true });
    copyFileSync(abs, copy);
    return { as: f.as, path: copy };
  });
}

/** The File Butler that belongs to this window (src/files/update.mjs brings it onto each PC), from what is released:
 *  `latest` is latest.json, `data` the installer it names. Throws unless it is this checkout's version and signed. */
export function engineInfo({ version, latest, data, publicKey }) {
  if (latest.version !== version) throw new Error(`File Butler ${version} isn't released yet (the released one is ${latest.version}). Publish once its release is out`);
  const { url, signature } = latest.platforms['windows-x86_64'];
  const r = verifyUpdate({ publicKey, data, signature, version });
  if (r === false || r?.ok === false) throw new Error(`the released File Butler ${version} isn't signed with the key installed copies trust`);
  return { version, url, sha256: createHash('sha256').update(data).digest('hex'), size: data.length };
}
const LATEST = 'https://github.com/Hayabusa015/shull-file-butler-releases/releases/latest/download/latest.json';
const download = (url) => execFileSync('curl', ['-fsSL', '--retry', '3', '--max-time', '300', url], { maxBuffer: 1 << 28 });

function git(args, root) { return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim(); }

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const fail = (m) => { console.error(`Not ready to publish Content Factory: ${m}`); process.exit(1); };
  const map = readMap();
  try {
    execFileSync('pnpm', ['--filter', '@shull/file-butler', 'build:files'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  } catch (e) { fail(`File Butler's screens didn't build: ${e.stderr?.trim() || e.message}`); }
  const problems = checkMap(map);
  if (problems.length) fail(`\n- ${problems.join('\n- ')}`);
  if (process.argv.includes('--check')) { console.log(`publish.json is complete (${map.files.length} files).`); process.exit(0); }

  try { git(['fetch', '-q', 'origin', 'main'], ROOT); } catch { /* reported below as unreadable */ }
  let originMain = '';
  try { originMain = git(['rev-parse', 'origin/main'], ROOT); } catch { /* empty */ }
  const state = { head: git(['rev-parse', 'HEAD'], ROOT), originMain, dirty: execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean).map((l) => l.slice(3)) };
  const why = refuse(state);
  if (why) fail(why);

  const version = JSON.parse(readFileSync(join(ROOT, 'apps/content-factory/package.json'), 'utf8')).version;
  let engine;
  try {
    const latest = JSON.parse(download(LATEST));
    const own = JSON.parse(readFileSync(join(ROOT, 'apps/file-butler/src-tauri/tauri.conf.json'), 'utf8')).version;
    engine = engineInfo({ version: own, latest, data: latest.version === own ? download(latest.platforms['windows-x86_64'].url) : Buffer.alloc(0), publicKey: appPublicKey() });
  } catch (e) { fail(e.message); }
  const info = { version, commit: state.head, committedAt: git(['log', '-1', '--format=%cI'], ROOT), publishedAt: new Date().toISOString(), engine };
  const dir = join(ROOT, 'target/fenix-release');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const stamped = join(dir, 'build-info.mjs');
  writeFileSync(stamped, buildInfoSource(info));
  console.log(JSON.stringify({ slug: map.artifact, title: map.title, label: `${version} ${state.head.slice(0, 7)}`, files: releaseFiles(map, stamped, ROOT, dir) }, null, 2));
}
