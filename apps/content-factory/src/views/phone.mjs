/* Phone mode: plan jobs away from the PC, and the PC's side that picks them up (ADR-0027).
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { pullWorkWork } from '../core/setup.mjs';
import { templateFor, tickForm } from '../content/templates.mjs';
import { checkTicket } from '../check.mjs';
import { planJob, buildTicket, buildPrompt, formsFor, optionsFor, newJobId } from '../create/job.mjs';
import { submitButton } from '../core/ui.mjs';
import { providerTabs } from '../core/ui.mjs';
import { paths as remotePaths, catalogFrom, makeRequest, resolveRequest, requestLine, remoteStore } from '../phone/remote.mjs';
import { splitFor, toggleCode, allCodes, validCodes } from '../create/pick.mjs';
import { helperModels } from '../content/catalog.mjs';

export function install(app) {
  const { $, COURSE_ICON, esc, icon, keep, readCourses, renderMain, renderStatus, state, toast } = app;
  // From other parts of the page, looked up when called.
  const queueSummary = (...a) => app.queueSummary(...a);
  const statusModel = (...a) => app.statusModel(...a);
  const when = (...a) => app.when(...a);

  /* ---------- phone mode: plan jobs away from the PC (src/remote.mjs) ---------- */
  const R = state.remote;
  /** Open the private store jobs travel through. Null when signed out or the database isn't on. */
  function openRemote() {
    R.opening ??= (async () => {
      const [db, user] = await Promise.all([
        Promise.resolve(window.claude?.use?.('db')).catch(() => null),
        Promise.resolve(window.claude?.use?.('user')).catch(() => null),
      ]);
      const uid = await Promise.resolve(user?.id?.()).catch(() => null);
      if (!db || !uid) return null;
      try { remotePaths(uid); } catch { return null; }
      R.store = remoteStore(db, uid);
      return R.store;
    })().catch(() => null);
    return R.opening;
  }
  const pcOpen = (st) => !!st?.seenAt && Date.now() - Date.parse(st.seenAt) < 10 * 60 * 1000;

  /** Phone: read the catalog, the requests and the PC's queue. */
  async function loadPhone() {
    try {
      const [catalog, requests, status] = await Promise.all([R.store.catalog(), R.store.requests(), R.store.status()]);
      const changed = JSON.stringify([catalog, requests, status]) !== JSON.stringify([R.catalog, R.requests, R.status]);
      Object.assign(R, { catalog, requests, status, error: null });
      if (catalog && !phoneUnit().unit) state.sel = null;
      return changed;
    } catch (e) { R.error = String(e?.message ?? e); return true; }
  }
  // While the page is open on the phone, check for the PC's news now and then; never redraw under typing.
  setInterval(async () => {
    if (state.mode !== 'phone' || document.hidden) return;
    const changed = await loadPhone();
    if (!changed) return;
    renderStatus();
    const typing = document.activeElement?.matches?.('textarea, input[type="text"], select');
    if (state.tab === 'queue') renderMain();
    else if ($('#ph-sent')) $('#ph-sent').innerHTML = phoneSent();
    else if (!typing) renderMain();
  }, 20000);

  function phoneUnit() {
    const list = R.catalog?.courses ?? [];
    let course = list.find((c) => c.slug === state.sel?.course);
    let unit = course?.units.find((u) => u.number === state.sel?.unit);
    if (!unit) { course = course ?? list[0]; unit = course?.units.find((u) => u.number >= 1) ?? course?.units[0]; }
    return { course, unit };
  }

  function phoneCreateView() {
    const cat = R.catalog;
    const install = state.installState === 'available' ? `<button type="button" class="btn press" data-act="install">${icon('download', { size: 16 })}Install on this computer</button>` : '';
    const head = `<div class="ph-head"><h1 class="page-title">Create</h1>${install}</div>
      <p class="lede">You're away from your PC. Choose what to make and press <strong>Send to my PC</strong>. It's built the next time Content Factory opens there, and File Butler files it as usual.</p>`;
    if (R.error) return `${head}<div class="notice">${icon('warn')}<span>${esc(R.error)}</span></div>`;
    if (!cat?.courses?.length) return `${head}<div class="card placeholder"><p style="margin:0">Open Content Factory on your PC once. It shares your course list here, so this page can offer the units and sections.</p></div>${phoneSentBlock()}`;
    const { course, unit } = phoneUnit();
    const codes = validCodes(unit, state.codes[`${course.slug}:${unit.number}`]);
    const tpl = cat.templates.find((t) => t.id === state.template) ?? null;
    const split = splitFor(tpl?.id, state.split);
    const n = state.notes[`${course.slug}:${unit.number}`] ?? { overall: '' };
    const opts = state.options[tpl?.id] ?? {};
    const control = (d) => {
      const v = opts[d.id];
      if (d.kind === 'text') return `<label class="opt"><span>${esc(d.label)}</span><input type="text" data-ph-opt="${d.id}" value="${esc(v ?? '')}" placeholder="${esc(d.placeholder ?? '')}" /></label>`;
      if (d.kind === 'multi') return `<fieldset class="opt"><legend>${esc(d.label)}</legend><div class="checks">${d.choices.map((c) => `<label class="chk"><input type="checkbox" data-ph-opt="${d.id}" value="${esc(c)}" ${(v ?? []).includes(c) ? 'checked' : ''} />${esc(c)}</label>`).join('')}</div></fieldset>`;
      return `<label class="opt"><span>${esc(d.label)}</span><select data-ph-opt="${d.id}">${d.choices.map((c) => `<option value="${esc(c)}" ${c === (v ?? '') ? 'selected' : ''}>${c ? esc(c) : 'No preference'}</option>`).join('')}</select></label>`;
    };
    const missing = [!tpl && 'a template', !codes.length && 'at least one section'].filter(Boolean);
    const send = R.sending ? submitButton({ phase: 'queued', label: 'Sending', act: 'ph-send' })
      : R.sendError ? submitButton({ phase: 'failed', label: "Couldn't send", act: 'ph-send', reason: R.sendError, retryAct: 'ph-send' })
      : submitButton({ phase: 'idle', label: 'Send to my PC', act: 'ph-send', icon: icon('pulse', { size: 16 }) });
    return `${head}
      <section class="ph-step"><h2 class="sub">Course and unit</h2>
        <div class="cchips" role="group" aria-label="Course">${cat.courses.map((c) => `<button class="cchip" data-course="${esc(c.slug)}" data-act="ph-course" data-c="${esc(c.slug)}" aria-pressed="${c.slug === course.slug}">${icon(COURSE_ICON[c.slug] ?? 'grid', { size: 16, duo: true })}${esc(c.name)}</button>`).join('')}</div>
        <label class="opt"><span>Unit</span><select data-ph="unit">${course.units.map((u) => `<option value="${u.number}" ${u.number === unit.number ? 'selected' : ''}>Unit ${u.number} · ${esc(u.title)}</option>`).join('')}</select></label>
        ${unit.warning ? `<div class="notice">${icon('warn')}<span>${esc(unit.warning)}</span></div>` : ''}</section>
      <section class="ph-step"><div class="gal-head"><h2 class="sub">Sections</h2><div class="selbtns"><button class="btn" data-act="ph-all">Select all</button><button class="btn" data-act="ph-none" ${codes.length ? '' : 'disabled'}>Clear</button></div></div>
        <ul class="ph-secs">${unit.sections.map((s) => `<li><button class="ph-sec press" data-act="ph-section" data-code="${esc(s.code)}" aria-pressed="${codes.includes(s.code)}"><span class="tick">${codes.includes(s.code) ? icon('check', { size: 14 }) : ''}</span><b>${esc(s.code)}</b><span>${esc(s.title)}</span></button></li>`).join('')}</ul></section>
      <section class="ph-step"><h2 class="sub">Template</h2>
        <div class="ph-tpls" role="group" aria-label="Template">${cat.templates.map((t) => `<button class="btn press ph-tpl" data-act="ph-template" data-id="${esc(t.id)}" aria-pressed="${t.id === tpl?.id}">${esc(t.name)}</button>`).join('') || '<p class="muted">No templates were shared from your PC yet.</p>'}</div>
        ${tpl && codes.length > 1 ? `<div class="seg" role="group" aria-label="One document or one per section">${[['combined', 'One document'], ['each', 'One per section']].map(([v, l]) => `<button data-act="ph-split" data-v="${v}" aria-pressed="${split === v}">${l}</button>`).join('')}</div>` : ''}</section>
      ${tpl ? `<section class="ph-step"><h2 class="sub">Notes and options</h2>
        <label class="opt wide"><span>Notes for the whole job</span><textarea data-ph-note="overall" rows="3" placeholder="e.g. keep it to one page">${esc(n.overall ?? '')}</textarea></label>
        ${phoneOptions(tpl.id).length ? `<div class="optgrid">${phoneOptions(tpl.id).map(control).join('')}</div>` : ''}
        <fieldset class="opt forms"><legend>Also make</legend><div class="checks">${formsFor(tpl.id).map((f) => `<label class="chk"><input type="checkbox" data-ph-form="${f.id}" ${state.forms[f.id] ? 'checked' : ''} /><span>${esc(f.label)}<small>${esc(f.hint)}</small></span></label>`).join('')}</div></fieldset></section>` : ''}
      <div class="pickbar ph-bar${missing.length ? '' : ' ready'}" role="status" aria-live="polite">${missing.length ? `<span>Still to choose: ${missing.join(' and ')}.</span>` : `<span>${icon('check', { size: 16 })}${esc(tpl.name)} · ${esc(course.name)} Unit ${unit.number} · ${codes.length === 1 ? 'Section' : 'Sections'} ${esc(codes.join(', '))}</span>${providerTabs(state.settings.provider)}${send}`}</div>
      <p class="muted ph-fine">Your PC checks the sections against WorkWork before it builds anything. File names come from WorkWork there, not from this page.</p>
      ${phoneSentBlock()}`;
  }

  /** A phone request never requests Codex pictures, so its form never offers pictures or a picture style. */
  const phoneOptions = (id) => optionsFor(id).filter((d) => d.id !== 'pictures' && d.id !== 'pictureStyle');
  const phoneSentBlock = () => `<h2 class="sub">Sent from here</h2><div id="ph-sent">${phoneSent()}</div>`;
  function phoneSent() {
    const reqs = [...R.requests].reverse().slice(0, 15);
    if (!reqs.length) return '<p class="muted">Nothing sent yet.</p>';
    const cname = (slug) => R.catalog?.courses?.find((c) => c.slug === slug)?.name ?? slug;
    const tname = (id) => R.catalog?.templates?.find((t) => t.id === id)?.name ?? id;
    return `<ul class="ph-reqs">${reqs.map((r) => {
      const l = requestLine(r, R.status);
      return `<li class="ph-req"><div><b>${esc(tname(r.familyId))}</b><span class="muted">${esc(cname(r.course))} · Unit ${esc(r.unit)} · ${esc(r.codes.join(', '))} · sent ${esc(when(r.createdAt))}</span>
        ${l.reason ? `<span class="ph-why">${esc(l.reason)}</span>` : ''}</div>
        <div class="ph-reqside"><span class="st ${l.tone}"><i></i>${esc(l.label)}</span>${r.state === 'waiting' ? `<button class="btn press" data-act="ph-cancel" data-id="${esc(r.id)}">Cancel</button>` : ''}</div></li>`;
    }).join('')}</ul>`;
  }

  function phoneQueueView() {
    const st = R.status;
    const head = `<div class="ph-head"><h1 class="page-title">Queue</h1><button class="btn press" data-act="ph-refresh">${icon('refresh', { size: 16 })}Refresh</button></div>`;
    if (!st) return `${head}<div class="card placeholder"><p style="margin:0">Your PC hasn't reported yet. Open Content Factory there and its queue shows here.</p></div>${phoneSentBlock()}`;
    const open = pcOpen(st);
    return `${head}<p class="lede">${esc(st.device ?? 'Your PC')} ${open ? 'is open now.' : `was last open ${esc(when(st.seenAt))}. Jobs wait until Content Factory opens there.`}${st.paused ? ' The queue is paused.' : ''}</p>
      <section class="qsum card" id="qsum" aria-label="Queue progress">${queueSummary(st)}</section>
      <h2 class="sub">Recent jobs</h2>
      <ul class="ph-jobs">${st.jobs.slice(0, 20).map((j) => `<li class="qitem"><span class="qt">${esc(j.title)}</span><span class="qw">${esc(j.where)}</span><span class="qs"><span class="st ${esc(j.tone)}"><i></i>${esc(j.label)}</span><span class="muted">${esc(when(j.createdAt))}</span></span></li>`).join('') || '<li class="qempty">No jobs yet.</li>'}</ul>
      ${phoneSentBlock()}`;
  }

  function phoneInput(t) {
    const { course, unit } = phoneUnit();
    if (!course) return;
    if (t.dataset.ph === 'unit') { state.sel = { course: course.slug, unit: Number(t.value) }; keep('sel', state.sel); renderMain(); return; }
    if (t.dataset.phNote !== undefined) {
      const k = `${course.slug}:${unit.number}`, cur = state.notes[k] ?? { overall: '', sections: {} };
      state.notes = { ...state.notes, [k]: { ...cur, overall: t.value } }; keep('notes', state.notes); return;
    }
    if (t.dataset.phOpt !== undefined) {
      const fam = state.template, o = { ...(state.options[fam] ?? {}) };
      if (t.type === 'checkbox') { const set = new Set(o[t.dataset.phOpt] ?? []); t.checked ? set.add(t.value) : set.delete(t.value); o[t.dataset.phOpt] = [...set]; } else o[t.dataset.phOpt] = t.value;
      state.options = { ...state.options, [fam]: o }; keep('options', state.options); return;
    }
    if (t.dataset.phForm !== undefined) {
      state.forms = tickForm(state.forms, t.dataset.phForm, t.checked);
      document.querySelectorAll('input[data-ph-form]').forEach((x) => { x.checked = !!state.forms[x.dataset.phForm]; });
    }
  }

  /** Phone buttons. Returns true when it handled the click. */
  async function phoneAct(act, b) {
    if (!act?.startsWith('ph-')) return false;
    const { course, unit } = phoneUnit();
    const k = course && `${course.slug}:${unit.number}`;
    const setCodes = (codes) => { state.codes = { ...state.codes, [k]: codes }; keep('codes', state.codes); };
    if (act === 'ph-course') { const c = R.catalog.courses.find((x) => x.slug === b.dataset.c); const u = c?.units.find((x) => x.number >= 1) ?? c?.units[0]; if (u) { state.sel = { course: c.slug, unit: u.number }; keep('sel', state.sel); } }
    else if (act === 'ph-section') setCodes(toggleCode(unit, validCodes(unit, state.codes[k]), b.dataset.code));
    else if (act === 'ph-all') setCodes(allCodes(unit));
    else if (act === 'ph-none') setCodes([]);
    else if (act === 'ph-template') { state.template = b.dataset.id; keep('template', state.template); }
    else if (act === 'ph-split') { state.split = b.dataset.v; keep('split', state.split); }
    else if (act === 'ph-refresh') { await loadPhone(); renderStatus(); }
    else if (act === 'ph-cancel') {
      const r = await R.store.moveRequest(b.dataset.id, 'waiting', { state: 'cancelled' });
      toast(r ? 'Cancelled. Your PC won\'t build it.' : 'Your PC already picked that one up. Cancel it in the Queue on your PC.', { tone: r ? 'ok' : 'bad' });
      await loadPhone();
    } else if (act === 'ph-send') {
      if (R.sending) return true;
      R.sending = true; R.sendError = null; renderMain();
      try {
        const req = makeRequest({ provider: state.settings.provider, course: course.slug, unit: unit.number, codes: validCodes(unit, state.codes[k]), familyId: state.template, split: state.split, forms: state.forms, options: state.options[state.template] ?? {}, notes: state.notes[k] ?? {} }, { id: newJobId(), known: state.remote.catalog?.templates?.map((t) => t.id) ?? null });
        await R.store.addRequest(req);
        await loadPhone();
        toast(pcOpen(R.status) ? 'Sent. Your PC is open, so it starts shortly.' : 'Sent. It builds when Content Factory opens on your PC.', { tone: 'ok' });
      } catch (e) { R.sendError = String(e?.message ?? e); }
      finally { R.sending = false; }
    }
    renderMain();
    return true;
  }

  /* ---------- the PC's side of phone mode ---------- */
  /** Share the course list with the phone, only when it changed. */
  async function publishCatalog() {
    if (!state.pack || !state.gallery?.families?.length) return;
    const store = await openRemote();
    if (!store) return;
    await store.saveCatalog(catalogFrom(state.pack, state.gallery, { device: state.device })).catch(() => {});
    renderStatus();
  }

  let statusTimer = null;
  /** Tell the phone how the queue stands (a little after the last change; the store skips repeats). */
  function pushStatus() {
    if (!state.ctl || state.mode !== 'ready') return;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(async () => {
      const store = await openRemote();
      if (store && state.ctl) await store.saveStatus(statusModel()).catch(() => {});
    }, 1500);
  }
  setInterval(() => pushStatus(), 4 * 60 * 1000);

  let picking = false;
  /**
   * Build the jobs sent from the phone, as Generate would: WorkWork brought up to date first, then each
   * request rebuilt against it. A request whose sections WorkWork no longer has is held with the reason.
   */
  async function pickupRequests() {
    if (picking || !state.ctl || !state.pack || !state.gallery?.families) return;
    const store = await openRemote();
    if (!store) return;
    picking = true;
    try {
      const all = await store.requests();
      const stale = all.filter((r) => r.state === 'claimed' && r.claimedBy === state.device && !r.jobId && Date.now() - Date.parse(r.updatedAt) > 10 * 60 * 1000);
      for (const r of stale) await store.moveRequest(r.id, 'claimed', { state: 'held', reason: "Content Factory stopped while picking this up. Check the Queue on your PC; send it again if it isn't there." });
      const waiting = all.filter((r) => r.state === 'waiting');
      if (!waiting.length) return;
      let pulled = false;
      if (!state.ctl.running && state.checks?.workwork?.canPull) {
        const r = await pullWorkWork(state.sys, state.checks.workwork.dir);
        pulled = r.ok;
        if (r.ok) { picking = 'reading'; await readCourses(); }
        if (!state.pack) return;
      }
      let queued = 0; const held = [];
      for (const req of waiting) {
        const claimed = await store.moveRequest(req.id, 'waiting', { state: 'claimed', claimedBy: state.device });
        if (!claimed) continue;
        try {
          const res = resolveRequest(claimed, state.pack);
          if (!res.ok) throw new Error(res.problem);
          const family = state.gallery.families.find((f) => f.id === claimed.familyId) ?? { id: claimed.familyId, name: templateFor(claimed.familyId).type.replace(/_/g, ' ') };
          const plan = planJob({ pack: state.pack, course: res.course, unit: res.unit, codes: res.codes, split: splitFor(family.id, claimed.split), familyId: family.id, forms: claimed.forms, libreoffice: !!state.checks?.libreoffice?.ok });
          if (plan.problems.length) throw new Error(plan.problems.join(' '));
          const jobId = newJobId();
          const jobFolder = `${state.checks.outbox.dir}${state.sys.sep}<job-id>`;
          const earlier = app.earlierFor({ course: res.course, unit: res.unit, codes: res.codes, type: templateFor(family.id)?.type });
          const prompt = buildPrompt({ earlier, sep: state.sys.sep, family, course: res.course, unit: res.unit, plan, notes: claimed.notes, options: { ...claimed.options, pictures: '' }, optionDefs: optionsFor(family.id), jobFolder }); // a phone request never requests Codex pictures
          const ticket = buildTicket({ plan, pack: state.pack, course: res.course, unit: res.unit, familyId: family.id, jobId, createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), pulled, device: state.device });
          const bad = checkTicket(ticket);
          if (bad.length) throw new Error(bad.map((p) => p.message).join(' '));
          await state.ctl.submit(ticket, prompt.split('<job-id>').join(jobId), { copies: app.earlierCopiesFor(earlier), provider: claimed.provider, model: app.pickedModel?.(claimed.provider === 'codex' ? 'codex' : 'claude') ?? '', helperModels: helperModels(state.settings.stepModels) });
          await store.moveRequest(req.id, 'claimed', { state: 'queued', jobId });
          queued++;
        } catch (e) {
          const reason = String(e?.message ?? e).replace(/^E[A-Z]+:\s*/, '');
          await store.moveRequest(req.id, 'claimed', { state: 'held', reason }).catch(() => {});
          held.push(reason);
        }
      }
      if (queued) toast(`Picked up ${queued} job${queued === 1 ? '' : 's'} sent from your phone.`, { tone: 'ok' });
      if (held.length) toast(`${held.length} job${held.length === 1 ? '' : 's'} from your phone held: ${held[0]}`, { tone: 'bad' });
      pushStatus();
    } catch { /* tried again on the next check */ } finally { picking = false; }
  }
  setInterval(() => { if (state.mode === 'ready') pickupRequests(); }, 30000);
  addEventListener('focus', () => { if (state.mode === 'ready') pickupRequests(); });

  Object.assign(app, { loadPhone, openRemote, pcOpen, phoneAct, phoneCreateView, phoneInput, phoneQueueView, pickupRequests, publishCatalog, pushStatus });
}
