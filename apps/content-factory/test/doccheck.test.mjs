/* The document check (run/doccheck.mjs): the real script on real files made here, and what a run does with its answer. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCRIPT, CHECK_SCRIPT, CHECK_RESULT, checkCommand, readCheck, stopWords } from '../src/run/doccheck.mjs';
import { PLAN_FILE, cleanBlocks, planFile, specFile } from '../src/create/pageplan.mjs';
import { createControl } from '../src/run/control.mjs';
import { emptyQueue, readJobFolder } from '../src/run/runner.mjs';
import { runChecks } from '../src/review/review.mjs';
import { nodeSys, workworkDir } from './helpers.mjs';

const ticket = JSON.parse(readFileSync(new URL('../../../packages/generation-schema/examples/ticket-new.json', import.meta.url)));
const outputs = ticket.resources.flatMap((r) => r.outputs);
const ww = workworkDir();
const has = (mod) => { try { execFileSync('python3', ['-c', `import ${mod}`], { stdio: 'ignore' }); return true; } catch { return false; } };
const skip = !ww ? 'no WorkWork checkout' : has('pymupdf') ? false : 'no PyMuPDF';

/** Make one job folder from a small recipe and run the script the way the app does. */
function look(files, course = 'physics', plan = null, spec = null) {
  const dir = mkdtempSync(join(tmpdir(), "CF Matt's é "));
  if (plan) writeFileSync(join(dir, PLAN_FILE), JSON.stringify(planFile(plan)));
  if (spec) writeFileSync(join(dir, specFile('r1')), typeof spec === 'string' ? spec : JSON.stringify(spec));
  writeFileSync(join(dir, 'job.json'), JSON.stringify({ course, resources: [{ line: 'r1', outputs: files.map((f) => ({ expectedName: f.name, role: f.role, format: f.name.split('.').pop() })) }] }));
  writeFileSync(join(dir, 'recipe.json'), JSON.stringify(files));
  execFileSync('python3', ['-c', `
import json, os, sys, zipfile
d, ww = sys.argv[1:]
for f in json.load(open(os.path.join(d, "recipe.json"))):
    p = os.path.join(d, f["name"])
    if f["name"].endswith(".pdf"):
        import pymupdf
        doc = pymupdf.open()
        for runs in f["pages"]:
            page = doc.new_page()
            for i, r in enumerate(runs):
                font = r.get("font", "Archivo-Regular.ttf")
                kw = dict(fontname="F%d" % i, fontfile=os.path.join(ww, "brand", "fonts", font)) if font.endswith(".ttf") else dict(fontname=font)
                page.insert_text((r.get("x", 72), r.get("y", 90 + 20 * i)), r["text"], fontsize=11, **kw)
            if f.get("rotate"): page.set_rotation(f["rotate"])
        doc.save(p)
    elif f["name"].endswith(".docx"):
        with zipfile.ZipFile(p, "w") as z:
            w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
            z.writestr("word/document.xml", "<w:document %s><w:body>%s</w:body></w:document>" % (w, "".join('<w:p><w:r><w:rPr><w:rFonts w:ascii="%s"/></w:rPr><w:t>%s</w:t></w:r></w:p>' % (f.get("font", "Trade Gothic Next"), t) for t in f["lines"])))
    elif f["name"].endswith(".pptx"):
        with zipfile.ZipFile(p, "w") as z:
            a = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
            z.writestr("ppt/slides/slide1.xml", "<x %s>%s</x>" % (a, "".join('<a:p><a:r><a:rPr><a:latin typeface="%s"/></a:rPr><a:t>%s</a:t></a:r></a:p>' % (f["font"], t) for t in f["lines"])))
`, dir, ww]);
  writeFileSync(join(dir, CHECK_SCRIPT), SCRIPT);
  const stdout = execSync(checkCommand('python3', dir), { cwd: ww, encoding: 'utf8' });
  return { dir, ...readCheck({ stdout }) };
}
const LONG = 'A cart rolls down a frictionless incline and its speed is measured at the bottom of the track';
const kinds = (r) => r.found.map((p) => `${p.level}:${p.kind}`);

test('a good set passes: brand font, matching Word file, θ from the physics fallback', { skip }, () => {
  const r = look([{ name: 'a.docx', role: 'student', lines: [LONG] }, { name: 'a.pdf', role: 'student', pages: [[{ text: LONG }]] }]);
  assert.equal(r.error, undefined);
  assert.deepEqual([r.looked, r.found], [2, []]);
});

test('text in another font is stopped in a PDF, a Word file and a deck; a lone symbol is only worth a look', { skip }, () => {
  assert.deepEqual(kinds(look([{ name: 'a.pdf', role: 'student', pages: [[{ text: LONG, font: 'helv' }]] }])), ['stop:font']);
  assert.deepEqual(kinds(look([{ name: 'a.docx', role: 'student', font: 'Calibri', lines: [LONG] }])), ['stop:font']);
  const deck = look([{ name: 'a.pptx', role: 'student', font: 'Aptos', lines: [LONG] }]);
  assert.match(deck.found[0].words, /100% of its text is in Aptos, not Trade Gothic Next or Archivo/);
  assert.deepEqual(kinds(look([{ name: 'a.pdf', role: 'student', pages: [[{ text: LONG }, { text: '+', font: 'helv' }]] }])), ['look:font']);
});

test("the key's handwriting is allowed on the key and nowhere else", { skip }, () => {
  const page = [[{ text: LONG }, { text: LONG, font: 'PatrickHand-Regular.ttf' }]];
  assert.deepEqual(kinds(look([{ name: 'k.pdf', role: 'key', pages: page }])), []);
  assert.deepEqual(kinds(look([{ name: 's.pdf', role: 'student', pages: page }])), ['stop:font']);
});

test('a student page with ANSWER KEY, PROVISIONAL or a placeholder is stopped; a key may say ANSWER KEY', { skip }, () => {
  for (const [text, kind] of [['ANSWER KEY', 'student'], ['PROVISIONAL title', 'student'], ['TODO add a graph', 'placeholder']]) {
    assert.deepEqual(kinds(look([{ name: 's.pdf', role: 'student', pages: [[{ text: LONG }, { text }]] }])), [`stop:${kind}`], text);
  }
  assert.deepEqual(kinds(look([{ name: 'k.pdf', role: 'key', pages: [[{ text: LONG }, { text: 'ANSWER KEY' }]] }])), []);
});

test('text off the page, a blank page and an old PDF are found, and a rotated page is not mistaken for one', { skip }, () => {
  const off = look([{ name: 's.pdf', role: 'student', pages: [[{ text: LONG }, { text: LONG, x: 400 }]] }]);
  assert.deepEqual(kinds(off), ['stop:edge']);
  assert.match(off.found[0].words, /off page 1/);
  assert.deepEqual(kinds(look([{ name: 's.pdf', role: 'student', rotate: 90, pages: [[{ text: LONG, y: 780 }]] }])), []);
  assert.deepEqual(kinds(look([{ name: 's.pdf', role: 'student', pages: [[{ text: LONG }], []] }])), ['look:blank']);
  const pdf = { name: 'a.pdf', role: 'student', pages: [[{ text: LONG }]] };
  const old = look([{ name: 'a.docx', role: 'student', lines: [LONG, 'Question seven was rewritten yesterday'] }, pdf]);
  assert.deepEqual(kinds(old), ['stop:stale']);
  assert.match(old.found[0].words, /doesn't match a\.docx/);
  assert.deepEqual(kinds(look([{ name: 'a.docx', role: 'student', lines: [LONG, '14.75'] }, pdf])), ['look:stale'], 'one changed number is shown, not stopped');
});

test('a file that will not open is stopped, and a computer that cannot run the check says why', { skip }, () => {
  const r = look([{ name: 'a.txt', role: 'student' }]);
  assert.equal(r.looked, 0);
  assert.match(readCheck({ stdout: '', stderr: "Traceback\n'py' is not recognized" }).error, /not recognized/);
  assert.match(readCheck(null).error, /no answer/);
});

/* ---------- what a run does with the answer ---------- */
const bad = { looked: 8, found: [{ file: 'x.pdf', kind: 'font', level: 'stop', words: '93% of its text is in Inter "$(calc)`.' }, { file: 'x.pdf', kind: 'blank', level: 'look', words: 'Blank page: 2' }] };
const good = { looked: 8, found: [] };
function fixture(t, { autoFinish = true, provider } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'cf-doc-')), workwork = join(home, 'ww'), outbox = join(home, 'out');
  mkdirSync(workwork, { recursive: true });
  writeFileSync(join(workwork, 'AGENTS.md'), 'factory-template-v1');
  const base = nodeSys({ home, platform: 'win32' });
  const f = { lines: [], answers: [], asked: 0, dir: join(outbox, ticket.jobId), template: { code: 0, stdout: 'Template check passed', stderr: '' } };
  const sys = { ...base, exec: async (cmd, o) => {
    if (cmd.includes('check_factory_template')) return f.template;
    if (cmd.includes('b64decode')) { f.asked += 1; const a = f.answers.shift() ?? good; if (a instanceof Error) throw a; return { code: 0, stdout: `\nCHECK ${JSON.stringify(a)}\n`, stderr: '' }; }
    return base.exec(cmd, o);
  } };
  const exits = [];
  const pty = { spawn: () => ({ onExit: (x) => exits.push(x), onError() {}, onData() {}, write: async (l) => f.lines.push(l), kill: async () => {} }) };
  f.ctl = createControl({ sys, pty, queue: emptyQueue(), where: () => ({ outbox, workwork, claude: 'claude', python: 'py -3' }), saveQueue: async () => {}, autoFinish: () => autoFinish, pollMs: 1e6, standing: f.standing });
  t.after(() => f.ctl.dispose());
  f.start = () => f.ctl.submit(ticket, 'prompt', { provider });
  f.make = (list = outputs) => { for (const o of list) writeFileSync(join(f.dir, o.expectedName), 'example'); };
  f.marker = () => writeFileSync(join(f.dir, '.done.json'), '{"done":true}');
  f.end = async (code = 0) => { const n = f.lines.length; exits.at(-1)({ exitCode: code }); for (let i = 0; i < 300 && f.ctl.running && f.lines.length === n; i++) await new Promise((r) => setTimeout(r, 10)); await new Promise((r) => setTimeout(r, 30)); };
  f.job = () => readJobFolder(sys, f.dir);
  return f;
}

test('a job the document check stops goes back to its creator once by itself, then is handed over', async (t) => {
  const f = fixture(t); f.answers = [bad, good];
  await f.start(); f.make(); f.marker();
  assert.match(f.lines[0], /run the Python script \.document-check\.py in the job folder/);
  assert.ok(existsSync(join(f.dir, CHECK_SCRIPT)));
  await f.end();
  assert.equal(f.ctl.running, ticket.jobId, 'still running: it was sent back');
  assert.match(f.lines[1], /--resume .*stopped this job last time: x\.pdf: 93 of its text is in Inter/);
  assert.doesNotMatch(f.lines[1].slice(0, -1), /[\r\n"`]|\$\(/);
  assert.equal(existsSync(join(f.dir, '.done.json')), false, 'the old marker cannot close the new session');
  assert.equal(existsSync(join(f.dir, 'finished.json')), false, 'File Butler still waits');
  f.marker(); await f.end();
  assert.equal(f.ctl.running, null);
  const job = await f.job();
  assert.equal(job.finished.outcome, 'completed');
  assert.deepEqual(job.docCheck.found, []);
  assert.equal(runChecks(job).find((c) => c.id === 'inside').state, 'pass');
});

test('what it still finds the second time never holds the job: Review shows it', async (t) => {
  const f = fixture(t); f.answers = [bad, bad];
  await f.start(); f.make(); f.marker(); await f.end(); f.marker(); await f.end();
  assert.equal(f.ctl.running, null); assert.equal(f.lines.length, 2, 'sent back only once');
  const job = await f.job(), row = runChecks(job).find((c) => c.id === 'inside');
  assert.equal(job.finished.outcome, 'completed');
  assert.equal(row.state, 'fail');
  assert.match(row.detail, /Inter.*Worth a look: x\.pdf: Blank page: 2/);
});

test('a missing file is sent back once too, and a second time the job stops with the reason', async (t) => {
  const f = fixture(t);
  await f.start(); f.make(outputs.slice(1)); f.marker(); await f.end();
  assert.match(f.lines[1], /A required file is missing/);
  f.marker(); await f.end();
  assert.equal(f.lines.length, 2);
  assert.equal((await f.job()).finished.outcome, 'failed');
  assert.match(f.ctl.queue.runs[ticket.jobId].startError.message, /missing.*Resume to correct/);
  assert.equal(f.asked, 0);
});

test('nothing is sent back when Matt ended the session himself or closes sessions himself: it stops, and Resume goes on', async (t) => {
  const f = fixture(t); f.answers = [bad, bad];
  await f.start(); f.make(); await f.end();
  assert.equal(f.lines.length, 1);
  assert.equal((await f.job()).finished.outcome, 'failed');
  await f.ctl.resume(ticket.jobId); await f.end();
  assert.equal((await f.job()).finished.outcome, 'completed', 'the second time Review has it');
  const g = fixture(t, { autoFinish: false }); g.answers = [bad];
  await g.start(); g.make(); g.marker(); await g.end();
  assert.equal(g.lines.length, 1);
  assert.equal((await g.job()).finished.outcome, 'failed');
});

test('a check that cannot run holds nothing up, and Review says so', async (t) => {
  const f = fixture(t); f.answers = [{ error: 'Python is missing pymupdf' }];
  await f.start(); f.make(); f.marker(); await f.end();
  const job = await f.job(), row = runChecks(job).find((c) => c.id === 'inside');
  assert.equal(job.finished.outcome, 'completed');
  assert.equal(row.state, 'info'); assert.match(row.detail, /pip install pymupdf/);
  const g = fixture(t); g.answers = [new Error('timed out')];
  await g.start(); g.make(); g.marker(); await g.end();
  assert.equal((await g.job()).finished.outcome, 'completed');
});

test('a Codex job is sent back the same way, on its own files', async (t) => {
  const f = fixture(t, { provider: 'codex' }); f.answers = [bad, good];
  await f.start(); f.make(); f.marker(); await f.end();
  assert.equal(f.lines.length, 2);
  assert.match(f.lines[1], /Get-Command codex.*stopped this job last time/);
  f.marker(); await f.end();
  assert.equal((await f.job()).finished.outcome, 'completed');
});

test('an answer from an earlier attempt is not shown for this one', async (t) => {
  const f = fixture(t);
  await f.start(); f.make(); f.marker(); await f.end();
  const p = join(f.dir, CHECK_RESULT);
  writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p)), attempt: 7 }));
  assert.equal((await f.job()).docCheck, null);
  assert.equal(stopWords(null), '');
});

/* ---------- a page Matt laid out (create/pageplan.mjs) ---------- */
const QS = ['A cart rolls down the incline and stops', 'Predict which fossil sinks faster', 'Explain why copper conducts well'];
const PLAN = { id: 't', name: 'Three and a table', course: 'chemistry', pages: 1, blocks: cleanBlocks([{ kind: 'remember', n: 2 }, { kind: 'questions', n: 3 }, { kind: 'table', n: 4, cols: 2, example: true }], 'chemistry') };
const SPEC = () => ({ course: 'chemistry', sectionsContent: [{ code: '1.2', concept: { summary: 's', keyIdeas: ['a', 'b'] }, questions: QS.map((prompt) => ({ prompt })),
  blocks: [{ kind: 'table', headers: ['Metal', 'Density'], blankCols: [], rows: [['Zinc', '7.1']] }, { kind: 'table', headers: ['Metal', 'Density'], blankCols: [1], rows: 4 }] }] });
const PAGE = [...QS, 'Metal', 'Density', 'WORKED EXAMPLE Zinc 7.1'].map((text) => ({ text }));
const held = (spec, pages = [PAGE], plan = PLAN) => look([{ name: 'a.pdf', role: 'student', pages }], 'chemistry', plan, spec).found.filter((p) => p.kind === 'plan').map((p) => (assert.equal(p.level, 'stop'), p.words));
const but = (f) => { const s = SPEC(); f(s.sectionsContent[0]); return s; };

test('a sheet is held to the page plan: what is on it, how much of it, in which order', { skip }, () => {
  assert.deepEqual(held(SPEC()), []);
  assert.deepEqual(held(but((s) => { s.questions.pop(); })), ['The template "Three and a table" asks for 3 problems, and this page has 2.']);
  assert.deepEqual(held(but((s) => { delete s.concept; s.priorKnowledge = { items: ['x'] }; })), ['The template "Three and a table" has Remember box, and this page doesn\'t.', 'The template "Three and a table" has no What they already know, and this page does.']);
  assert.deepEqual(held(but((s) => { s.blocks[1].rows = 5; s.blocks[1].headers.push('Colour'); })), ['The template "Three and a table" asks for 4 rows in Fill-in table, and this page has 5.', 'The template "Three and a table" asks for 2 columns in Fill-in table, and this page has 3.']);
  assert.match(held(but((s) => { s.blocks.shift(); s.blocks.push({ kind: 'match', terms: ['a', 'b', 'c'] }); }))[0], /goes on with .*Fill-in table, and this page has Fill-in table, Match/);
});

test('a sheet that runs over its pages, or keeps the wrong spec or none, is stopped too', { skip }, () => {
  assert.deepEqual(held(SPEC(), [PAGE, [{ text: LONG }]]), ['It runs to 2 pages, and the template "Three and a table" allows 1.']);
  assert.deepEqual(held(SPEC(), [PAGE, [{ text: LONG }]], { ...PLAN, pages: 0 }), []);
  assert.match(held(null)[0], /\.page-spec\.r1\.json isn't in the job folder/);
  assert.match(held('not json')[0], /isn't a worksheet spec/);
  assert.match(held(SPEC(), [[{ text: LONG }]])[0], /isn't the spec this document was built from/);
});

test('without a page plan nothing is asked of a sheet\'s layout, and a key is never held to it', { skip }, () => {
  assert.deepEqual(held(null, [PAGE], null), []);
  assert.deepEqual(look([{ name: 'k.pdf', role: 'key', pages: [PAGE, PAGE] }], 'chemistry', PLAN).found, []);
});
