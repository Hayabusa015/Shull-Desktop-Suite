/* On screen the parts have their own names (src/core/name.mjs): Ember, not WorkWork, and Nest, not File Butler. This reads
 * every source file that has words a person sees, and finds an old name that came back. A place that keeps one on purpose
 * is listed below: `true` for a file that only speaks to the creators, else how many times it is there. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARTS } from '../src/core/name.mjs';
import { NAMES, withNames } from '../src/content/prompt.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PLACES = ['apps/content-factory/src', 'apps/content-factory/index.html', 'apps/file-butler/src', 'apps/file-butler/index.html', 'apps/file-butler/src-tauri/src', 'crates'];
const STAYS = {
  // what Claude Code and Codex are told, and what goes into a WorkWork record: WorkWork's own words
  'apps/content-factory/src/content/prompt.mjs': true, 'apps/content-factory/src/run/pictures.mjs': true, 'apps/content-factory/src/run/doccheck.mjs': true,
  'apps/content-factory/src/create/standing.mjs': 2, 'apps/content-factory/src/create/exam.mjs': 1, 'apps/content-factory/src/create/pageplan.mjs': 1, 'apps/content-factory/src/create/revise.mjs': 2, 'apps/content-factory/src/create/wholeunit.mjs': 1,
  'apps/content-factory/src/curriculum/knockon.mjs': 2, 'apps/content-factory/src/run/control.mjs': 3, 'apps/content-factory/src/run/runner.mjs': 2,
  // which is which
  'apps/content-factory/src/core/name.mjs': true,
  // folders, files, the program as Windows knows it, and messages for whoever reads the code
  'apps/content-factory/src/core/setup.mjs': 1, 'apps/content-factory/src/files/engine.mjs': 1, 'apps/content-factory/src/files/update.mjs': 1,
  'apps/file-butler/src/views/SetupAssistant.tsx': 1, 'apps/file-butler/src-tauri/src/backup_cmds.rs': 1, 'apps/file-butler/src-tauri/src/commands.rs': 1,
  'apps/file-butler/src-tauri/src/diagnostics_cmds.rs': 3, 'apps/file-butler/src-tauri/src/lib.rs': 1, 'crates/drive-api/src/lib.rs': 4, 'crates/live-rules/src/lib.rs': 1,
};
const OLD = /(?<![\\/\w-])(?:File Butler|WorkWork)\b(?![\\/]|\.git)/g;

const files = (at) => (/\.\w+$/.test(at) ? [at] : readdirSync(join(repo, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (/^(tests?|dev|generated|examples|bin|target|bindings|node_modules)$/.test(e.name) ? [] : files(`${at}/${e.name}`)) : /\.(mjs|tsx?|rs|html)$/.test(e.name) && !/tests?\.rs$/.test(e.name) ? [`${at}/${e.name}`] : [])));
/** The file without its comments, and a Rust file without the tests at its end; every line keeps its number. */
const words = (file) => {
  const blank = (m) => m.replace(/[^\n]/g, ' ');
  const text = readFileSync(join(repo, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, blank).replace(/<!--[\s\S]*?-->/g, blank);
  return (file.endsWith('.rs') ? text.split('#[cfg(test)]')[0] : text).split('\n').map((l) => l.replace(/(^|[\s;{},)])\/\/.*$/, '$1'));
};

test('no old name on screen: Ember and Nest, not WorkWork and File Butler', () => {
  const all = PLACES.flatMap(files), found = [];
  assert.ok(all.length > 150, `only ${all.length} files read`);
  for (const f of all) {
    const at = words(f).flatMap((l, i) => [...l.matchAll(OLD)].map((m) => `${f}:${i + 1}  ${l.slice(Math.max(0, m.index - 40), m.index + 40).trim()}`));
    if (STAYS[f] !== true && at.length !== (STAYS[f] ?? 0)) found.push(`${at.length} here, ${STAYS[f] ?? 0} expected:`, ...(at.length ? at : [f]));
  }
  assert.deepEqual(found, [], 'say Ember or Nest, or list it above if it is told to the creators or is a real folder or program');
});

test('a job whose notes say Ember or Nest says which is which, once; any other stays as it was', () => {
  const p = 'Start.\n\n## Teacher notes\nUse the newest lab template in Ember.\n\n## Done when\n- x';
  const out = withNames(p);
  assert.equal(out, `Start.\n\n## Teacher notes\nUse the newest lab template in Ember.\n\n${NAMES}\n- Ember is what the app calls WorkWork.\n\n## Done when\n- x`);
  assert.equal(withNames(out), out);
  assert.match(withNames('Nest and Ember'), /- Ember is .*\n- Nest is what the app calls File Butler\.$/);
  for (const same of ['Mantle Plumes and hot spots', 'A glowing ember', 'Nested boxes', 'Plume']) assert.equal(withNames(same), same);
  assert.deepEqual(PARTS.map((x) => x.name), ['Ember', 'Nest', 'Plume']);
});
