import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OBJECTIVES, familyOf, listResources, planRevision, buildRevisionTicket, buildRevisionPrompt } from '../src/create/revise.mjs';
import { loadCourses, courseList } from '../src/core/workwork.mjs';
import { checkTicket } from '../../../packages/generation-schema/check.mjs';
import { nodeSys, workworkDir, dataUrl } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const examples = resolve(here, '../../../packages/generation-schema/examples');
const index = JSON.parse(readFileSync(join(examples, 'library-index.json'), 'utf8'));
const ww = workworkDir();
const skip = ww ? false : 'no WorkWork checkout (set WORKWORK_DIR)';
let pack;
before(async () => { if (ww) pack = await loadCourses(nodeSys(), ww, dataUrl); });

const phys = () => courseList(pack).find((c) => c.slug === 'physics');
const unit1 = () => phys().units.find((u) => u.number === 1);
const res = () => index.resources.find((r) => r.type === 'Practice_Set');

test('the objectives are exactly the ticket schema\'s, and the companion one is switched off', () => {
  const schema = JSON.parse(readFileSync(resolve(here, '../../../packages/generation-schema/schema/ticket.schema.json'), 'utf8'));
  const ids = schema.$defs.resource.properties.objectives.items.enum;
  assert.deepEqual(OBJECTIVES.map((o) => o.id).sort(), [...ids].sort());
  assert.ok(OBJECTIVES.find((o) => o.id === 'make-companion').off);
});

test('the library list filters by course and text and says which resources can be revised', () => {
  const all = listResources(index.resources);
  assert.equal(all.length, index.resources.length);
  assert.ok(listResources(index.resources, { course: 'geology' }).every((r) => r.course === 'geology'));
  const hit = listResources(index.resources, { text: 'acceleration practice' });
  assert.ok(hit.length >= 1 && hit.every((r) => /acceleration/i.test(r.title)));
  assert.equal(familyOf('Practice_Set').id, 'worksheet');
  assert.equal(familyOf('Nonsense'), null);
  assert.equal(all.find((r) => r.type === 'Practice_Set').canRevise, true);
});

test('a revision asks for the same files under the names the library already holds', { skip }, () => {
  const resource = res();
  const plan = planRevision({ resource, pack, course: phys(), unit: unit1(), objectives: ['correct-errors'], libreoffice: true });
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.outputs.map((o) => o.expectedName), resource.files.map((f) => f.path.split('\\').pop()));
  assert.deepEqual(plan.outputs.map((o) => o.role), resource.files.map((f) => f.role));
});

test('the ticket keeps the resource id, names the revision it starts from and follows the schema', { skip }, () => {
  const resource = res();
  const objectives = ['correct-errors', 'make-companion', 'improve-visual-design'];
  const plan = planRevision({ resource, pack, course: phys(), unit: unit1(), objectives, libreoffice: true });
  const t = buildRevisionTicket({ resource, plan, pack, course: phys(), unit: unit1(), objectives, jobId: '01M8VMBVZ04S1YT4S2B1D9CQWN', createdAt: '2026-12-04T12:00:00Z', pulled: true, device: 'SHULL-HOME', version: '0.1.0' });
  const r = t.resources[0];
  assert.equal(r.intent, 'revision');
  assert.equal(r.existing.resourceId, resource.resourceId);
  assert.equal(r.existing.revisionId, resource.files.find((f) => f.role === 'student').revisionId);
  assert.deepEqual(r.objectives, ['correct-errors', 'improve-visual-design'], 'the switched-off companion objective never reaches the ticket');
  assert.deepEqual(checkTicket(t), []);
});

test('make an answer key adds only the keys that are missing, named by WorkWork', { skip }, () => {
  const resource = { ...res(), files: res().files.filter((f) => f.role === 'student') };
  const plan = planRevision({ resource, pack, course: phys(), unit: unit1(), objectives: ['make-answer-key'], libreoffice: true });
  assert.deepEqual(plan.problems, []);
  const keys = plan.outputs.filter((o) => o.role === 'key');
  assert.equal(keys.length, resource.files.length);
  assert.ok(keys.every((k) => /Key/.test(k.expectedName) && !k.existing));
  const t = buildRevisionTicket({ resource, plan, pack, course: phys(), unit: unit1(), objectives: ['make-answer-key'], jobId: '01M8VMBVZ04S1YT4S2B1D9CQWN', createdAt: '2026-12-04T12:00:00Z', pulled: true, device: 'x', version: '0.1.0' });
  assert.deepEqual(checkTicket(t), []);
  // A key already there for a format isn't made again; the missing format's key is.
  const full = res();
  const again = planRevision({ resource: full, pack, course: phys(), unit: unit1(), objectives: ['make-answer-key'], libreoffice: true });
  const had = full.files.filter((f) => f.role === 'key').map((f) => f.format);
  const added = again.outputs.filter((o) => !o.existing);
  assert.ok(added.every((o) => !had.includes(o.format)), 'no key is made twice');
  assert.equal(again.outputs.length, full.files.length + added.length);
});

test('a form the name can\'t classify, or a type with no template, stops the job instead of guessing', { skip }, () => {
  const odd = { ...res(), files: [{ ...res().files[0], topic: 'acceleration day 2 extra' }] };
  assert.match(planRevision({ resource: odd, pack, course: phys(), unit: unit1() }).problems[0], /can't tell/);
  assert.match(planRevision({ resource: { ...res(), type: 'Nonsense' }, pack, course: phys(), unit: unit1() }).problems[0], /no document type/);
});

test('a differentiated form keeps its descriptor on the ticket line', { skip }, () => {
  const f = res().files[0];
  const mod = { ...res(), files: [{ ...f, topic: `${f.topic} modified` }] };
  const plan = planRevision({ resource: mod, pack, course: phys(), unit: unit1() });
  assert.equal(plan.outputs[0].differentiation, 'Modified');
});

test('the prompt names the document, what to change, the notes, the current files and the exact names', { skip }, () => {
  const resource = res();
  const objectives = ['correct-errors'];
  const plan = planRevision({ resource, pack, course: phys(), unit: unit1(), objectives, libreoffice: true });
  const p = buildRevisionPrompt({ resource, course: phys(), unit: unit1(), plan, objectives, notes: 'Question 3 has the wrong unit.', jobFolder: '/outbox/<job-id>' });
  assert.match(p, /^Start with the Overseer/);
  assert.ok(p.includes(resource.title));
  assert.ok(p.includes('Correct errors'));
  assert.ok(p.includes('Question 3 has the wrong unit.'));
  // Claude Code works on copies in the job folder; the filed originals are never named (C9).
  for (const f of resource.files) {
    assert.ok(!p.includes(f.path), `the original ${f.path} isn't in the prompt`);
    assert.ok(p.includes(`/outbox/<job-id>/current/${f.path.split(/[\\/]/).pop()}`));
  }
  for (const o of plan.outputs) assert.ok(p.includes(o.expectedName));
  assert.ok(p.includes('/outbox/<job-id>'));
});
