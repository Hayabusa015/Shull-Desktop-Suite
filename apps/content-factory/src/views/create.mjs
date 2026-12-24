/* Create tab: template, course and unit, sections, notes and options, the preview; midterm and final exams.
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { APP } from '../core/name.mjs';
import { providerTabs } from '../core/ui.mjs';
import { courseList } from '../core/workwork.mjs';
import { checkTicket } from '../check.mjs';
import { planJob, buildTicket, buildPrompt, formsFor, optionsFor, canTicket, jobPictureStyle } from '../create/job.mjs';
import { standingFor } from '../create/standing.mjs';
import { EXAM_LABEL, EXAM_KINDS, DIFFICULTY, PHYSICS_WRITTEN_FIT, examOptions, tickedKinds, schoolYear, examFolder, planExam, buildExamTicket, buildExamPrompt } from '../create/exam.mjs';
import { indexLibrary, splitFor, validCodes, summary } from '../create/pick.mjs';
import { templateFor } from '../content/templates.mjs';
import { REF_ACCEPT, REF_LIMITS, checkRef, refKind, sizeWords } from '../create/refs.mjs';
import { wantsPictures, cleanCap, usageEstimate } from '../run/pictures.mjs';

export function install(app) {
  const { $, COURSE_ICON, currentUnit, esc, icon, keep, renderMain, state, noPack } = app;
  // From other parts of the page, looked up when called.
  const galleryView = (...a) => app.galleryView(...a);
  const genButton = (...a) => app.genButton(...a);
  const generateButton = (...a) => app.generateButton(...a);

  function createView() {
    if (!state.pack) {
      return `<h1 class="page-title">New document</h1>${noPack()}`;
    }
    if (state.maker.screen) return app.makerView();
    const { course, unit } = currentUnit();
    if (!unit) return '<h1 class="page-title">New document</h1><p class="lede">No units were found in Ember.</p>';
    if (isExam()) return `<div data-course="${course.slug}">${createHead()}${examView(course)}</div>`;
    if (state.exam === 'whole') return `<div data-course="${course.slug}">${createHead()}${unitView(course, unit)}${app.wholeView(course, unit)}</div>`;
    return `<div data-course="${course.slug}">${createHead()}
      ${app.ownView(course)}
      ${galleryView(course)}
      ${unitView(course, unit)}
      ${sectionsView(course, unit)}
      ${jobView(course, unit)}
      ${pickBar(course, unit)}
    </div>`;
  }

  const isExam = () => state.exam === 'midterm' || state.exam === 'final';
  /** The page title and the Unit / Midterm / Final switch. */
  function createHead() {
    return `<div class="gal-head"><h1 class="page-title">New document</h1>
      <div class="seg examseg" role="group" aria-label="One template for a unit, a whole unit, or a midterm or final exam">${[['unit', 'Unit'], ['whole', 'Whole unit'], ['midterm', 'Midterm'], ['final', 'Final']].map(([v, l]) => `<button data-act="exam-mode" data-v="${v}" aria-pressed="${state.exam === v}">${l}</button>`).join('')}</div></div>`;
  }

  const exists = () => (state.library?.ok ? indexLibrary(state.library.resources) : null);
  const codesFor = (course, unit) => validCodes(unit, state.codes[`${course.slug}:${unit.number}`]);
  /** The template of his own the job is laid out by (views/maker.mjs), and what the chosen template is called. */
  const own = (course) => app.ownTemplate(course);
  const familyName = (course) => own(course)?.name ?? state.gallery?.families?.find((f) => f.id === state.template)?.name ?? null;
  /** A template of his is one page's layout, so every section has a document of its own. */
  const splitNow = (course) => (own(course) ? 'each' : splitFor(state.template, state.split));

  const courseChips = (course) => courseList(state.pack).map((c) => `<button class="cchip" data-course="${c.slug}" data-act="course" data-c="${c.slug}" aria-pressed="${c.slug === course.slug}">${icon(COURSE_ICON[c.slug], { size: 16, duo: true })}${esc(c.name)}</button>`).join('');

  /* ---------- midterm and final exams (WorkWork SHULL-CHG-0165, 0166, 0169, 0171) ---------- */
  /** Each course keeps one selection and one set of options for its midterm and another for its final. */
  const examKey = (course) => `${course.slug}:${state.exam}`;
  const examPicksFor = (course) => state.examPicks[examKey(course)] ?? (state.exam === 'midterm' ? state.examPicks[course.slug] : null) ?? {};
  const examOptsFor = (course) => examOptions(course, state.examOpts[examKey(course)]);
  const examNotesFor = (course) => state.examNotes[examKey(course)] ?? '';
  /** Change one exam option ("mc.count", "written.versions", "study"...). A slider updates in place so it keeps the pointer. */
  function setExamOpt(course, path, value, redraw = false) {
    const cur = examOptsFor(course);
    const [a, b] = path.split('.');
    const next = b ? { ...cur, [a]: { ...cur[a], [b]: value } } : { ...cur, [a]: value };
    state.examOpts = { ...state.examOpts, [examKey(course)]: examOptions(course, next) };
    keep('examOpts', state.examOpts);
    if (redraw) { renderMain(); return; }
    const o = state.examOpts[examKey(course)];
    const range = $(`input[type="range"][data-xopt="${path}"]`);
    if (range) range.style.setProperty('--range-fill', `${(Number(range.value) - Number(range.min)) / (Number(range.max) - Number(range.min)) * 100}%`);
    const out = $(`[data-xout="${path}"]`);
    if (out && b === 'count') out.textContent = String(o[a].count);
    if (out && b === 'difficulty') out.textContent = `${o[a].difficulty} · ${DIFFICULTY[o[a].difficulty]}`;
    const w = $(`[data-xwarn="${a}"]`);
    if (w) { const over = a === 'written' && course.slug === 'physics' && o.written.count > PHYSICS_WRITTEN_FIT; w.hidden = !over; w.innerHTML = over ? `${icon('warn', { size: 14 })}${o.written.count} problems may not fit the 2-page limit.` : ''; }
    if (!$('#preview') && !examPlanless(course)) { renderMain(); return; }
    renderPreview();
    const bar = $('.pickbar'); if (bar) bar.outerHTML = examPickBar(course);
  }
  const slider = (path, v, { min, max }, label, out) => `<label class="xslide"><span>${esc(label)}</span>
      <input type="range" min="${min}" max="${max}" step="1" value="${v}" style="--range-fill:${(v - min) / (max - min) * 100}%" data-xopt="${path}" aria-label="${esc(label)}" /><output data-xout="${path}">${esc(out)}</output></label>`;

  function examView(course) {
    const label = EXAM_LABEL[state.exam];
    const picks = examPicksFor(course);
    const o = examOptsFor(course);
    const units = course.units.filter((u) => u.sections.length).map((u, i) => {
      const on = (picks[u.number] ?? []).filter((c) => u.sections.some((s) => s.code === c));
      const state_ = on.length === 0 ? 'none' : on.length === u.sections.length ? 'all' : 'some';
      return `<li class="xunit ${state_}" style="--i:${i}">
        <button class="xuhead" data-act="xunit" data-u="${u.number}" aria-pressed="${state_ !== 'none'}">
          <span class="tick">${state_ === 'all' ? icon('check', { size: 16 }) : state_ === 'some' ? '<i class="part"></i>' : ''}</span>
          <span class="ucode">U${u.number}</span><span class="utitle">${esc(u.title)}</span>
          <span class="umeta">${on.length ? `${on.length} of ${u.sections.length}` : `${u.sections.length} section${u.sections.length === 1 ? '' : 's'}`}</span></button>
        <div class="xsecs">${u.sections.map((s) => `<button class="xsec" data-act="xsec" data-u="${u.number}" data-code="${esc(s.code)}" aria-pressed="${on.includes(s.code)}" title="${esc(s.title)}"><b>${esc(s.code)}</b> ${esc(s.short || s.title)}</button>`).join('')}</div></li>`;
    }).join('');
    const sel = planExam({ pack: state.pack, course, scope: state.exam, picks, kindId: 'study-guide', opts: o }).selection;
    const card = (k, body) => {
      const K = EXAM_KINDS[k], on = k === 'study-guide' ? o.study : o[k].on;
      return `<div class="kcard${on ? ' on' : ''}"><button class="khead" data-act="xtick" data-k="${k}" aria-pressed="${on}">
          <span class="tick">${on ? icon('check', { size: 16 }) : ''}</span><b>${esc(K.name)}</b><span>${esc(K.blurb)}</span></button>
        ${on ? `<div class="kbody">${body}</div>` : ''}</div>`;
    };
    const testBody = (k) => {
      const K = EXAM_KINDS[k], t = o[k];
      const vers = K.versions.max > 1 ? `<div class="xvers"><span>Versions</span><div class="seg" role="group" aria-label="Written test versions">${[1, 2, 3].map((n) => `<button data-act="xvers" data-k="${k}" data-v="${n}" aria-pressed="${t.versions === n}">${'ABC'.slice(0, n).split('').join(', ')}</button>`).join('')}</div></div>`
        : '<div class="xvers"><span>Versions</span><span class="muted">A only (for Edulastic)</span></div>';
      const warn = k === 'written' && course.slug === 'physics' && t.count > PHYSICS_WRITTEN_FIT
        ? `<p class="xwarn" data-xwarn="${k}">${icon('warn', { size: 14 })}${t.count} problems may not fit the 2-page limit.</p>` : `<p class="xwarn" data-xwarn="${k}" hidden></p>`;
      return `${slider(`${k}.count`, t.count, K.count, `Number of ${K.count.noun}`, String(t.count))}${warn}
        ${slider(`${k}.difficulty`, t.difficulty, { min: 1, max: 5 }, 'Difficulty', `${t.difficulty} · ${DIFFICULTY[t.difficulty]}`)}${vers}`;
    };
    const studyBody = `<label class="chk"><input type="checkbox" data-xopt="studyKey" ${o.studyKey ? 'checked' : ''} /><span>Answer key<small>A separate key file</small></span></label>`;
    return `<p class="lede">Pick the units and sections the ${esc(label.toLowerCase())} covers, then tick what to make. Each thing you tick becomes its own job. Names and folders come from Ember.</p>
      <h2 class="sub">Course</h2>
      <div class="cchips" role="group" aria-label="Course">${courseChips(course)}</div>
      <div class="gal-head"><h2 class="sub">Units and sections on the ${esc(label.toLowerCase())}</h2>
        <div class="selbtns"><button class="btn" data-act="xnone" ${Object.values(picks).some((c) => c.length) ? '' : 'disabled'}>Clear</button></div></div>
      <p class="lede">Click a unit to take all of its sections, then click sections to leave some out. ${sel.codes.length ? `<span class="saved">${icon('check', { size: 14 })}Saved for the ${esc(course.name)} ${esc(label.toLowerCase())}: Units ${esc(sel.numbers.join(', '))}, ${sel.codes.length} sections.</span>` : ''}</p>
      <ul class="xunits">${units}</ul>
      <h2 class="sub">What to make</h2>
      <div class="kcards" role="group" aria-label="What to make">${card('study-guide', studyBody)}${card('mc', testBody('mc'))}${card('written', testBody('written'))}</div>
      ${examJobView(course)}
      ${examPickBar(course)}`;
  }

  /** One job per thing ticked: its plan, prompt and ticket. */
  function currentExams(course) {
    const year = schoolYear();
    const o = examOptsFor(course);
    const outbox = state.checks?.outbox?.dir ?? '';
    const jobFolder = `${outbox}${state.sys?.sep ?? '/'}<job-id>`;
    return tickedKinds(o).map((kindId) => {
      const plan = planExam({ pack: state.pack, course, scope: state.exam, picks: examPicksFor(course), kindId, opts: o, libreoffice: !!state.checks?.libreoffice?.ok });
      if (plan.problems.length) return { kindId, plan, year, problems: plan.problems, prompt: '', shown: null };
      const prompt = buildExamPrompt({ course, scope: state.exam, year, kindId, plan, notes: examNotesFor(course), jobFolder, refs: refsFor(examRefsKey(course)), sep: state.sys?.sep ?? '/' });
      const args = { plan, pack: state.pack, course, scope: state.exam, year, kindId, device: state.device };
      const real = buildExamTicket({ ...args, jobId: '0'.repeat(26), createdAt: new Date().toISOString(), pulled: true });
      const shown = buildExamTicket({ ...args, jobId: '(assigned when you generate)', createdAt: '(set when you generate)', pulled: '(set when you generate)' });
      return { kindId, plan, year, prompt, shown, problems: checkTicket(real).map((p) => p.message) };
    });
  }

  function examJobView(course) {
    if (!tickedKinds(examOptsFor(course)).length || examPlanless(course)) return '';
    return `<h2 class="sub">Notes</h2>
      <p class="lede">Anything you write here goes to the selected AI in every prompt for this ${esc(EXAM_LABEL[state.exam].toLowerCase())}.</p>
      <label class="opt wide"><span>Notes for the ${esc(EXAM_LABEL[state.exam].toLowerCase())}</span><textarea data-xnote rows="3" placeholder="e.g. lean on the labs, leave out half-life calculations">${esc(examNotesFor(course))}</textarea></label>
      ${refsView(examRefsKey(course), examOptsFor(course).study
        ? `Attach the finished ${EXAM_LABEL[state.exam].toLowerCase()} test, and its key if you like. The study guide is built from it: it covers what the test covers, with new questions, and the key is only used to check it. Every job you generate here gets the files.`
        : 'Attach any document for the selected AI to build from, such as your notes or last year\'s version. Every job you generate here gets the files.')}
      <h2 class="sub">Preview</h2>
      <div id="preview">${examPreview(course)}</div>`;
  }
  const examPlanless = (course) => Object.values(examPicksFor(course)).every((c) => !c.length);

  function examPreview(course) {
    const jobs = currentExams(course);
    const blocks = jobs.map((j) => {
      const K = EXAM_KINDS[j.kindId];
      const files = j.plan.resources.flatMap((r) => r.outputs).map((o) => `<li class="${o.error ? 'bad' : ''}"><code>${esc(o.expectedName ?? o.error)}</code>${o.required === false ? '<span class="opt-tag">optional</span>' : ''}<span class="role">${esc([o.role, o.version && `version ${o.version}`].filter(Boolean).join(' · '))}</span></li>`).join('');
      const head = `<h3 class="sub3">${esc(EXAM_LABEL[state.exam])} ${esc(K.name.toLowerCase())}</h3>`;
      if (j.problems.length) return `<div class="xjob">${head}<div class="notice">${icon('warn')}<span><strong>This can't be generated yet.</strong> ${j.problems.map(esc).join(' ')}</span></div></div>`;
      return `<div class="xjob">${head}${j.plan.warnings.map((w) => `<div class="notice">${icon('warn')}<span>${esc(w)}</span></div>`).join('')}
        <ul class="files"><li><span class="rline">Units ${esc(j.plan.selection.numbers.join(', '))} · ${j.plan.selection.codes.length} sections</span><ul>${files}</ul></li></ul>
        <details class="ticket"><summary>The prompt</summary><textarea class="prompt" rows="14" readonly spellcheck="false" aria-label="The prompt for the selected AI">${esc(j.prompt)}</textarea>
          <div class="selbtns"><button class="btn" data-act="copy-xprompt" data-k="${j.kindId}">Copy prompt</button></div></details>
        <details class="ticket"><summary>The job ticket Nest will read</summary><pre>${esc(JSON.stringify(j.shown, null, 2))}</pre></details></div>`;
    }).join('');
    const ok = jobs.length && jobs.every((j) => !j.problems.length);
    const files = jobs.reduce((a, j) => a + j.plan.resources.reduce((b, r) => b + r.outputs.length, 0), 0);
    return `${ok ? `<div class="okline">${icon('check', { size: 16 })}Ready to generate. ${jobs.length} job${jobs.length === 1 ? '' : 's'}, ${files} files expected.</div>` : ''}
      <p class="muted">Names are made by Ember's own naming rules. Nest files them in <code>${esc(course.name)}/${esc(examFolder(state.exam, schoolYear()))}/</code>.</p>${blocks}`;
  }

  function examPickBar(course) {
    const o = examOptsFor(course);
    const kinds = tickedKinds(o);
    const sel = planExam({ pack: state.pack, course, scope: state.exam, picks: examPicksFor(course), kindId: 'study-guide', opts: o }).selection;
    const missing = [sel.numbers.length < 2 && 'sections from at least two units', !kinds.length && 'a study guide or a test'].filter(Boolean);
    let btn = '';
    if (!missing.length) {
      const bad = currentExams(course).some((j) => j.problems.length);
      btn = bad ? '<span class="muted">Fix what the preview says, then generate.</span>'
        : `<span class="genwrap">${state.ctl?.running ? '<span class="muted">A job is running; these wait their turn.</span>' : ''}${genButton('generate-exam', state.ctl?.running)}</span>`;
    }
    const what = kinds.map((k) => EXAM_KINDS[k].name.toLowerCase()).join(', ');
    return `<div class="pickbar${missing.length ? '' : ' ready'}" role="status" aria-live="polite">${
      missing.length ? `<span>Still to choose: ${missing.join(' and ')}.</span>` : `<span>${icon('check', { size: 16 })}${esc(`${course.name} ${EXAM_LABEL[state.exam].toLowerCase()}: ${what}. Units ${sel.numbers.join(', ')}, ${sel.codes.length} sections.`)}</span>`
    }${btn}</div>`;
  }

  /* ---------- course and unit ---------- */
  function unitView(course, unit) {
    const ex = exists();
    const chips = courseChips(course);
    const cards = course.units.filter((u) => u.sections.length).map((u) => {
      const here = ex?.unit.get(`${course.slug}:${u.number}`)?.length ?? 0;
      const chosen = validCodes(u, state.codes[`${course.slug}:${u.number}`]).length;
      return `<button class="ucard" data-act="unit" data-c="${course.slug}" data-u="${u.number}" aria-pressed="${u.number === unit.number}">
        <span class="ucode">U${u.number}</span>${app.ring(app.unitProgress(course, u))}<span class="utitle">${esc(u.title)}</span>
        <span class="umeta">${u.sections.length} section${u.sections.length === 1 ? '' : 's'}${chosen ? ` · ${chosen} chosen` : ''}${here ? ` · ${here} whole-unit file${here === 1 ? '' : 's'}` : ''}</span></button>`;
    }).join('');
    return `<h2 class="sub">Course and unit</h2>
      <div class="cchips" role="group" aria-label="Course">${chips}</div>
      <div class="ucards">${cards}</div>
      ${unit.warning ? `<div class="notice">${icon('warn')}<span>${esc(unit.warning)}</span></div>` : ''}`;
  }

  /* ---------- sections: several at once, with what already exists ---------- */
  function sectionsView(course, unit) {
    const ex = exists();
    const codes = codesFor(course, unit);
    const split = splitNow(course), mine = own(course);
    const tiles = unit.sections.map((s, i) => {
      const on = codes.includes(s.code);
      const have = ex?.section.get(`${course.slug}:${unit.number}:${s.code}`) ?? [];
      return `<li><button class="sec" style="--i:${i}" data-act="section" data-code="${esc(s.code)}" aria-pressed="${on}">
        <span class="tick">${on ? icon('check', { size: 16 }) : ''}</span>
        <span class="code">${esc(s.code)}</span><span class="title">${esc(s.title)}</span>
        ${s.short ? `<span class="short">File names use “${esc(s.short)}”</span>` : ''}
        <span class="have">${have.length ? have.map((h) => `<span class="hv" title="${esc(h.title)}">${esc(h.type)}${h.roles.includes('key') ? ' + key' : ''}</span>`).join('') : (ex ? '<span class="none-yet">Nothing made yet</span>' : '')}</span>
      </button></li>`;
    }).join('');
    const lib = state.library;
    return `<div class="gal-head"><h2 class="sub">Sections in Unit ${unit.number}</h2>
      <div class="selbtns"><button class="btn" data-act="all-sections">Select all</button><button class="btn" data-act="no-sections" ${codes.length ? '' : 'disabled'}>Clear</button></div></div>
      <p class="lede">${esc(unit.title)}. Click several. ${lib?.ok ? '' : esc(lib?.problem ?? 'Loading what already exists…')}</p>
      <ul class="sections">${tiles}</ul>
      ${mine && codes.length > 1 ? `<p class="lede">Each section gets its own document, all laid out like “${esc(mine.name)}”.</p>` : codes.length > 1 ? `<div class="splitrow"><span>${codes.length} sections chosen. Make</span>
        <div class="seg" role="group" aria-label="One document or one per section">${[['combined', 'One document covering them all'], ['each', 'One document per section']].map(([v, l]) => `<button data-act="split" data-v="${v}" aria-pressed="${split === v}">${l}</button>`).join('')}</div>
        <span class="muted">${state.split ? 'Your choice' : familyName(course) ? `${esc(familyName(course))} usually ${split === 'combined' ? 'covers them in one document' : 'makes one per section'}` : 'Choose a template for a sensible default'}</span></div>` : ''}`;
  }

  /* ---------- reference documents: files Matt attaches for a job to build from (create/refs.mjs) ---------- */
  // Held in this window only (they can be large), one list for a unit's jobs and one for each exam. Cleared once generated.
  const unitRefsKey = (course, unit) => `unit:${course.slug}:${unit.number}`;
  const examRefsKey = (course) => `exam:${examKey(course)}`;
  const refsFor = (key) => state.refs?.[key] ?? [];
  const templateType = (id) => templateFor(id)?.type ?? null;

  function refsView(key, lede) {
    const list = refsFor(key);
    const err = state.refError?.key === key ? state.refError.message : '';
    const room = list.length < REF_LIMITS.files;
    return `<div class="refbox" data-refkey="${esc(key)}">
      <h3 class="sub3">Reference documents</h3>
      <p class="lede">${esc(lede)}</p>
      ${list.length ? `<ul class="reflist">${list.map((r, i) => `<li><code>${esc(r.name)}</code><span class="muted">${esc(refKind(r.name))} · ${esc(sizeWords(r.size))}</span><button class="btn" data-act="ref-remove" data-key="${esc(key)}" data-i="${i}" aria-label="Remove ${esc(r.name)}">${icon('x', { size: 14 })}Remove</button></li>`).join('')}</ul>` : ''}
      <div class="refadd">${room ? `<label class="btn press">${icon('folder', { size: 16 })}Attach a document<input type="file" class="cf-reffile" data-key="${esc(key)}" accept="${REF_ACCEPT}" multiple hidden></label>` : ''}
        <span class="muted">${room ? 'Or drop files here. ' : ''}Word, PDF, PowerPoint, Excel, text or pictures, up to ${REF_LIMITS.files}. They go in the job folder for the selected AI to read, Nest never files them, and they're cleared once you generate.</span></div>
      ${err ? `<p class="xwarn refwarn">${icon('warn', { size: 14 })}${esc(err)}</p>` : ''}
    </div>`;
  }

  /** Read picked or dropped files into the list for `key`. Files that can't be attached are named; the rest still go in. */
  async function addRefs(key, files) {
    const list = [...refsFor(key)];
    const problems = [];
    for (const f of files) {
      const c = checkRef(list, f);
      if (!c.ok) { problems.push(c.problem); continue; }
      try { list.push({ name: c.name, size: f.size, bytes: new Uint8Array(await f.arrayBuffer()) }); }
      catch { problems.push(`${f.name} couldn't be read.`); }
    }
    state.refs = { ...state.refs, [key]: list };
    state.refError = problems.length ? { key, message: problems.join(' ') } : null;
    renderMain();
  }

  /** The files a job writes into its reference/ folder. */
  const referencesFor = (key) => refsFor(key).map(({ name, bytes }) => ({ name, bytes }));
  const clearRefs = (key) => { if (state.refs?.[key]) { const { [key]: _gone, ...rest } = state.refs; state.refs = rest; } state.refError = null; };

  document.addEventListener('change', (e) => {
    if (!e.target.classList?.contains('cf-reffile')) return;
    const files = [...(e.target.files ?? [])];
    const key = e.target.dataset.key;
    e.target.value = '';
    if (files.length) addRefs(key, files).catch((x) => app.fail(x));
  });
  document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files') && e.target.closest?.('.refbox')) { e.preventDefault(); e.target.closest('.refbox').classList.add('over'); } });
  document.addEventListener('dragleave', (e) => { const box = e.target.closest?.('.refbox'); if (box && !box.contains(e.relatedTarget)) box.classList.remove('over'); });
  document.addEventListener('drop', (e) => {
    const box = e.target.closest?.('.refbox');
    if (!box) return;
    e.preventDefault();
    box.classList.remove('over');
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) addRefs(box.dataset.refkey, files).catch((x) => app.fail(x));
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-act="ref-remove"]');
    if (!b) return;
    const key = b.dataset.key;
    state.refs = { ...state.refs, [key]: refsFor(key).filter((_, i) => i !== Number(b.dataset.i)) };
    state.refError = null;
    renderMain();
  });

  /* ---------- notes, options, forms, then the preview (playbook C4) ---------- */
  const notesKey = (course, unit) => `${course.slug}:${unit.number}`;
  const notesFor = (course, unit) => state.notes[notesKey(course, unit)] ?? { overall: '', sections: {} };
  const chosenFamily = () => state.gallery?.families?.find((f) => f.id === state.template) ?? null;

  /** The options that apply: a template of his already says how long the sheet is. */
  const defsFor = (familyId, course) => optionsFor(familyId).filter((d) => !(d.id === 'length' && own(course)));

  function jobView(course, unit) {
    const family = chosenFamily();
    const codes = codesFor(course, unit);
    if (!family || !codes.length) return '';
    if (!canTicket(family.id, state.pack)) {
      return `<h2 class="sub">Notes and options</h2><div class="notice">${icon('warn')}<span><strong>${esc(family.name)} can't be set up here yet.</strong> There's no document type for it, so a job ticket can't be made. Pick another template.</span></div>`;
    }
    const n = notesFor(course, unit);
    const opts = state.options[family.id] ?? {};
    const sections = unit.sections.filter((s) => codes.includes(s.code));
    const control = (d) => {
      const v = opts[d.id];
      if (d.kind === 'text') return `<label class="opt"><span>${esc(d.label)}</span><input type="text" data-opt="${d.id}" value="${esc(v ?? '')}" placeholder="${esc(d.placeholder ?? '')}" /></label>`;
      if (d.kind === 'multi') return `<fieldset class="opt"><legend>${esc(d.label)}</legend><div class="checks">${d.choices.map((c) => `<label class="chk"><input type="checkbox" data-opt="${d.id}" value="${esc(c)}" ${(v ?? []).includes(c) ? 'checked' : ''} />${esc(c)}</label>`).join('')}</div></fieldset>`;
      return `<label class="opt"><span>${esc(d.label)}</span><select data-opt="${d.id}">${d.choices.map((c) => `<option value="${esc(c)}" ${c === (v ?? '') ? 'selected' : ''}>${c ? esc(c) : 'No preference'}</option>`).join('')}</select></label>`;
    };
    return `<h2 class="sub">Notes and options</h2>
      <p class="lede">Anything you write here goes to the selected AI in the prompt. Ember's own rules still decide what is allowed.</p>
      <label class="opt wide"><span>Notes for the whole job</span><textarea data-note="overall" rows="3" placeholder="e.g. keep it to one page, tie it to last week's lab">${esc(n.overall)}</textarea></label>
      <div class="secnotes">${sections.map((s) => `<label class="opt"><span><b>${esc(s.code)}</b> ${esc(s.title)}</span><textarea data-note="${esc(s.code)}" rows="2" placeholder="Notes for this section (optional)">${esc(n.sections?.[s.code] ?? '')}</textarea></label>`).join('')}</div>
      ${defsFor(family.id, course).length ? `<div class="optgrid">${defsFor(family.id, course).map(control).join('')}</div>` : ''}
      ${refsView(unitRefsKey(course, unit), templateType(family.id) === 'Study_Guide'
        ? 'Attach the finished test, and its key if you like. The study guide is built from it: it covers what the test covers, with new questions, and the key is only used to check it.'
        : 'Attach any document for the selected AI to build from, such as the finished test, your notes or last year\'s version.')}
      <fieldset class="opt forms"><legend>Also make</legend><div class="checks">${formsFor(family.id).map((f) => `<label class="chk"><input type="checkbox" data-form="${f.id}" ${state.forms[f.id] ? 'checked' : ''} /><span>${esc(f.label)}<small>${esc(f.hint)}</small></span></label>`).join('')}</div></fieldset>
      <h2 class="sub">Preview</h2>
      <div id="preview">${previewView(course, unit)}</div>`;
  }

  /** The job as it stands: plan, ticket, prompt. */
  function currentJob(course, unit) {
    const family = chosenFamily();
    const codes = codesFor(course, unit);
    const split = splitNow(course), layout = own(course);
    const plan = planJob({ pack: state.pack, course, unit, codes, split, familyId: family.id, forms: state.forms, libreoffice: !!state.checks?.libreoffice?.ok });
    const outbox = state.checks?.outbox?.dir ?? '';
    const jobFolder = `${outbox}${state.sys?.sep ?? '/'}<job-id>`;
    const refs = refsFor(unitRefsKey(course, unit));
    const options = state.options[family.id] ?? {};
    const optionDefs = defsFor(family.id, course);
    const pictureCap = cleanCap(state.settings?.pictureCap);
    // Pictures by Codex: only when WorkWork's list allows it for this template and Matt picked it. A deck's are
    // in the Studio look; any other document's in the picture style they picked (its words go to Codex).
    const deck = templateFor(family.id)?.type === 'Slides';
    const style = deck ? null : jobPictureStyle(family.id, options);
    const pictures = wantsPictures(options) && optionDefs.some((d) => d.id === 'pictures') && (deck || style)
      ? { cap: pictureCap, ...(style ? { doc: true, style: style.id, styleName: style.name, styleText: style.text, ...(style.greyscale ? { greyscale: true } : {}) } : {}) } : null;
    const earlier = app.earlierFor({ course, unit, codes, type: templateFor(family.id)?.type });
    const prompt = buildPrompt({ family, course, unit, plan, notes: notesFor(course, unit), options, optionDefs, jobFolder, refs, earlier, sep: state.sys?.sep ?? '/', pictureCap, layout });
    const real = buildTicket({ plan, pack: state.pack, course, unit, familyId: family.id, jobId: '0'.repeat(26), createdAt: new Date().toISOString(), pulled: true, device: state.device });
    const shown = buildTicket({ plan, pack: state.pack, course, unit, familyId: family.id, jobId: '(assigned when you generate)', createdAt: '(set when you generate)', pulled: '(set when you generate)', device: state.device });
    const problems = [...[app.ownWaiting()].filter(Boolean), ...plan.problems, ...(plan.problems.length ? [] : checkTicket(real).map((p) => p.message))];
    return { family, plan, prompt, shown, problems, split, refs, earlier, pictures, layout };
  }

  function previewView(course, unit) {
    const j = currentJob(course, unit);
    const standing = standingFor(state.settings, { type: j.plan.type ?? j.shown.type, course: j.shown.course });
    const edited = state.promptEdit;
    const stale = edited && edited.base !== j.prompt;
    const text = edited ? edited.text : j.prompt;
    const files = j.plan.resources.map((r) => `<li><span class="rline">${r.sections.length === 1 ? `Section ${esc(r.sections[0])}` : `Sections ${esc(r.sections.join(', '))}`}</span><ul>${r.outputs.map((o) => `<li class="${o.error ? 'bad' : ''}"><code>${esc(o.expectedName ?? o.error)}</code>${o.required === false ? '<span class="opt-tag">optional</span>' : ''}<span class="role">${esc([o.role, o.version && `version ${o.version}`, o.differentiation].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul></li>`).join('');
    const dirty = state.pack.origin?.localChanges;
    return `${j.problems.length ? `<div class="notice">${icon('warn')}<span><strong>This can't be generated yet.</strong> ${j.problems.map(esc).join(' ')}</span></div>` : `<div class="okline">${icon('check', { size: 16 })}Ready to generate. ${j.plan.resources.length} document${j.plan.resources.length === 1 ? '' : 's'}, ${j.plan.resources.reduce((n, r) => n + r.outputs.length, 0)} file${j.plan.resources.reduce((n, r) => n + r.outputs.length, 0) === 1 ? '' : 's'} expected.</div>`}
      ${j.earlier.length ? `<p class="muted buildson">Builds on what you've saved: ${j.earlier.map((d) => esc(d.title)).join('; ')}.</p>` : ''}
      ${standing.length ? `<p class="muted buildson">Your standing notes are added when you generate: ${standing.map(esc).join('; ')}. Change them in Settings, Courses and names.</p>` : ''}
      ${j.pictures ? picturesNotice(j.pictures) : ''}
      <h3 class="sub3">Files the selected AI will be asked for</h3>
      <p class="muted">Names are made by Ember's own naming rules.</p>
      <ul class="files">${files}</ul>
      <p class="muted">Built against Ember <code>${esc(String(state.pack.commit).slice(0, 7))}</code>${dirty ? ' (this folder has changes that aren\'t committed)' : ''}. Ember is brought up to date when you generate.</p>
      <h3 class="sub3">The prompt</h3>
      <p class="muted">Edit it if you like. It starts at the Overseer and points at Ember's rules instead of copying them.</p>
      ${stale ? `<div class="notice">${icon('warn')}<span>You edited the prompt, then changed the job. Your text is kept.</span><button class="btn" data-act="reset-prompt">Use the new prompt</button></div>` : ''}
      <textarea id="prompt" class="prompt" rows="16" spellcheck="false" aria-label="The prompt for the selected AI">${esc(text)}</textarea>
      <div class="selbtns"><button class="btn" data-act="copy-prompt">Copy prompt</button>${edited ? '<button class="btn" data-act="reset-prompt">Reset to the generated prompt</button>' : ''}</div>
      <details class="ticket"><summary>The job ticket Nest will read</summary><pre>${esc(JSON.stringify(j.shown, null, 2))}</pre></details>`;
  }

  /** What a job with Codex pictures will use, said before Generate (SHULL-CHG-0188, 0190). */
  function picturesNotice({ cap, doc, styleName }) {
    const use = usageEstimate(cap);
    const win = state.sys?.platform === 'win32';
    const what = doc ? 'document' : 'deck';
    const left = doc ? `The document is built complete first, so a picture that isn't made or doesn't pass is simply left out. Pictures are ${esc(String(styleName).toLowerCase())}s, with no words or numbers in them.` : "A slide whose picture isn't made or doesn't pass keeps the plain dark ground. The deck is built in the Studio look.";
    return `<div class="notice">${icon('info', { size: 16 })}<span><strong>Codex makes up to ${cap} pictures for this ${what}</strong> on your ChatGPT plan, after the selected AI builds it: about ${use.fiveHour}% of your 5-hour limit and ${use.weekly}% of your weekly limit at most (estimated from the December 14 test; the selected AI may ask for fewer). Each picture is made once, with no retries, and it stops before the first one unless Codex is signed in with ChatGPT. If your ChatGPT limit is reached partway, the job waits in the Queue (marked In progress, in yellow) and makes the rest after the limit resets. The Auditor checks the pictures before they are placed. ${left} Picking this is for this ${what} only. If your ChatGPT account has bought Codex credits, Codex may use them once the plan's limit is reached; ${APP} can't see that, so check <code>/status</code> in Codex if you're unsure. Change the limit in Settings.${win ? '' : ' <strong>This computer isn\'t Windows, so no pictures will be made here.</strong>'}</span></div>`;
  }

  function renderPreview() {
    const el = $('#preview');
    if (!el || !state.pack) return;
    const { course, unit } = currentUnit();
    const had = document.activeElement?.id === 'prompt';
    el.innerHTML = isExam() ? examPreview(course) : previewView(course, unit);
    if (had) $('#prompt')?.focus();
  }

  function pickBar(course, unit) {
    const codes = codesFor(course, unit);
    const sum = summary({ template: familyName(course), course: course.name, unit: unit.number, codes, split: splitNow(course) });
    const missing = [!state.template && 'a template', !codes.length && 'at least one section'].filter(Boolean);
    return `<div class="pickbar${missing.length ? '' : ' ready'}" role="status" aria-live="polite">${
      missing.length ? `<span>Still to choose: ${missing.join(' and ')}.</span>` : `<span>${icon('check', { size: 16 })}${esc(sum.text)}</span>`
    }${missing.length ? providerTabs(state.settings.provider) : generateButton(course, unit)}</div>`;
  }

  Object.assign(app, { clearRefs, examRefsKey, referencesFor, unitRefsKey, chosenFamily, codesFor, createView, currentExams, currentJob, examKey, examOptsFor, examPickBar, examPicksFor, isExam, notesFor, notesKey, pickBar, renderPreview, setExamOpt });
}
