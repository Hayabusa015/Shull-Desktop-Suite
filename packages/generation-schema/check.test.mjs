import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { checkTicket, checkReceipt } from './check.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const json = (p) => JSON.parse(readFileSync(join(here, p), 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, strictTypes: false });
addFormats(ajv);
const validate = {
  ticket: ajv.compile(json('schema/ticket.schema.json')),
  finished: ajv.compile(json('schema/finished.schema.json')),
  receipt: ajv.compile(json('schema/receipt.schema.json')),
  'file-request': ajv.compile(json('schema/file-request.schema.json')),
  'library-index': ajv.compile(json('schema/library-index.schema.json')),
};
const examples = readdirSync(join(here, 'examples')).filter((f) => f.endsWith('.json'));
const clone = (x) => structuredClone(x);
const valid = (kind, doc) => validate[kind](doc) || assert.fail(ajv.errorsText(validate[kind].errors));

test('every example passes its schema', () => {
  assert.ok(examples.length >= 9);
  for (const f of examples) {
    const doc = json(`examples/${f}`);
    assert.ok(validate[doc.kind], `${f}: unknown kind`);
    valid(doc.kind, doc);
  }
});

test('the four intents each have an example ticket, and each is sound', () => {
  const intents = new Set();
  for (const f of examples.filter((f) => f.startsWith('ticket-'))) {
    const t = json(`examples/${f}`);
    t.resources.forEach((r) => intents.add(r.intent));
    assert.deepEqual(checkTicket(t), [], f);
  }
  assert.deepEqual([...intents].sort(), ['companion', 'new', 'revision', 'variant']);
});

test('receipts and the finished marker point at their ticket by its exact bytes', () => {
  const bytes = readFileSync(join(here, 'examples/ticket-new.json'));
  const sha = createHash('sha256').update(bytes).digest('hex');
  const ticket = JSON.parse(bytes);
  assert.equal(json('examples/finished-new.json').ticketSha256, sha);
  for (const f of ['receipt-ready.json', 'receipt-partly-filed.json']) {
    assert.deepEqual(checkReceipt(json(`examples/${f}`), ticket, sha), [], f);
  }
});

test('the schema refuses what File Butler must refuse', () => {
  const t = json('examples/ticket-new.json');
  const refuse = (mutate, why) => { const x = clone(t); mutate(x); assert.equal(validate.ticket(x), false, why); };
  refuse((x) => { x.resources[0].sections = ['01.2']; }, 'padded section code');
  refuse((x) => { x.resources[0].outputs[0].expectedName = 'P1.2: Practice.docx'; }, 'illegal character in a name');
  refuse((x) => { x.resources[0].intent = 'revision'; }, 'revision without the existing resource');
  refuse((x) => { x.resources[0].existing = { resourceId: '01M8VMHBR0W5BJ7QTCDTF1WCM9', revisionId: '01M8VMPVH0WT67G4QRED9CZZGC' }; }, 'new with an existing resource');
  refuse((x) => { x.resources[0].sections = ['1.2', '1.3']; }, 'section scope with two sections');
  refuse((x) => { delete x.unit; }, 'no unit on a non-Reference');
  refuse((x) => { x.workwork.commit = 'abc1234'; }, 'short commit');
  refuse((x) => { x.notes = 'my notes'; }, 'notes never go in the ticket');
  refuse((x) => { x.resources[0].objectives = ['correct-errors']; }, 'objectives outside revision mode');
});

test('the checks catch what the schema cannot', () => {
  const t = json('examples/ticket-new.json');
  const codes = (mutate) => { const x = clone(t); mutate(x); valid('ticket', x); return checkTicket(x).map((p) => p.code); };
  assert.deepEqual(codes((x) => { x.resources[1].outputs[0].expectedName = 'p1.2 practice set - acceleration.docx'; }), ['duplicate-output']);
  assert.ok(codes((x) => { x.resources[0].sections = ['2.1']; }).includes('unknown-section'));
  assert.ok(codes((x) => { x.resources[1].line = 'r1'; }).includes('schema'));
  assert.ok(codes((x) => { x.resources[0].scope = 'course'; x.resources[0].sections = []; }).includes('unknown-type'));
  const v = json('examples/ticket-variant.json');
  delete v.resources[0].outputs[0].differentiation;
  assert.ok(checkTicket(v).some((p) => p.line === 'r1'));
});

// Names on a ticket are computed by WorkWork's own documentName(). When a WorkWork checkout is present
// (CI's .workwork, or ../WorkWork beside the suite), every example name must be exactly what it returns.
// A name is right for the WorkWork commit it was computed at, so the checkout must be at the tickets'
// workwork.commit (CI checks one out there: .workwork-examples).
const exampleCommit = json('examples/ticket-new.json').workwork.commit;
const head = (p) => { try { return execFileSync('git', ['-C', p, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } };
const checkouts = [process.env.WORKWORK_DIR, resolve(here, '../../.workwork-examples'), resolve(here, '../../.workwork'), resolve(here, '../../../WorkWork')]
  .filter((p) => p && existsSync(join(p, 'templates/shull_name.cjs')));
/** A WorkWork checkout at exactly this commit, if there is one: a name is right for the commit it was computed at. */
const at = (commit) => checkouts.find((p) => head(p) === commit);
const ww = at(exampleCommit);

test('example names match WorkWork documentName()', { skip: !ww && `no WorkWork checkout at ${exampleCommit.slice(0, 7)}` }, async () => {
  for (const f of examples.filter((f) => f.startsWith('ticket-'))) {
    const t = json(`examples/${f}`);
    // Exam names arrived in WorkWork after the unit examples' commit; each example is checked at its own commit.
    const dir = at(t.workwork.commit);
    if (!dir) { assert.ok(t.exam, `${f}: unit examples are all computed at ${exampleCommit.slice(0, 7)}`); continue; }
    const { curriculum, documentName } = await import(pathToFileURL(join(dir, 'app/curriculum.mjs')).href);
    const map = curriculum(readFileSync(join(dir, `courses/${t.course}/DECISIONS.md`), 'utf8'), t.course);
    const units = t.exam ? t.exam.units : [t.unit];
    const all = units.flatMap((n) => map.units.find((u) => u.unit === n)?.sections ?? assert.fail(`${f}: Unit ${n} isn't in ${t.course} DECISIONS.md`));
    const unit = t.exam ? null : map.units.find((u) => u.unit === t.unit);
    for (const r of t.resources) {
      const secs = r.sections.map((c) => all.find((s) => s.code === c) ?? assert.fail(`${f}: ${c} isn't in DECISIONS.md`));
      for (const o of r.outputs) {
        const name = t.exam
          ? documentName({ course: t.course, type: t.type, scope: t.exam.scope, units: t.exam.units, version: o.version, key: o.role === 'key', extension: o.format })
          : documentName({
            course: t.course, type: t.type, unit: t.unit, sections: r.sections,
            topic: secs.length === 1 ? secs[0].short : undefined, unitTitle: unit.short,
            version: o.version, key: o.role === 'key', extension: o.format, descriptor: o.differentiation,
          });
        assert.equal(o.expectedName, name, `${f} ${o.line}`);
      }
    }
  }
});

test('a file request names the job, its ticket and one request; nothing else is allowed', () => {
  const r = json('examples/file-request.json');
  valid('file-request', r);
  for (const bad of [{ ...r, requestId: 'x' }, { ...r, ticketSha256: 'abc' }, { ...r, extra: 1 }, { ...r, kind: 'receipt' }]) {
    assert.equal(validate['file-request'](bad), false);
  }
  const rec = { ...json('examples/receipt-ready.json'), fileRequestId: r.requestId };
  valid('receipt', rec);
  assert.equal(validate.receipt({ ...rec, fileRequestId: 'nope' }), false);
});

test('an exam ticket has no unit, an exam block, and sections only from the units it covers', () => {
  const t = json('examples/ticket-exam.json');
  valid('ticket', t);
  assert.deepEqual(checkTicket(t), []);
  const refuse = (mutate, why) => { const x = clone(t); mutate(x); assert.equal(validate.ticket(x), false, why); };
  refuse((x) => { x.exam.units = [1]; }, 'an exam covers two or more units');
  refuse((x) => { x.exam.scope = 'quarterly'; }, 'only midterm or final');
  refuse((x) => { x.exam.schoolYear = '2026'; }, 'school year as 2026-27');
  refuse((x) => { delete x.exam; }, 'without an exam block a ticket needs a unit');
  const problems = (mutate) => { const x = clone(t); mutate(x); return checkTicket(x).map((p) => p.message); };
  assert.match(problems((x) => { x.resources[0].sections.push('5.1'); }).join(' '), /5\.1 isn't in the units this exam covers/);
  assert.match(problems((x) => { x.unit = 1; }).join(' '), /no single unit/);
  assert.match(problems((x) => { x.type = 'Practice_Set'; }).join(' '), /Only a study guide or a test/);
  assert.match(problems((x) => { x.resources[0].scope = 'final'; }).join(' '), /midterm-level/);
  const unitTicket = json('examples/ticket-new.json');
  unitTicket.resources[0].scope = 'midterm';
  assert.match(checkTicket(unitTicket).map((p) => p.message).join(' '), /Only an exam ticket/);
});
