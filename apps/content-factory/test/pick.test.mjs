import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLinkedLibrary, blockingIssues, loadLibrary, indexLibrary, typeLabel, defaultSplit, splitFor, toggleCode, validCodes, documentCount, summary } from '../src/create/pick.mjs';
import { nodeSys } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const example = JSON.parse(readFileSync(resolve(here, '../../../packages/generation-schema/examples/library-index.json'), 'utf8'));
const unit = { number: 2, sections: ['2.1', '2.2', '2.3', '2.4'].map((code) => ({ code })) };

test('the library index is read from the outbox; a missing or broken one says so', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-pick-'));
  assert.match((await loadLibrary(nodeSys(), dir)).problem, /hasn't written its library index/);
  assert.match((await loadLibrary(nodeSys(), null)).problem, /No outbox/);
  writeFileSync(join(dir, 'library-index.json'), '{nope');
  assert.match((await loadLibrary(nodeSys(), dir)).problem, /couldn't be read/);
  writeFileSync(join(dir, 'library-index.json'), '{"kind":"other"}');
  assert.equal((await loadLibrary(nodeSys(), dir)).ok, false);
  writeFileSync(join(dir, 'library-index.json'), JSON.stringify(example));
  const ok = await loadLibrary(nodeSys(), dir);
  assert.ok(ok.ok);
  assert.equal(ok.resources.length, 1);
});

test('what exists is shown under every section a resource covers, with its roles', () => {
  const { section, unit: byUnit } = indexLibrary([
    ...example.resources,
    { resourceId: 'X', title: 'U2 Notes', course: 'chemistry', scope: 'section', unit: 2, sections: ['2.1', '2.2'], type: 'Guided_Notes', files: [{ role: 'student' }, { role: 'key' }, { role: 'student' }] },
    { resourceId: 'Y', title: 'U2 Test', course: 'chemistry', scope: 'unit', unit: 2, sections: [], type: 'Test', files: [{ role: 'student' }] },
    { resourceId: 'Z', title: 'Course thing', course: 'chemistry', scope: 'course', unit: null, sections: [], type: null, files: [{ role: 'student' }] },
  ]);
  assert.deepEqual(section.get('physics:1:1.2').map((e) => [e.type, e.roles]), [['Practice Set', ['key', 'student']]]);
  assert.deepEqual(section.get('chemistry:2:2.1')[0].roles, ['key', 'student']);
  assert.equal(section.get('chemistry:2:2.2')[0].id, 'X');
  assert.equal(section.get('chemistry:2:2.3'), undefined);
  assert.equal(byUnit.get('chemistry:2')[0].type, 'Test');
  assert.equal(typeLabel(null), 'Document');
});

test('choosing sections keeps the unit\'s order, ignores codes it doesn\'t have, and never doubles', () => {
  let c = [];
  c = toggleCode(unit, c, '2.3');
  c = toggleCode(unit, c, '2.1');
  assert.deepEqual(c, ['2.1', '2.3']);
  assert.deepEqual(toggleCode(unit, c, '2.3'), ['2.1']);
  assert.deepEqual(toggleCode(unit, c, '9.9'), c);
  assert.deepEqual(validCodes(unit, ['2.1', '7.7', '2.4']), ['2.1', '2.4']);
});

test('one document or one per section: the template\'s default until Matt chooses', () => {
  assert.equal(defaultSplit('worksheet'), 'each');
  assert.equal(defaultSplit('notes'), 'combined');
  assert.equal(defaultSplit('something-new'), 'each');
  assert.equal(splitFor('notes', null), 'combined');
  assert.equal(splitFor('notes', 'each'), 'each');
  assert.deepEqual([documentCount('each', 3), documentCount('combined', 3), documentCount('each', 0)], [3, 1, 0]);
  assert.equal(summary({ template: 'Worksheet', course: 'Chemistry', unit: 2, codes: ['2.1', '2.3'], split: 'each' }).text, 'Worksheet · Chemistry Unit 2 · 2.1, 2.3 → 2 documents');
  assert.equal(summary({ template: 'Worksheet', course: 'Chemistry', unit: 2, codes: [], split: 'each' }).documents, 0);
  assert.equal(summary({ template: null, course: 'x', unit: 1, codes: [], split: 'each' }), null);
  assert.match(summary({ template: 'Worksheet', course: 'Chemistry', unit: 0, codes: ['0.1'], split: 'each' }).text, /Chemistry Unit 0/, 'Unit 0 is a unit');
  assert.equal(summary({ template: 'Worksheet', course: 'x', unit: undefined, codes: [], split: 'each' }), null);
});

test('revision requires a fresh response from linked File Butler', async () => {
  let nonce, issues = 0;
  const sys = {join, exists:async()=>true,
    writeText:async(_, token)=>{nonce=token;},
    readText:async()=>JSON.stringify({enabled:true,nonce,issues})};
  await checkLinkedLibrary(sys,'outbox',1);
  assert.ok(nonce);
  issues = 1;
  await assert.rejects(checkLinkedLibrary(sys,'outbox',1),/attention/);
  sys.writeText = async()=>{};
  await assert.rejects(checkLinkedLibrary(sys,'outbox',1),/Waiting/);
  sys.exists = async()=>false;
  await checkLinkedLibrary(sys,'outbox',0);
});

const lab = { resourceId: 'R7', title: 'C Unit 7 Lab - Chemical Reactions', files: [{ path: 'Chemistry\\Unit 07 - Chemical Reactions\\Labs\\C Unit 7 Lab - Chemical Reactions.pdf' }, { path: 'Chemistry\\Unit 07 - Chemical Reactions\\Labs\\C Unit 7 Lab Key - Chemical Reactions.pdf' }] };
const other = { resourceId: 'R0', title: '0.3 Lab', files: [{ path: 'Chemistry\\Unit 00 - Foundations of Chemistry\\Section 00.3 - The Science Laboratory & Basic Skills\\0.3 Lab.pdf' }] };

test('a sync problem with another file does not stop a revision; one with this document, or the whole library, does', () => {
  const elsewhere = 'Chemistry/Unit 00 - Foundations of Chemistry/Section 00.3 - The Science Laboratory & Basic Skills/0.3 Lab.pdf: Same name, different file. Both copies kept.';
  assert.deepEqual(blockingIssues([elsewhere], lab, [lab, other]), []);
  assert.deepEqual(blockingIssues(['0.3 Lab: the backup folder is full'], lab, [lab, other]), [], 'another document, by its title');
  const mine = 'Chemistry/Unit 07 - Chemical Reactions/Labs/C Unit 7 Lab Key - Chemical Reactions.pdf: conflicting copies on other PCs.';
  assert.deepEqual(blockingIssues([elsewhere, mine], lab, [lab, other]), [mine]);
  assert.deepEqual(blockingIssues(['c unit 7 lab - chemical reactions: Access is denied.'], lab, [lab, other]).length, 1, 'this document, by its title, any case');
  assert.deepEqual(blockingIssues(["Couldn't share renumbering status: disk full"], lab, [lab, other]).length, 1, 'a library-wide problem');
  assert.deepEqual(blockingIssues(['something went wrong'], lab, [lab, other]).length, 1, 'a line that names nothing');
});

test('revision: only problems with the document stop it, and an older File Butler that sends only the count still stops it', async () => {
  let nonce; let reply = {};
  const sys = { join, exists: async () => true, writeText: async (_, token) => { nonce = token; }, readText: async () => JSON.stringify({ enabled: true, nonce, ...reply }) };
  const elsewhere = 'Chemistry/Unit 00 - Foundations of Chemistry/Section 00.3 - The Science Laboratory & Basic Skills/0.3 Lab.pdf: Same name, different file. Both copies kept.';
  reply = { issues: 1, issueList: [elsewhere] };
  await checkLinkedLibrary(sys, 'outbox', 1, { resource: lab, resources: [lab, other] });
  reply = { issues: 1 };
  await assert.rejects(checkLinkedLibrary(sys, 'outbox', 1, { resource: lab, resources: [lab, other] }), /Some files need attention/);
  const mine = 'Chemistry/Unit 07 - Chemical Reactions/Labs/C Unit 7 Lab - Chemical Reactions.pdf: conflicting copies on other PCs.';
  reply = { issues: 2, issueList: [elsewhere, mine] };
  await assert.rejects(checkLinkedLibrary(sys, 'outbox', 1, { resource: lab, resources: [lab, other] }), (e) => e.message.includes('this document') && e.message.includes('conflicting copies'));
});
