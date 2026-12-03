#!/usr/bin/env node
/* Rule-pack compiler (ADR-0002).
 *
 * Runs WorkWork's OWN parsers - app/curriculum.mjs and templates/shull_name.cjs - from a WorkWork
 * checkout, through build.mjs (the same code File Butler runs live, ADR-0023), and writes their output
 * with the commit it came from. Nothing here re-implements a
 * WorkWork rule; if WorkWork changes a rule, recompiling picks it up.
 *
 *   node packages/rule-pack/compile.mjs --workwork ../WorkWork          # write
 *   node packages/rule-pack/compile.mjs --workwork ../WorkWork --check  # fail on drift
 *
 * Outputs (GENERATED - never edit by hand):
 *   packages/rule-pack/rule-pack.json      courses, units, sections, short titles, types
 *   packages/rule-pack/naming-vectors.json input -> expected filename, produced by shull_name.cjs,
 *                                          which pins the Rust port (crates/classify) to WorkWork.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildPack, buildVectors, COURSES } from './build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const ww = resolve(opt('--workwork') ?? process.env.WORKWORK_DIR ?? join(here, '../../../WorkWork'));

const commit = execFileSync('git', ['-C', ww, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
// Unix seconds, formatted here: git's own %cI renders UTC as "+00:00" or "Z" depending on its version.
const committedAt = new Date(Number(execFileSync('git', ['-C', ww, 'log', '-1', '--format=%ct'], { encoding: 'utf8' }).trim()) * 1000).toISOString();
const cur = await import(pathToFileURL(join(ww, 'app/curriculum.mjs')).href);
const naming = createRequire(join(ww, 'templates/'))('./shull_name.cjs');
const read = (p) => readFileSync(join(ww, p), 'utf8');

const pack = buildPack({ cur, naming, read, commit, committedAt });
const vec = buildVectors(pack, naming);
const { courses, types } = pack;
const vectors = vec.vectors;


const out = (name, obj) => [join(here, name), JSON.stringify(obj, null, 2) + '\n'];
const files = [out('rule-pack.json', pack), out('naming-vectors.json', vec)];
let drift = false;
function safeParse(t) { try { return JSON.parse(t); } catch { return { $unparseable: t.slice(0, 80) }; } }
/** Paths where the committed and fresh JSON differ, so a CI failure says what changed. */
function diffPaths(a, b, path = '$', out = []) {
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffPaths(a[k], b[k], `${path}.${k}`, out);
  } else out.push(`${path}: committed ${JSON.stringify(a)?.slice(0, 120)} | fresh ${JSON.stringify(b)?.slice(0, 120)}`);
  return out;
}
for (const [p, text] of files) {
  if (flag('--check')) {
    let cur = '';
    try { cur = readFileSync(p, 'utf8'); } catch {}
    if (cur !== text) {
      console.error(`DRIFT: ${p} differs from a fresh compile at WorkWork ${commit}`);
      for (const d of diffPaths(safeParse(cur), JSON.parse(text)).slice(0, 15)) console.error(`  ${d}`);
      drift = true;
    }
  } else writeFileSync(p, text);
}
if (drift) process.exit(1);
const nU = Object.values(courses).reduce((a, c) => a + c.units.length, 0);
const nS = Object.values(courses).reduce((a, c) => a + c.units.reduce((b, u) => b + u.sections.length, 0), 0);
console.log(`${flag('--check') ? 'OK' : 'Wrote'} rule pack @ ${commit.slice(0, 7)}: ${types.length} types, ${nU} units, ${nS} sections, ${vectors.length} naming vectors`);
for (const c of COURSES) {
  for (const u of courses[c].units) if (u.warning) console.warn(`  warning ${c} U${u.number}: ${u.warning}`);
  const um = courses[c].unmappedCodes;
  if (um.length) console.warn(`  GAP ${c}: ${um.length} codes in DECISIONS.md not placed by app/curriculum.mjs: ${um.join(' ')}`);
}
