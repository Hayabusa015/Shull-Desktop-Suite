/* Library tab and Revision mode (playbook C7).
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { courseList } from '../core/workwork.mjs';
import { CF_VERSION } from '../create/job.mjs';
import { checkTicket } from '../check.mjs';
import { OBJECTIVES, examOf, listResources, planRevision, buildRevisionTicket, buildRevisionPrompt } from '../create/revise.mjs';
import { typeLabel, loadLibrary, checkLinkedLibrary } from '../create/pick.mjs';

export function install(app) {
  const { $, COURSE_ICON, esc, icon, renderMain, state, whyNoPack } = app;
  // From other parts of the page, looked up when called.
  const courseName = (...a) => app.courseName(...a);
  const genButton = (...a) => app.genButton(...a);
  const runGenerate = (...a) => app.runGenerate(...a);
  const when = (...a) => app.when(...a);

  /* ---------- the library and Revision mode (playbook C7) ---------- */
  const resourceById = (id) => state.library?.ok ? state.library.resources.find((r) => r.resourceId === id) ?? null : null;

  /** The revision as it stands: where it starts from, the files, the ticket and the prompt. */
  function reviseJob() {
    const rv = state.revise;
    const resource = resourceById(rv.resourceId);
    if (!resource) return { missing: true };
    const course = courseList(state.pack).find((c) => c.slug === resource.course);
    const isExam = ['midterm', 'final'].includes(resource.scope);
    const exam = isExam ? examOf(resource) : null;
    const unit = isExam ? null : course?.units.find((u) => u.number === resource.unit);
    if (!course) return { resource, problems: [`This document's course isn't in WorkWork's decisions any more (${resource.course}).`] };
    if (isExam && !exam) return { resource, problems: ["I can't tell which units and school year this exam covers from where it's filed (Exams/<year> Midterm or Final) and its name (Units …), so it can't be revised here."] };
    if (isExam) {
      const gone = exam.units.filter((n) => !course.units.some((u) => u.number === n));
      if (gone.length) return { resource, problems: [`Unit ${gone.join(', ')} of this exam isn't in ${course.name}'s decisions any more.`] };
    }
    if (!isExam && !unit) return { resource, problems: [`This document's course or unit isn't in WorkWork's decisions any more (${resource.course}, unit ${resource.unit ?? '?'}).`] };
    const plan = planRevision({ resource, pack: state.pack, course, unit, exam, objectives: rv.objectives, libreoffice: !!state.checks?.libreoffice?.ok });
    const problems = [...plan.problems];
    // The index's paths are relative to File Butler's library folder; the copies need the real place.
    if (!state.library?.libraryRoot) problems.push("File Butler's library index doesn't say where the library folder is. Open File Butler so it writes the index again.");
    if (!problems.length && !rv.objectives.filter((id) => !OBJECTIVES.find((o) => o.id === id)?.off).length && !rv.notes.trim()) problems.push('Choose what to change, or say it in the notes.');
    const outbox = state.checks?.outbox?.dir ?? '';
    const jobFolder = `${outbox}${state.sys?.sep ?? '/'}<job-id>`;
    const make = (o) => buildRevisionTicket({ resource, plan, pack: state.pack, course, unit, exam, objectives: rv.objectives, version: CF_VERSION, device: state.device, ...o });
    if (!problems.length) problems.push(...checkTicket(make({ jobId: '0'.repeat(26), createdAt: new Date().toISOString(), pulled: true })).map((p) => p.message));
    return { resource, course, unit, plan, problems, make, prompt: plan.outputs.length ? buildRevisionPrompt({ resource, course, unit, exam, plan, objectives: rv.objectives, notes: rv.notes, jobFolder, fromJob: rv.fromJob }) : '', shown: plan.outputs.length ? make({ jobId: '(assigned when you generate)', createdAt: '(set when you generate)', pulled: '(set when you generate)' }) : null };
  }

  /** Where a document sits: its unit, its exam ("Midterm 2026-27 · Units 1, 2, 3") or the course. */
  const whereLabel = (r) => { const x = examOf(r); return x ? `${x.scope === 'final' ? 'Final' : 'Midterm'} ${x.schoolYear} · Units ${x.units.join(', ')}` : r.unit == null ? 'Course' : `Unit ${r.unit}`; };

  function libraryView() {
    if (!state.pack) return `<h1 class="page-title">Revise</h1><div class="notice">${icon('warn')}<span><strong>The course tree couldn't be read.</strong> ${esc(whyNoPack())}</span></div>`;
    if (state.revise) return reviseView();
    const lib = state.library;
    if (!lib?.ok) return `<h1 class="page-title">Revise</h1><div class="card placeholder"><p class="lede" style="margin:0">${esc(lib?.problem ?? 'Looking for File Butler\'s library index…')}</p></div>`;
    const f = state.libFilter;
    const chips = [{ slug: '', name: 'All courses' }, ...courseList(state.pack)].map((c) => `<button class="cchip" ${c.slug ? `data-course="${c.slug}"` : ''} data-act="lib-course" data-c="${c.slug}" aria-pressed="${c.slug === f.course}">${c.slug ? icon(COURSE_ICON[c.slug], { size: 16, duo: true }) : ''}${esc(c.name)}</button>`).join('');
    return `<h1 class="page-title">Revise</h1>
      <p class="lede">What is saved, as of ${esc(when(lib.writtenAt))}. Pick a document to revise it: it keeps its identity, and the old version stays in History.</p>
      <div class="cchips" role="group" aria-label="Course">${chips}</div>
      <label class="opt wide"><span>Search</span><input type="search" id="libtext" value="${esc(f.text)}" placeholder="e.g. acceleration, lab, 1.3" /></label>
      <ul class="liblist" id="liblist">${libraryRows()}</ul>`;
  }

  function libraryRows() {
    const list = listResources(state.library.resources, state.libFilter);
    if (!list.length) return '<li class="muted">Nothing matches.</li>';
    return list.map((r) => {
      const roles = [...new Set(r.files.map((x) => x.role === 'key' ? 'key' : 'student'))];
      return `<li class="libitem" data-course="${esc(r.course)}"><div class="libmain"><strong>${esc(r.title)}</strong>
        <span class="muted">${esc(courseName(r.course))} · ${esc(whereLabel(r))}${r.sections.length ? ` · ${r.sections.length === 1 ? 'Section' : 'Sections'} ${esc(r.sections.join(', '))}` : ''} · ${esc(r.typeLabel)} · ${r.files.length} file${r.files.length === 1 ? '' : 's'} (${roles.join(' + ')})</span></div>
        <button class="btn press" data-act="revise" data-id="${esc(r.resourceId)}" ${r.canRevise ? '' : `disabled title="${esc(familyOfNote(r))}"`}>Revise</button></li>`;
    }).join('');
  }
  const familyOfNote = (r) => (r.files.some((f) => !f.revisionId) ? 'File Butler has no current version of one of its files.' : `A ${r.typeLabel} can't be revised here yet: there's no template for it.`);

  function reviseView() {
    const rv = state.revise;
    const j = reviseJob();
    const back = `<button class="btn press" data-act="revise-back">← Back to the library</button>`;
    if (j.missing) return `<h1 class="page-title">Revise</h1><div class="notice">${icon('warn')}<span>That document isn't in File Butler's library index now.</span></div>${back}`;
    const r = j.resource;
    const obj = OBJECTIVES.map((o) => `<label class="chk${o.off ? ' off' : ''}"><input type="checkbox" data-obj="${o.id}" ${rv.objectives.includes(o.id) ? 'checked' : ''} ${o.off ? 'disabled' : ''} /><span>${esc(o.label)}<small>${esc(o.off ?? o.hint)}</small></span></label>`).join('');
    return `<div data-course="${esc(r.course)}"><div class="revhead">${back}</div><h1 class="page-title">Revise: ${esc(r.title)}</h1>
      <p class="lede">${esc(courseName(r.course))} · ${esc(whereLabel(r))}${r.sections.length ? ` · Section ${esc(r.sections.join(', '))}` : ''} · ${esc(typeLabel(r.type))}. The result is filed as a new version of this same document.</p>
      ${rv.fromJob ? `<div class="okline">${icon('info', { size: 16 })}Started from the review of job ${esc(rv.fromJob.slice(-6))}. Your notes are below.</div>` : ''}
      <h2 class="sub">What to change</h2>
      <fieldset class="opt forms"><legend>Objectives</legend><div class="checks">${obj}</div></fieldset>
      <label class="opt wide"><span>Notes</span><textarea data-revnote rows="4" placeholder="e.g. Question 3 has the wrong unit; make the graph larger">${esc(rv.notes)}</textarea></label>
      <h2 class="sub">Preview</h2><div id="revpreview">${revisePreview(j)}</div></div>`;
  }

  function revisePreview(j) {
    if (!j.plan) return `<div class="notice">${icon('warn')}<span><strong>This can't be revised yet.</strong> ${j.problems.map(esc).join(' ')}</span></div>`;
    const busyNow = state.ctl?.running;
    const files = j.plan.outputs.map((o) => `<li><code>${esc(o.expectedName)}</code>${o.existing ? '' : '<span class="opt-tag">new</span>'}${o.required === false ? '<span class="opt-tag">optional</span>' : ''}<span class="role">${esc([o.role, o.version && `version ${o.version}`, o.differentiation].filter(Boolean).join(' · '))}</span></li>`).join('');
    return `${j.problems.length ? `<div class="notice">${icon('warn')}<span><strong>Not ready yet.</strong> ${j.problems.map(esc).join(' ')}</span></div>` : `<div class="okline">${icon('check', { size: 16 })}Ready to generate. ${j.plan.outputs.length} file${j.plan.outputs.length === 1 ? '' : 's'} expected.</div>`}
      <h3 class="sub3">Files the selected AI will be asked for</h3>
      <p class="muted">The same names the document has now, so File Butler stores each as a new version. Key files that are new are named by WorkWork's naming rules.</p>
      <ul class="files"><li><span class="rline">${esc(j.resource.title)}</span><ul>${files}</ul></li></ul>
      <details class="ticket"><summary>The prompt</summary><pre>${esc(j.prompt)}</pre></details>
      <details class="ticket"><summary>The job ticket File Butler will read</summary><pre>${esc(JSON.stringify(j.shown, null, 2))}</pre></details>
      <div class="pickbar${j.problems.length ? '' : ' ready'}"><span>${j.problems.length ? 'Fix what is above, then generate.' : esc(`Revision · ${j.resource.title}`)}</span>${j.problems.length ? '' : `<span class="genwrap">${busyNow ? '<span class="muted">A job is running; this one waits its turn.</span>' : ''}${genButton('generate-revision', busyNow)}</span>`}</div>`;
  }

  const redrawRevise = () => { if (state.tab === 'library' && state.revise) { const el = $('#revpreview'); if (el) el.innerHTML = revisePreview(reviseJob()); else renderMain(); } };

  /** Where each of the document's files is on this PC (the index's paths are relative to the library folder). */
  const startingCopies = (resource) => resource.files.map((f) => {
    if (String(f.path).split(/[\\/]/).some(part => !part || part === '..' || part === '.' || part.includes(':'))) throw new Error('Invalid library path.');
    return ({ from: state.sys.join(state.library.libraryRoot, ...String(f.path).split(/[\\/]/)), name: String(f.path).split(/[\\/]/).pop() }); });

  const generateRevision = () => runGenerate(async ({ pulled, jobId, createdAt }) => {
    const dir = state.checks.outbox.dir;
    const previous = resourceById(state.revise.resourceId);
    await checkLinkedLibrary(state.sys, dir, 60, { resource: previous, resources: state.library?.resources ?? [] });
    const latest = await loadLibrary(state.sys, dir);
    if (!latest.ok || !latest.libraryRoot) throw new Error(latest.problem || 'The library is unavailable.');
    const root = state.library.libraryRoot;
    state.library = latest;
    if (!previous || root !== latest.libraryRoot || JSON.stringify(previous) !== JSON.stringify(resourceById(state.revise.resourceId))) {
      throw new Error('This document changed. Review the refreshed library before starting a revision.');
    }
    const j = reviseJob();
    if (j.problems.length) throw new Error(j.problems.join(' '));
    return { ticket: j.make({ jobId, createdAt, pulled }), prompt: j.prompt, copies: startingCopies(j.resource) };
  }, () => { if (state.tab === 'library') renderMain(); }, 'generate-revision');

  /** Needs revision, from a filed job: the document it filed is revised, with the reviewer's note. */
  function reviseFromJob(jobId) {
    const job = state.ctl.jobs.find((x) => x.ticket.jobId === jobId);
    const id = job?.receipt?.outputs?.find((o) => o.filed?.resourceId)?.filed.resourceId;
    if (!id || !resourceById(id)) throw new Error("That document isn't in File Butler's library index yet. Open File Butler so it can write the index, then try again.");
    state.revise = { resourceId: id, objectives: [], notes: state.reviewNote[jobId] ?? state.reviews[jobId]?.note ?? '', fromJob: jobId };
    app.show('library');
  }

  /** Revise, on a file in the library: the document it belongs to. */
  function reviseFile(path) {
    const r = (state.library?.resources ?? []).find((x) => x.files.some((f) => plainName(f.path) === plainName(path)));
    if (!r) { app.toast("That file isn't one of your saved documents, so it can't be revised here."); return; }
    state.revise = { resourceId: r.resourceId, objectives: [], notes: '', fromJob: null };
    app.show('library');
  }

  Object.assign(app, { generateRevision, libraryRows, libraryView, redrawRevise, reviseFile, reviseFromJob });
}
