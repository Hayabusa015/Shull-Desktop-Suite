/* Create → Whole unit: everything a unit needs, in WorkWork's build order, queued in one go (playbook F).
 * Part of the page: main.mjs calls install(app). The plan is src/create/wholeunit.mjs; each job is an ordinary
 * Create job, generated through the same runGenerate as one template, and the queue does the rest (one job at a
 * time, pause, resume, retry). Checkpoints pause the queue before a stage. This part handles its own clicks and
 * inputs (data-act="wu-…", data-wu…), so the page-wide handlers in main.mjs pass them by. */
import { UNIT_STAGES } from '../content/catalog.mjs';
import { formsFor, tickForm, templateFor } from '../content/templates.mjs';
import { buildTicket, buildPrompt } from '../create/job.mjs';
import { unitTemplates, unitChoices, madeSections, planUnit, templateLabel, jobLine, unitPromptLines } from '../create/wholeunit.mjs';
import { runProgress } from '../run/runner.mjs';
import { canHide } from '../run/hidden.mjs';
import { segments } from '../core/ui.mjs';

export function install(app) {
  const { $, currentUnit, esc, icon, keep, renderMain, state, toast } = app;
  const fail = (...a) => app.fail(...a);
  const genButton = (...a) => app.genButton(...a);
  const runGenerate = (...a) => app.runGenerate(...a);
  const renderQueueParts = (...a) => app.renderQueueParts(...a);

  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(`cf.${k}`)) ?? d; } catch { return d; } };
  state.wu ??= load('wu', {});
  state.wuNotes ??= load('wuNotes', {});

  const key = (course, unit) => `${course.slug}:${unit.number}`;
  const known = () => (state.ctl?.jobs ?? []).map((j) => ({ ticket: j.ticket, statusKey: state.ctl.statusOf(j).key }));
  const library = () => (state.library?.ok ? state.library.resources : []);
  const choicesFor = (course, unit) => unitChoices({ pack: state.pack, course, unit, jobs: known(), library: library(), saved: state.wu[key(course, unit)] ?? null });
  const nameOf = (familyId) => templateLabel(familyId, state.gallery?.families?.find((f) => f.id === familyId)?.name ?? null);
  const familyFor = (familyId) => {
    const f = state.gallery?.families?.find((x) => x.id === familyId);
    return { id: familyId, name: f?.name ?? nameOf(familyId), folder: f?.folder ?? familyId };
  };
  function save(course, unit, choices) {
    state.wu = { ...state.wu, [key(course, unit)]: choices };
    keep('wu', state.wu);
  }

  /** The run as it stands: planned jobs, problems, the counts for the bar. */
  function currentWhole(course, unit) {
    const choices = choicesFor(course, unit);
    const run = planUnit({ pack: state.pack, course, unit, choices, libreoffice: !!state.checks?.libreoffice?.ok });
    return { choices, ...run };
  }

  function wholeView(course, unit) {
    const w = currentWhole(course, unit);
    const kinds = unitTemplates(state.pack);
    const stages = UNIT_STAGES.map((s, i) => ({ ...s, i, kinds: kinds.filter((k) => k.stage === i) })).filter((s) => s.kinds.length);
    const firstStage = stages[0]?.id;
    const card = (k) => {
      const c = w.choices.items[k.familyId];
      const made = madeSections({ course, unit, familyId: k.familyId, jobs: known(), library: library() });
      const madeNote = made.size ? `Already made or on its way: ${[...made].join(', ')}.` : 'Nothing made yet.';
      const blurb = k.split === 'each' ? `One per section · ${madeNote}` : `One for the unit · ${madeNote}`;
      const secs = `<div class="xsecs wusecs">${unit.sections.map((s) => `<button class="xsec" data-act="wu-sec" data-fam="${esc(k.familyId)}" data-code="${esc(s.code)}" aria-pressed="${c.codes.includes(s.code)}" title="${esc(s.title)}${made.has(s.code) ? ' (already made)' : ''}"><b>${esc(s.code)}</b> ${esc(s.short || s.title)}${made.has(s.code) ? ' ✓' : ''}</button>`).join('')}</div>`;
      const forms = `<div class="checks">${formsFor(k.familyId).map((f) => `<label class="chk"><input type="checkbox" data-wuform="${esc(k.familyId)}" value="${f.id}" ${c.forms[f.id] ? 'checked' : ''} /><span>${esc(f.label)}</span></label>`).join('')}</div>`;
      return `<div class="kcard${c.on ? ' on' : ''}"><button class="khead" data-act="wu-tick" data-fam="${esc(k.familyId)}" aria-pressed="${c.on}">
          <span class="tick">${c.on ? icon('check', { size: 16 }) : ''}</span><b>${esc(nameOf(k.familyId))}</b><span>${esc(blurb)}</span></button>
        ${c.on ? `<div class="kbody">${secs}${forms}</div>` : ''}</div>`;
    };
    const stageHtml = stages.map((s, n) => {
      const check = s.id === firstStage ? '' : `<label class="chk wucheck"><input type="checkbox" data-wucheck="${s.id}" ${w.choices.checkpoints.includes(s.id) ? 'checked' : ''} /><span>Pause the queue before ${esc(s.label.toLowerCase())}<small>So you can check what came before in Review, then resume.</small></span></label>`;
      return `<section class="wustage">${check}<h3 class="sub3">${n + 1}. ${esc(s.label)} <span class="muted wuwhy">${esc(s.why)}</span></h3><div class="kcards">${s.kinds.map(card).join('')}</div></section>`;
    }).join('');
    return `<p class="lede">Everything Unit ${unit.number} needs, in the order WorkWork builds it: start of the unit, slides, notes, practice, labs, quiz, study guide, test. Each document becomes its own job, one per section where the template makes one per section. What's already made starts unticked.</p>
      ${stageHtml}
      <h2 class="sub">Notes</h2>
      <p class="lede">Anything you write here goes to the selected AI in every prompt for this unit.</p>
      <label class="opt wide"><span>Notes for the whole unit</span><textarea data-wunote rows="3" placeholder="e.g. lean on the flame test lab, keep the practice sets to calculations">${esc(state.wuNotes[key(course, unit)] ?? '')}</textarea></label>
      <h2 class="sub">The plan</h2>
      <div id="wuplan">${planView(course, unit, w)}</div>
      ${wholePickBar(course, unit, w)}`;
  }

  /** WorkWork asks for "all of a unit" as a plan first: every job, what it makes, and where the queue pauses. */
  function planView(course, unit, w = currentWhole(course, unit)) {
    if (!w.jobs.length) return '<p class="muted">Tick at least one document above.</p>';
    const rows = w.jobs.map((j) => {
      const outs = j.plan.resources.flatMap((r) => r.outputs);
      const stop = j.hold ? `<li class="wuhold">${icon('warn', { size: 14 })}The queue pauses here. Check what came before, then press Resume the queue.</li>` : '';
      return `${stop}<li><details><summary><span class="wun">${j.n}</span>${esc(jobLine(j, unit, nameOf(j.familyId)))}<span class="muted"> · ${outs.length} file${outs.length === 1 ? '' : 's'}</span></summary>
        <ul class="files"><li><ul>${outs.map((o) => `<li class="${o.error ? 'bad' : ''}"><code>${esc(o.expectedName ?? o.error)}</code>${o.required === false ? '<span class="opt-tag">optional</span>' : ''}<span class="role">${esc([o.role, o.version && `version ${o.version}`, o.differentiation].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul></li></ul></details></li>`;
    }).join('');
    return `${w.problems.length ? `<div class="notice">${icon('warn')}<span><strong>This can't be generated yet.</strong> ${w.problems.map(esc).join(' ')}</span></div>` : `<div class="okline">${icon('check', { size: 16 })}Ready to generate. ${w.jobs.length} job${w.jobs.length === 1 ? '' : 's'}, ${w.files} files expected.</div>`}
      <p class="muted">Names are made by WorkWork's own naming rules. The jobs run one at a time in this order; each starts at the Overseer, as a job from Create does.</p>
      <ol class="wuplan">${rows}</ol>`;
  }

  function wholePickBar(course, unit, w = currentWhole(course, unit)) {
    const ready = w.jobs.length && !w.problems.length;
    let btn = '';
    if (ready) btn = `<span class="genwrap">${state.ctl?.running ? '<span class="muted">A job is running; these wait their turn.</span>' : ''}${genButton('wu-generate', state.ctl?.running)}</span>`;
    else if (w.jobs.length) btn = '<span class="muted">Fix what the plan says, then generate.</span>';
    const text = !w.jobs.length ? 'Still to choose: at least one document.'
      : `${course.name} Unit ${unit.number}: ${w.jobs.length} job${w.jobs.length === 1 ? '' : 's'}, ${w.files} files${w.holds ? `, pauses ${w.holds === 1 ? 'once' : `${w.holds} times`}` : ''}.`;
    return `<div class="pickbar${ready ? ' ready' : ''}" role="status" aria-live="polite"><span>${ready ? icon('check', { size: 16 }) : ''}${esc(text)}</span>${btn}</div>`;
  }

  /** Every planned job goes to the queue, in order, as its own job; the first ones may start at once. */
  async function generateWhole() {
    const { course, unit } = currentUnit();
    const w = currentWhole(course, unit);
    if (!w.jobs.length) throw new Error('Tick at least one document first.');
    if (w.problems.length) throw new Error(w.problems.join(' '));
    const outbox = state.checks?.outbox?.dir ?? '';
    const notes = { overall: state.wuNotes[key(course, unit)] ?? '', sections: {} };
    const runInfo = { id: `unit-${course.slug}-${unit.number}-${Date.now().toString(36)}`, course: course.slug, unit: unit.number, title: `${course.name} Unit ${unit.number}` };
    const before = [], made = [];
    const redraw = () => { if (state.tab === 'create') renderMain(); };
    for (const j of w.jobs) {
      let dir = null;
      let done;
      try {
        done = await runGenerate(({ pulled, jobId, createdAt }) => {
          dir = state.sys.join(outbox, jobId);
          const ticket = buildTicket({ plan: j.plan, pack: state.pack, course, unit, familyId: j.familyId, jobId, createdAt, pulled, device: state.device });
          // Filed before this run, and not being made again in it: the run's own documents are named below.
          const earlier = app.earlierFor({ course, unit, codes: j.codes, type: j.type, made });
          const prompt = buildPrompt({
            earlier, sep: state.sys?.sep ?? '/',
            family: familyFor(j.familyId), course, unit, plan: j.plan, notes, jobFolder: `${outbox}${state.sys?.sep ?? '/'}<job-id>`,
            more: unitPromptLines({ unit, run: { step: j.n, of: w.jobs.length, before: [...before] } }),
          });
          return { ticket, prompt, copies: app.earlierCopiesFor(earlier), hold: j.hold, run: runInfo };
        }, redraw, 'wu-generate');
      } catch (e) {
        if (j.n > 1) throw new Error(`${j.n - 1} of ${w.jobs.length} jobs are in the queue; job ${j.n} couldn't be added: ${String(e?.message ?? e)}`);
        throw e;
      }
      if (!done) return; // WorkWork moved on before the first job: check the plan and press Generate again
      before.push({ line: jobLine(j, unit, nameOf(j.familyId)), dir });
      made.push({ type: j.type, codes: j.codes });
    }
    toast(`${w.jobs.length} job${w.jobs.length === 1 ? '' : 's'} for ${runInfo.title} added to the queue${w.holds ? `, with ${w.holds === 1 ? 'a pause' : `${w.holds} pauses`} for you to check what's done` : ''}.`, { tone: 'ok' });
  }

  /* ---------- on the Queue tab: each whole-unit run, how far it has got, and what can be done with it ---------- */
  function unitRunsHtml() {
    const c = state.ctl;
    const runs = Object.entries(c?.queue.units ?? {});
    if (!runs.length) return '';
    const keyOf = (id) => { const j = c.jobs.find((x) => x.ticket.jobId === id); return j ? c.statusOf(j).key : null; };
    // Once every document is saved, cancelled or sent back, the run's card goes: the list has each of them.
    const toDo = (id) => { const j = c.jobs.find((x) => x.ticket.jobId === id); return j && !canHide(app.listKey(j)); };
    const shown = runs.filter(([, r]) => r.jobs.some(toDo)).map(([id, r]) => ({ id, r, p: runProgress(r, keyOf) }))
      .sort((a, b) => String(b.r.createdAt).localeCompare(String(a.r.createdAt)));
    if (!shown.length) return '';
    return shown.map(({ id, r, p }) => {
      const at = c.queue.checkpoint && r.jobs.includes(c.queue.checkpoint) && c.queue.paused;
      const parts = [p.made && `${p.made} made`, p.filed && `${p.filed} filed`, p.running && 'one running', p.waiting && `${p.waiting} waiting`, p.stopped && `${p.stopped} stopped`, p.attention && `${p.attention} need attention`, p.cancelled && `${p.cancelled} cancelled`].filter(Boolean);
      return `<section class="card wurun" aria-label="${esc(r.title)} whole unit">
        <div class="wuruntop"><b>${esc(r.title)} · whole unit</b><span class="muted">${p.made} of ${p.total}</span></div>
        ${segments(Array.from({ length: p.total }, (_, i) => (i < p.made ? 'on' : '')), 'Documents made', 'mini')}
        <span class="muted">${esc(parts.join(' · ') || 'Not started')}</span>
        ${at ? `<p class="wuhold">${icon('warn', { size: 14 })}Paused at the checkpoint. Check the earlier documents in Review, then resume.</p>` : ''}
        <div class="qacts">${at ? '<button class="btn primary press" data-act="unpause">Resume the queue</button>' : ''}
          ${p.stopped ? `<button class="btn press" data-act="wu-retry" data-run="${esc(id)}">Try the stopped ones again</button>` : ''}
          ${p.waiting ? `<button class="btn press" data-act="wu-cancel" data-run="${esc(id)}">Cancel the rest</button>` : ''}</div></section>`;
    }).join('');
  }

  /* ---------- clicks and inputs ---------- */
  function redrawPlan(course, unit) {
    const w = currentWhole(course, unit);
    const plan = $('#wuplan'); if (plan) plan.innerHTML = planView(course, unit, w);
    const bar = $('.pickbar'); if (bar) bar.outerHTML = wholePickBar(course, unit, w);
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act^="wu-"]');
    if (!b) return;
    const act = b.dataset.act;
    try {
      if (act === 'wu-generate') { await generateWhole(); return; }
      if (act === 'wu-retry') {
        const n = await state.ctl.retryRun(b.dataset.run);
        toast(n ? `${n} job${n === 1 ? '' : 's'} back in the queue, each in its place.${state.ctl.queue.paused ? ' The queue is paused; resume it to start.' : ''}` : 'Nothing in that unit has stopped.');
        renderQueueParts();
        return;
      }
      if (act === 'wu-cancel') {
        const n = await state.ctl.cancelRun(b.dataset.run);
        toast(n ? `Cancelled ${n} waiting job${n === 1 ? '' : 's'}. Anything running carries on.` : 'Nothing in that unit is waiting.');
        renderQueueParts();
        return;
      }
      const { course, unit } = currentUnit();
      const choices = choicesFor(course, unit);
      const fam = b.dataset.fam;
      const item = choices.items[fam];
      if (!item) return;
      if (act === 'wu-tick') item.on = !item.on;
      else if (act === 'wu-sec') {
        const has = item.codes.includes(b.dataset.code);
        const next = has ? item.codes.filter((c) => c !== b.dataset.code) : [...item.codes, b.dataset.code];
        item.codes = unit.sections.map((s) => s.code).filter((c) => next.includes(c));
      } else return;
      save(course, unit, choices);
      renderMain();
    } catch (x) { fail(x); }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.wuform === undefined && t.dataset.wucheck === undefined) return;
    if (!state.pack) return;
    const { course, unit } = currentUnit();
    const choices = choicesFor(course, unit);
    if (t.dataset.wuform !== undefined) {
      const item = choices.items[t.dataset.wuform];
      if (!item) return;
      item.forms = tickForm(item.forms, t.value, t.checked);
      if (templateFor(t.dataset.wuform)?.noKey) delete item.forms.key;
      document.querySelectorAll(`input[data-wuform="${CSS.escape(t.dataset.wuform)}"]`).forEach((x) => { x.checked = !!item.forms[x.value]; });
    } else {
      const set = new Set(choices.checkpoints);
      t.checked ? set.add(t.dataset.wucheck) : set.delete(t.dataset.wucheck);
      choices.checkpoints = UNIT_STAGES.map((s) => s.id).filter((s) => set.has(s));
    }
    save(course, unit, choices);
    redrawPlan(course, unit);
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.wunote === undefined || !state.pack) return;
    const { course, unit } = currentUnit();
    state.wuNotes = { ...state.wuNotes, [key(course, unit)]: t.value };
    keep('wuNotes', state.wuNotes);
  });

  Object.assign(app, { currentWhole, generateWhole, unitRunsHtml, wholePickBar, wholeView });
}
