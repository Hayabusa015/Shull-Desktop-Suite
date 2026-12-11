import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TEMPLATES, planJob, buildTicket, buildPrompt, newJobId, formsFor, optionsFor, canTicket } from '../src/create/job.mjs';
import { loadCourses, courseList } from '../src/core/workwork.mjs';
import { loadGallery } from '../src/create/gallery.mjs';
import { checkTicket } from '../../../packages/generation-schema/check.mjs';
import { nodeSys, workworkDir, dataUrl } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const schemaDir = resolve(here, '../../../packages/generation-schema');
const ww = workworkDir();
const skip = ww ? false : 'no WorkWork checkout (set WORKWORK_DIR)';

let pack, validate, gallery;
before(async () => {
  if (!ww) return;
  pack = await loadCourses(nodeSys(), ww, dataUrl);
  gallery = await loadGallery(nodeSys(), ww);
  const req = createRequire(join(schemaDir, 'package.json'));
  const Ajv2020 = req('ajv/dist/2020.js');
  const addFormats = req('ajv-formats');
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, strictTypes: false });
  addFormats(ajv);
  validate = ajv.compile(JSON.parse(readFileSync(join(schemaDir, 'schema/ticket.schema.json'), 'utf8')));
});

const phys = () => courseList(pack).find((c) => c.slug === 'physics');
const unit1 = () => phys().units.find((u) => u.number === 1);
const ticketFor = (plan, familyId, extra = {}) => buildTicket({
  plan, pack, course: phys(), unit: unit1(), familyId, jobId: newJobId(Date.UTC(2026, 11, 4), (n) => new Uint8Array(n).fill(7)),
  createdAt: '2026-12-04T12:00:00Z', pulled: true, device: 'SHULL-HOME', ...extra,
});
const base = (o = {}) => ({ pack, course: phys(), unit: unit1(), codes: ['1.2', '1.3'], split: 'each', familyId: 'worksheet', libreoffice: true, ...o });

test('every template here has a real WorkWork type and a preview family', { skip }, () => {
  for (const [id, t] of Object.entries(TEMPLATES)) {
    assert.ok(pack.types.includes(t.type), `${id}: ${t.type} is not in NAMING.md`);
    assert.ok(gallery.families.some((f) => f.id === id), `${id} is not in WorkWork's preview catalog`);
    assert.ok(canTicket(id, pack));
  }
  assert.equal(canTicket('nonsense', pack), false);
});

test('names come from WorkWork: one per section, with key and PDF', { skip }, () => {
  const plan = planJob(base({ forms: { key: true } }));
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.resources.length, 2);
  assert.deepEqual(plan.resources[0].outputs.map((o) => o.expectedName), [
    'P1.2 Practice Set - Acceleration.docx', 'P1.2 Practice Set - Acceleration.pdf',
    'P1.2 Practice Set Key - Acceleration.docx', 'P1.2 Practice Set Key - Acceleration.pdf']);
  assert.equal(plan.resources[1].outputs[0].expectedName, 'P1.3 Practice Set - Motion Graphs.docx');
});

test('combined is one unit-level document named for the unit', { skip }, () => {
  const plan = planJob(base({ split: 'combined', familyId: 'notes' }));
  assert.equal(plan.resources.length, 1);
  assert.equal(plan.resources[0].scope, 'unit');
  assert.match(plan.resources[0].outputs[0].expectedName, /^P Unit 1 Guided Notes - 1D Motion\.docx$/);
  // one chosen section is section-level whatever the switch says
  const one = planJob(base({ codes: ['1.2'], split: 'combined' }));
  assert.equal(one.resources[0].scope, 'section');
});

test('A/B, Modified and Challenge are separate forms; none ticked means one form', { skip }, () => {
  const names = (forms) => planJob(base({ codes: ['1.2'], forms, libreoffice: false })).resources[0].outputs.map((o) => o.expectedName);
  assert.deepEqual(names({}), ['P1.2 Practice Set - Acceleration.docx', 'P1.2 Practice Set - Acceleration.pdf']);
  assert.deepEqual(names({ ab: true }).filter((n) => n.endsWith('.docx')), ['P1.2 Practice Set A - Acceleration.docx', 'P1.2 Practice Set B - Acceleration.docx']);
  assert.deepEqual(names({ modified: true, challenge: true }).filter((n) => n.endsWith('.docx')),
    ['P1.2 Practice Set - Acceleration.docx', 'P1.2 Practice Set - Acceleration Modified.docx', 'P1.2 Practice Set - Acceleration Challenge.docx']);
  // no LibreOffice: the PDF is welcome, not required
  const o = planJob(base({ codes: ['1.2'], libreoffice: false })).resources[0].outputs;
  assert.deepEqual(o.map((x) => x.required), [true, false]);
});

test('slides have no key; labs make a PDF; irrelevant options never appear', { skip }, () => {
  assert.ok(!formsFor('slide').some((f) => f.id === 'key'));
  assert.ok(formsFor('worksheet').some((f) => f.id === 'key'));
  const slide = planJob(base({ codes: ['1.2'], familyId: 'slide', forms: { key: true } }));
  assert.deepEqual(slide.resources[0].outputs.map((o) => [o.role, o.format]), [['student', 'pptx']]);
  const lab = planJob(base({ codes: ['1.2'], familyId: 'lab' }));
  assert.deepEqual(lab.resources[0].outputs.map((o) => o.format), ['pdf']);
  assert.equal(lab.resources[0].outputs[0].required, true);
  assert.ok(optionsFor('lab').some((o) => o.id === 'equipment'));
  assert.ok(!optionsFor('worksheet').some((o) => o.id === 'equipment'));
});

test('a name WorkWork refuses is a problem in its words, not a made-up name', { skip }, () => {
  const long = { ...unit1(), sections: unit1().sections.map((s) => ({ ...s, short: 'x'.repeat(80) })) };
  const plan = planJob(base({ unit: long, codes: ['1.2'] }));
  assert.ok(plan.problems.length);
  assert.match(plan.problems[0], /characters; the limit is/);
  assert.ok(plan.resources[0].outputs.every((o) => o.error && !o.expectedName));
});

test('the ticket passes the schema and the contract checks, and carries no notes', { skip }, () => {
  for (const [fam, forms, split] of [['worksheet', { key: true, ab: true }, 'each'], ['notes', { key: true, modified: true }, 'combined'], ['lab', { key: true }, 'each'], ['slide', {}, 'each']]) {
    const plan = planJob(base({ familyId: fam, forms, split }));
    const t = ticketFor(plan, fam);
    assert.ok(validate(t), `${fam}: ${JSON.stringify(validate.errors)}`);
    assert.deepEqual(checkTicket(t), [], fam);
    assert.equal(t.type, TEMPLATES[fam].type);
    assert.equal(t.template, fam);
  }
  const t = ticketFor(planJob(base({ forms: { key: true } })), 'worksheet');
  assert.equal(t.workwork.commit, pack.commit);
  assert.ok(!Object.keys(t).some((k) => /notes|prompt$/i.test(k)), 'notes live in the prompt, not the ticket');
});

test('job ids are valid ULIDs, in time order', () => {
  const rnd = (n) => new Uint8Array(n).fill(3);
  const a = newJobId(Date.UTC(2026, 11, 4, 12), rnd), b = newJobId(Date.UTC(2026, 11, 4, 12, 0, 1), rnd);
  assert.match(a, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.ok(a < b);
  assert.match(newJobId(), /^[0-9A-HJKMNP-TV-Z]{26}$/);
});

test('the prompt starts at the Overseer, points at WorkWork, names every file, and includes the notes', { skip }, () => {
  const family = gallery.families.find((f) => f.id === 'worksheet');
  const plan = planJob(base({ forms: { key: true } }));
  const p = buildPrompt({
    family, course: phys(), unit: unit1(), plan, jobFolder: 'C:\\Users\\M\\Documents\\Shull\\Content Factory Outbox\\JOB',
    notes: { overall: 'Keep it to one page.', sections: { '1.3': 'Use a v-t graph.', '1.2': '' } },
    options: { difficulty: 'Harder', questions: ['Calculations', 'Short answer'], length: '' },
    optionDefs: optionsFor('worksheet'),
  });
  assert.match(p, /^Start with the Overseer \(`\.claude\/agents\/overseer\.md`\)/);
  assert.match(p, /templates\/worksheet\//);
  assert.match(p, /`build-document` skill/);
  assert.match(p, /Keep it to one page\./);
  assert.match(p, /- 1\.3 Position-Velocity-Acceleration Graphing: Use a v-t graph\./);
  assert.doesNotMatch(p, /1\.2 Acceleration & Kinematic Equations: /);
  assert.match(p, /Difficulty: Harder/);
  assert.match(p, /Question types: Calculations, Short answer/);
  assert.doesNotMatch(p, /Length:/, 'an unset option is not mentioned');
  for (const r of plan.resources) for (const o of r.outputs) assert.ok(p.includes(o.expectedName), o.expectedName);
  assert.match(p, /Content Factory Outbox\\JOB/);
  assert.doesNotMatch(p, /^#+ .*Rules?$/m, 'WorkWork\'s rules are pointed at, never pasted');
});
