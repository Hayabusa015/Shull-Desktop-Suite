/* Review tab: the rendered pages, the checks, your decision, then File (playbook C6).
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { documents, pdfPairs, runChecks as autoChecks, fileState, filedBadge, replaceable, canDecide, needsReview, reviewable, reviewStatus, DECISIONS } from '../review/review.mjs';
import { renderPdf } from '../review/pdfview.mjs';
import { keepFocus } from '../core/ui.mjs';
import { sendBackState, sentBackFrom, recordSentBack, redoJob } from '../review/sendback.mjs';
import { saveReviews } from '../core/settings.mjs';
import { standingFor } from '../create/standing.mjs';
import { typeLabel } from '../create/pick.mjs';
import { queueGroups, rowTime, topicOf } from '../run/queuelist.mjs';
import { CF_VERSION } from '../content/ticket.mjs';

export function install(app) {
  const { $, PDFJS, esc, icon, renderTabs, state } = app;
  // From other parts of the page, looked up when called.
  const jobTitle = (...a) => app.jobTitle(...a);
  const when = (...a) => app.when(...a);

  /* ---------- Review (playbook C6): the rendered pages, the checks, your decision, then File ---------- */
  // pdf.js, pinned to the version in package.json (tests use that copy), from a CDN the artifact allows.
  let pdfLoading = null;
  const pdfLib = () => pdfLoading ??= (async () => {
    const lib = await import(PDFJS.js);
    try { // a real worker from a blob; if the window refuses, pdf.js falls back to loading the worker itself
      const code = await (await fetch(PDFJS.worker)).text();
      lib.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), { type: 'module' });
    } catch { lib.GlobalWorkerOptions.workerSrc = PDFJS.worker; }
    return lib;
  })();

  const reviewJobs = () => (state.ctl ? reviewable(state.ctl.jobs) : []);
  /** Under the Queue's own headings: what waits on Matt first, what is saved below it. */
  const reviewGroups = () => queueGroups(app.shownJobs(reviewJobs()).map((job) => ({ job, key: app.listKey(job) })));
  const currentReview = () => reviewJobs().find((j) => j.ticket.jobId === state.reviewJob) ?? reviewGroups()[0]?.rows[0].job ?? null;
  /** A page's picture is of the file File Butler looked at: made again under the same name, it is another one. */
  const pdfKey = (job, o) => `${pdfName(job, o)}${o.receipt?.sha256 ?? ''}`, pdfName = (job, o) => `${job.dir}|${o.expectedName}|`;
  const fileOf = (job, o) => o.receipt?.file ?? o.expectedName;
  const pdfStatus = (job) => Object.fromEntries(documents(job).flatMap((d) => d.outputs).filter((o) => o.format === 'pdf').map((o) => [o.expectedName, state.pdf.get(pdfKey(job, o)) ?? null]).filter(([, v]) => v).map(([k, v]) => [k, v.error ? { error: v.error } : { pages: v.pages }]));

  async function loadReviewPdfs() {
    const job = currentReview();
    if (!job || !state.sys) return;
    const todo = documents(job).flatMap((d) => d.outputs).filter((o) => o.format === 'pdf' && o.receipt && o.receipt.status !== 'missing' && !state.pdf.has(pdfKey(job, o)));
    if (!todo.length) return;
    for (const o of todo) {
      for (const k of [...state.pdf.keys()]) if (k.startsWith(pdfName(job, o))) state.pdf.delete(k); // the one it replaces
      state.pdf.set(pdfKey(job, o), { loading: true });
    }
    let lib;
    try { lib = await pdfLib(); } catch (e) { for (const o of todo) state.pdf.set(pdfKey(job, o), { error: `The PDF viewer couldn't load (${String(e?.message ?? e)}).` }); rerenderReview(); return; }
    for (const o of todo) {
      const k = pdfKey(job, o);
      try {
        const b64 = await state.sys.readBase64(state.sys.join(job.dir, fileOf(job, o)));
        state.pdf.set(k, await renderPdf(lib, b64, { scale: 2.4, standardFontDataUrl: PDFJS.fonts }));
      } catch (e) { state.pdf.set(k, { error: String(e?.message ?? e).slice(0, 200) }); }
      rerenderReview();
    }
  }

  const reviewSig = () => JSON.stringify([state.ctl?.loaded, state.reviewJob, reviewJobs().map((j) => [j.ticket.jobId, j.receipt?.state, j.receipt?.sequence, j.receipt?.stale, j.fileRequest?.requestId, j.receipt?.fileRequestId, !!j.finished]), state.reviews, state.settings.hiddenJobs, state.showHidden, state.justFiled.size, [...state.pdf].filter(([, v]) => !v.loading).map(([k]) => k)]);
  let lastReviewSig = '';
  function rerenderReview(force = false) {
    if (state.tab !== 'review' || state.mode !== 'ready' || !$('#rv')) return;
    const sig = reviewSig();
    if (!force && sig === lastReviewSig) return;
    if (document.activeElement?.closest?.('#rv textarea')) return; // never redraw under someone typing
    lastReviewSig = sig;
    const y = $('#main').scrollTop, at = $('#rv .qlist')?.scrollTop ?? 0;
    keepFocus($('#rv'), () => { $('#rv').outerHTML = reviewBody(); return $('#rv'); });
    $('#main').scrollTop = y;
    if ($('#rv .qlist')) $('#rv .qlist').scrollTop = at;
    loadReviewPdfs(); // another job may have come to the page, or its files
  }
  /** Review on the page. The list is as long as what was made: the chosen job's row is in sight in it. */
  function drawReview() {
    $('#main').innerHTML = reviewView();
    const list = $('#rv .qlist'), row = list?.querySelector('[aria-current=true]');
    if (row) {
      const a = list.getBoundingClientRect(), b = row.getBoundingClientRect();
      if (b.top < a.top || b.bottom > a.bottom) list.scrollTop += b.top - a.top - (a.height - b.height) / 2;
    }
    loadReviewPdfs();
  }
  /** Another job from the list: the list and the keyboard stay where they are, and the job shows from its top. */
  function pickReview(id) {
    state.reviewJob = id; app.keep('reviewJob', id);
    $('#rv textarea:focus')?.blur(); // or it would stay on the job he is writing about
    rerenderReview(true);
    const top = $('#rv .rvdetail').getBoundingClientRect().top, view = $('#main').getBoundingClientRect();
    if (top < view.top || top > view.top + view.height / 2) $('#main').scrollTop += top - view.top - 16;
  }
  function renderReviewParts() {
    const n = state.ctl ? needsReview(state.ctl.jobs, state.reviews).length : 0;
    if (n !== state.reviewCount) { state.reviewCount = n; renderTabs(); }
    for (const j of state.ctl?.jobs ?? []) { // the checkmark draws once, when filing finishes while you're looking
      const id = j.ticket.jobId, k = fileState(j).key, was = state.fileKeys.get(id);
      if (k === 'filed' && was && was !== 'filed') { state.justFiled.add(id); setTimeout(() => state.justFiled.delete(id), 2500); }
      state.fileKeys.set(id, k);
    }
    rerenderReview();
  }

  function copyRoute(receipt, key) {
    if (!receipt || ['blocked', 'waiting', 'not-finished', 'filed'].includes(key)) return ''; // saved: the badge says it
    const outputs = receipt.outputs.filter(o => o.status !== 'missing' || o.filed?.pc?.verified);
    const total = outputs.length;
    if (!total) return '';
    const n = outputs.filter((o) => o.filed?.shullScience?.verified).length;
    const phase = n === total ? 'done' : key === 'try-again' ? 'issue' : key === 'filing' ? 'active' : 'waiting';
    const note = { requested: 'Waiting for File Butler', filing: 'Saving…', 'try-again': 'What is saved is kept. Try again saves the rest.' }[key] || 'Ready to save';
    return `<div class="copy-route" role="group" aria-label="Saving">
      <div class="copy-stop" data-step="${phase}"><div class="copy-caption">SHULL Science<b>${n} / ${total}</b></div>
        <div class="copy-track" role="progressbar" aria-label="Saved in SHULL Science" aria-valuemin="0" aria-valuenow="${n}" aria-valuemax="${total}"><i style="width:${100 * n / total}%"></i></div></div>
      <span class="copy-note" role="status">${note}</span></div>`;
  }

  function reviewView() {
    if (!state.ctl) return `<h1 class="page-title">Review</h1><div class="card placeholder"><p class="lede" role="status" style="margin:0">${state.opened ? 'Review opens once Claude Code, WorkWork and the outbox are set up and a job has finished.' : 'Reading your jobs…'}</p></div>`;
    lastReviewSig = reviewSig();
    return `<h1 class="page-title">Review</h1>${reviewBody()}`;
  }

  function reviewBody() {
    // A removed job opened from the Unit map still shows, though the list doesn't have it.
    if (!state.ctl.loaded) return '<div id="rv"><div class="card placeholder"><p class="lede" role="status" style="margin:0">Reading your jobs…</p></div></div>';
    if (!reviewJobs().length) return `<div id="rv"><div class="card placeholder"><p class="lede" style="margin:0">Nothing to review yet. Generated documents show up here once a job has finished and File Butler has checked it.</p></div></div>`;
    const job = currentReview();
    const tidy = app.tidyRow();
    if (!job) return `<div id="rv">${tidy}<div class="card placeholder"><p class="lede" style="margin:0">Nothing left to review. What you saved is in Files.</p></div></div>`;
    state.reviewJob = job.ticket.jobId;
    const list = reviewGroups().map((g) => `<li class="qday">${esc(g.label)} <span class="muted">${g.rows.length}</span></li>${g.rows.map(({ job: j, at }) => {
      const st = app.jobLook(j), t = jobTitle(j.ticket), topic = topicOf(j.ticket);
      return `<li><button class="qitem press" data-act="view-review" data-id="${j.ticket.jobId}" aria-current="${j.ticket.jobId === job.ticket.jobId}">
        ${app.jobIcon(j.ticket.template)}<span class="qname"><span class="qt">${esc(t.title)}</span>${topic ? ` <span class="qtopic">${esc(topic)}</span>` : ''}</span><span class="qw">${esc(t.where)}</span>
        <span class="qs"><span class="st ${st.tone}"><i></i>${esc(st.says)}</span><span class="muted">${esc(rowTime(at))}</span></span></button></li>`;
    }).join('')}`).join('');
    return `<div id="rv" class="qgrid"><div class="qside">${tidy}<ul class="qlist" aria-label="Jobs to review">${list}</ul></div><section class="rvdetail">${reviewDetail(job)}</section></div>`;
  }

  /** A magnifier with + or − (or plain), drawn here: the icon set has none. */
  const GLASS = (sign = '') => `<svg class="i" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/>${sign ? '<path d="M7.5 10.5h6"/>' : ''}${sign === 'plus' ? '<path d="M10.5 7.5v6"/>' : ''}</svg>`;
  const ZOOMS = [1, 1.5, 2, 3];

  /** The page viewer: one page large, zoomable, with the other pages and the Student/Key twin a key away. */
  function renderZoom() {
    let m = $('#pzoom');
    const z = state.zoom;
    if (!z) { m?.remove(); return; }
    const v = state.pdf.get(z.k), twin = z.o ? state.pdf.get(z.o) : null;
    if (!v?.images?.length) { state.zoom = null; m?.remove(); return; }
    z.i = Math.max(0, Math.min(z.i, v.images.length - 1));
    if (!m) { m = document.createElement('div'); m.id = 'pzoom'; m.className = 'modal pzoom'; document.body.append(m); }
    if (z.course) m.dataset.course = z.course; else delete m.dataset.course;
    const twinLabel = z.label === 'Student' ? 'Key' : 'Student';
    const pct = Math.round(ZOOMS[z.z] * 100);
    m.innerHTML = `<div class="zsheet" role="dialog" aria-modal="true" aria-label="${esc(z.label)} page ${z.i + 1} of ${v.images.length}">
      <div class="zbar">
        <div class="zgroup"><button class="btn press" data-act="zoom-prev" ${z.i ? '' : 'disabled'} aria-label="Previous page">‹</button><span class="zpage">${esc(z.label)} · page ${z.i + 1} of ${v.images.length}</span><button class="btn press" data-act="zoom-next" ${z.i < v.images.length - 1 ? '' : 'disabled'} aria-label="Next page">›</button></div>
        ${twin?.images?.length ? `<div class="seg" role="group" aria-label="Student or key">${['Student', 'Key'].map((l) => `<button data-act="zoom-flip" data-to="${l}" aria-pressed="${z.label === l}">${l}</button>`).join('')}</div>` : ''}
        <div class="zgroup"><button class="btn press" data-act="zoom-out" ${z.z ? '' : 'disabled'} aria-label="Smaller">${GLASS('minus')}</button><button class="btn press zpct" data-act="zoom-fit" title="Fit the window">${z.z ? `${pct}%` : 'Fit'}</button><button class="btn press" data-act="zoom-in" ${z.z < ZOOMS.length - 1 ? '' : 'disabled'} aria-label="Larger">${GLASS('plus')}</button></div>
        <button class="btn press" data-act="zoom-close">${icon('x', { size: 16 })}Close</button>
      </div>
      <div class="zstage${z.z ? ' zoomed' : ''}"><img src="${v.images[z.i]}" alt="${esc(z.label)} page ${z.i + 1}" style="${z.z ? `width:${pct}%` : ''}" /></div>
      <p class="zhint muted">← → pages · + − size · ${twin?.images?.length ? `K flips to the ${twinLabel.toLowerCase()} · ` : ''}Esc closes</p></div>`;
    m.querySelector('[data-act=zoom-close]').focus({ preventScroll: true });
  }
  function zoomAct(act, b) {
    const z = state.zoom;
    if (act === 'zoom-page') { state.zoom = { k: b.dataset.k, o: b.dataset.o || null, label: b.dataset.label, i: Number(b.dataset.i), z: 0, course: b.closest('[data-course]')?.dataset.course || '' }; }
    else if (!z) return false;
    else if (act === 'zoom-close') state.zoom = null;
    else if (act === 'zoom-prev') z.i--;
    else if (act === 'zoom-next') z.i++;
    else if (act === 'zoom-in') z.z = Math.min(ZOOMS.length - 1, z.z + 1);
    else if (act === 'zoom-out') z.z = Math.max(0, z.z - 1);
    else if (act === 'zoom-fit') z.z = 0;
    else if (act === 'zoom-flip') { if (b.dataset.to !== z.label && z.o) state.zoom = { ...z, k: z.o, o: z.k, label: b.dataset.to }; }
    else return false;
    renderZoom();
    return true;
  }
  document.addEventListener('keydown', (e) => {
    const z = state.zoom;
    if (!z || e.target.closest?.('input, textarea, select')) return;
    const act = { Escape: 'zoom-close', ArrowLeft: 'zoom-prev', ArrowRight: 'zoom-next', '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out', '0': 'zoom-fit' }[e.key]
      ?? ((e.key === 'k' || e.key === 'K') && z.o ? 'zoom-flip' : null);
    if (!act) return;
    e.preventDefault();
    const v = state.pdf.get(z.k);
    if ((act === 'zoom-prev' && !z.i) || (act === 'zoom-next' && z.i >= (v?.images?.length ?? 1) - 1)) return;
    zoomAct(act, { dataset: { to: z.label === 'Student' ? 'Key' : 'Student' } });
  });
  // A click on the dark backdrop closes the viewer.
  document.addEventListener('click', (e) => { if (e.target.id === 'pzoom') zoomAct('zoom-close'); });

  function pageColumn(job, o, label, other = null) {
    if (!o) return `<div class="pcol none"><h4>${label}</h4><p class="muted">No ${label.toLowerCase()} PDF for this one.</p></div>`;
    const v = state.pdf.get(pdfKey(job, o));
    const body = !job.receipt || job.receipt.stale ? '<p class="muted">Waiting for File Butler to check it.</p>'
      : !o.receipt || o.receipt.status === 'missing' ? '<p class="muted">Not in the job folder.</p>'
      : !v || v.loading ? '<p class="muted">Opening…</p>'
      : v.error ? `<div class="notice">${icon('warn')}<span>Couldn't open this PDF. ${esc(v.error)}</span></div>`
      : `<div class="pages">${v.images.map((src, i) => `<button type="button" class="pgbtn" data-act="zoom-page" data-course="${esc(job.ticket?.course ?? job.course ?? '')}" data-k="${esc(pdfKey(job, o))}" data-o="${other ? esc(pdfKey(job, other)) : ''}" data-label="${esc(label)}" data-i="${i}" title="Open page ${i + 1} large"><img src="${src}" alt="${esc(label)} page ${i + 1} of ${v.pages}" /><span class="pgzoom" aria-hidden="true">${GLASS('plus')}</span></button>`).join('')}</div>${v.truncated ? `<p class="muted">First ${v.images.length} of ${v.pages} pages.</p>` : ''}`;
    return `<div class="pcol"><h4>${label}<span class="muted"> · ${esc(o.expectedName)}${v?.pages ? ` · ${v.pages} page${v.pages === 1 ? '' : 's'}` : ''}</span></h4>${body}</div>`;
  }

  /** Send back for revision: one press makes the next attempt from your notes (review/sendback.mjs). */
  function sendBackRow(job, sb) {
    const id = job.ticket.jobId;
    if (sb.key === 'sent') {
      const there = state.ctl.jobs.some((j) => j.ticket.jobId === sb.sentAs);
      return `<div class="decrow sendback sent">${icon('check', { size: 16 })}<span>Sent back for revision as job ${esc(sb.sentAs.slice(-6))}.</span>${there ? `<button class="btn press" data-act="open-queue-job" data-id="${esc(sb.sentAs)}">Open it in the Queue</button>` : ''}</div>`;
    }
    const busy = state.generating;
    const what = sb.key === 'revise'
      ? 'Revises the saved document with your notes. This version is kept too.'
      : 'Makes a new attempt that starts from these files and your notes, and puts it in the Queue. These files stay as they are.';
    return `<div class="decrow sendback"><button class="btn press ripple" data-act="send-back" data-id="${id}" ${sb.can && !busy ? '' : 'disabled'} ${sb.why ? `title="${esc(sb.why)}"` : ''}>${icon('refresh', { size: 16 })}Send back for revision</button>
        <span class="muted">${esc(sb.can ? what : sb.why)}</span>
        ${sb.key === 'revise' ? `<button class="btn press" data-act="revise-from-job" data-id="${id}">Pick the changes from a list</button>` : ''}</div>`;
  }

  /** Keep this note for every new document of the type, in this course. Only this press adds one. */
  function standingRow(job) {
    const t = job.ticket, n = standingFor(state.settings, t).length, what = typeLabel(t.type);
    return `<div class="decrow sendback"><button class="btn press" data-act="standing-add" data-id="${t.jobId}">${icon('plus', { size: 16 })}Use this note on every new ${esc(what)}</button>
        <span class="muted">Goes into the prompt of each new one in this course.${n ? ` ${n} so far.` : ''} See or remove them in Settings, Courses and names.</span></div>`;
  }

  function reviewDetail(job) {
    const c = state.ctl, st = reviewStatus(c.statusOf(job), state.reviews[job.ticket.jobId]), t = jobTitle(job.ticket);
    const checks = autoChecks(job, pdfStatus(job));
    const docs = documents(job);
    const fs = fileState(job);
    const badge = filedBadge(job);
    const dec = state.reviews[job.ticket.jobId];
    const note = state.reviewNote[job.ticket.jobId] ?? dec?.note ?? '';
    const r = job.receipt && !job.receipt.stale ? job.receipt : null;
    const sb = sendBackState(job, state.reviews);
    const from = sentBackFrom(state.reviews, job.ticket.jobId);
    const sym = { pass: icon('check', { size: 16 }), fail: icon('warn', { size: 16 }), wait: '<i class="dotwait"></i>', info: icon('info', { size: 16 }) };
    const previews = docs.map((d) => {
      const pairs = pdfPairs(d);
      const head = `${d.sections.length === 1 ? `Section ${d.sections[0]}` : d.sections.length ? `Sections ${d.sections.join(', ')}` : 'Course reference'}`;
      return `<div class="doccard"><h3 class="sub3">${esc(head)}</h3>${pairs.length ? pairs.map((p) => `<div class="pair">
        ${(p.student?.version || p.key?.version) ? `<div class="pairhead">Version ${esc(p.student?.version ?? p.key?.version)}${p.student?.differentiation ? ` · ${esc(p.student.differentiation)}` : ''}</div>` : (p.student?.differentiation ? `<div class="pairhead">${esc(p.student.differentiation)}</div>` : '')}
        <div class="pcols">${pageColumn(job, p.student, 'Student', p.key)}${pageColumn(job, p.key, 'Key', p.student)}</div></div>`).join('') : `<p class="muted">This document has no PDF to preview: ${d.outputs.map((o) => esc(o.expectedName)).join(', ')}.</p>`}</div>`;
    }).join('');
    const dbtn = (k, label) => { const a = canDecide(job, k, state.reviews); return `<button class="btn press ripple${dec?.state === k ? ' chosen' : ''}" aria-pressed="${dec?.state === k}" data-act="decide" data-d="${k}" data-id="${job.ticket.jobId}" ${a.can ? '' : 'disabled'} ${a.why ? `title="${esc(a.why)}"` : ''}>${label}</button>`; };
    const lastWhy = ['approved', 'ready-for-class'].map((k) => canDecide(job, k, state.reviews)).find((a) => !a.can)?.why;
    // One press reviews and saves. The separate buttons are there only when that one can't be.
    const quick = fs.key === 'ready' && fs.can && canDecide(job, 'approved', state.reviews).can && (!dec || dec.state === 'needs-revision');
    const going = fs.key === 'filing' || fs.key === 'requested';
    return `<div class="qjtop" data-course="${esc(job.ticket.course)}"><div><h2 class="sub" style="margin:0">${esc(t.title)}</h2><p class="muted" style="margin:2px 0 0">${esc(t.where)} · ${docs.flatMap((d) => d.outputs).length} files</p></div>
        <span class="st big ${st.tone}"><i></i>${esc(st.label)}</span></div>
      <div class="card checkscard"><div class="chkhead"><strong>Automatic checks</strong><span class="muted">They show the files are the ones asked for. They don't judge the science or the teaching: that's your review.</span></div>
        <ul class="autochecks">${checks.map((k) => `<li class="ac ${k.state}"><span class="acs">${sym[k.state]}</span><div><div class="acl">${esc(k.label)}</div><div class="acd">${esc(k.detail)}</div></div></li>`).join('')}</ul></div>
      <div class="gal-head"><h2 class="sub">Pages</h2><div class="seg" role="group" aria-label="Page size">${[['side', 'Side by side'], ['large', 'Large']].map(([v, l]) => `<button data-act="pages-size" data-v="${v}" aria-pressed="${state.pageSize === v}">${l}</button>`).join('')}</div></div>
      <p class="muted pagetip">Click a page to open it full size.</p>
      <div class="docs${state.pageSize === 'large' ? ' large' : ''}">${previews}</div>
      <h2 class="sub">Your review</h2>
      <div class="card"><div class="decrow">${quick ? `<button class="btn primary press" data-act="approve-save" data-id="${job.ticket.jobId}" data-d="approved">${icon('check', { size:16 })}Approve &amp; Save</button>` : dbtn('approved', `${icon('check', { size: 16 })}Approve`)}${dbtn('needs-revision', 'Needs revision')}${dbtn('ready-for-class', 'Ready for class')}
        ${dec ? `<span class="muted">${esc(DECISIONS[dec.state])} · ${esc(when(dec.at))}</span>` : ''}</div>
        ${lastWhy && !dec ? `<p class="muted" style="margin:8px 0 0">${esc(lastWhy)}</p>` : ''}
        ${from ? `<div class="okline sbfrom">${icon('refresh', { size: 16 })}<span>A revision of job ${esc(from.jobId.slice(-6))}, sent back with your notes.</span></div>` : ''}
        <label class="opt wide" style="margin-top:12px"><span>What to change, or notes for yourself</span><textarea data-review-note="${job.ticket.jobId}" rows="3" placeholder="e.g. Question 4 is too hard; the key is missing units">${esc(note)}</textarea></label>
        ${sendBackRow(job, sb)}${standingRow(job)}</div>
      <h2 class="sub">Save</h2>
      <div class="card filecard ${fs.key}${going ? ' going' : ''}${state.justFiled.has(job.ticket.jobId) ? ' just' : ''}">
        ${copyRoute(r, fs.key)}
        <div class="fbody">
          ${fs.key === 'filed' && badge ? `<div class="fbadges">${badge.shullScience ? `<span class="fb ok">${icon('check', { size: 14 })}Saved in SHULL Science</span>` : `<span class="fb bad">${badge.pc ? 'On this PC only' : 'Not confirmed'}</span>`}<span class="muted">${esc(when(badge.at))}${badge.files < badge.of ? ` · ${badge.files} of ${badge.of} files` : ''}</span></div>` : ''}
          ${(() => { if (!r) return ''; const outErr = ['partly-filed', 'failed'].includes(r.state) ? r.outputs.filter((o) => o.error) : []; const seen = new Set(outErr.map((o) => o.error.message));
            const probs = ['partly-filed', 'failed', 'mismatch', 'rejected'].includes(r.state) ? r.problems.filter((p) => !seen.has(p.message)) : [];
            const rep = new Map(replaceable(job).map((x) => [x.line, x]));
            return (probs.length ? `<ul class="fprob">${probs.map((p) => `<li>${esc(p.message)}</li>`).join('')}</ul>` : '')
              + (outErr.length ? `<ul class="fprob">${outErr.map((o) => `<li><code>${esc(o.file ?? o.line)}</code>: ${esc(o.error.message)}${rep.has(o.line) ? `<div class="replrow"><button class="btn press" data-act="replace-older" data-id="${job.ticket.jobId}" data-line="${esc(o.line)}" ${fs.can ? '' : 'disabled'}>${o.error.code === 'name-taken' ? 'Replace the older copy' : 'Replace it'}</button><span class="muted">The one there now is kept in the document's history.</span></div>` : ''}</li>`).join('')}</ul>` : '')
              + (rep.size > 1 && outErr.length ? `<div class="replrow"><button class="btn press" data-act="replace-older" data-id="${job.ticket.jobId}" data-line="*" ${fs.can ? '' : 'disabled'}>Replace all ${rep.size}</button></div>` : ''); })()}
          ${fs.why ? `<p class="muted fwhy">${esc(fs.why)}</p>` : ''}
          <div class="fact">${quick || fs.key === 'filed' ? '' : `<button class="btn primary press" data-act="file" data-id="${job.ticket.jobId}" ${fs.can ? '' : 'disabled'}>${icon('folder', { size: 16 })}${esc(fs.label)}</button>`}
            ${app.hideButton(job)}<button class="btn press" data-act="open-folder" data-id="${job.ticket.jobId}">Open job folder</button></div></div></div>
      <details class="ticket"><summary>The job ticket</summary><pre>${esc(JSON.stringify(job.ticket, null, 2))}</pre></details>`;
  }

  /**
   * Send back for revision. Not filed: a new job from the same ticket, starting from these files and the
   * notes. Filed: the filed document is revised, as the Library's Revise does. Either way it goes in the
   * Queue, and this job is marked Needs revision with the new job's id. Nothing in this job's folder changes.
   */
  async function sendBack(jobId) {
    const job = state.ctl?.jobs.find((j) => j.ticket.jobId === jobId);
    if (!job) throw new Error('That job is no longer in the outbox.');
    const notes = String(state.reviewNote[jobId] ?? state.reviews[jobId]?.note ?? '').trim();
    if (!notes) { document.querySelector(`[data-review-note="${jobId}"]`)?.focus(); throw new Error('Write what to change in the notes box first, then send it back.'); }
    const sb = sendBackState(job, state.reviews);
    if (!sb.can) throw new Error(sb.why);
    let ok;
    if (sb.key === 'revise') {
      state.revise = { resourceId: sb.resourceId, objectives: [], notes, fromJob: jobId };
      try { ok = await app.generateRevision(); } catch (e) { app.show('library'); throw e; }
      // WorkWork changed under it: the Library shows the revision's preview, and Generate is there.
      if (!ok) { app.show('library'); return false; }
      state.revise = null;
    } else {
      const hadPictures = !!state.ctl.picturesOf?.(jobId);
      ok = await app.runGenerate(({ pulled, jobId: newId, createdAt }) => redoJob(state.sys, job, { notes, pack: state.pack, device: state.device, version: CF_VERSION, pulled, jobId: newId, createdAt, hadPictures }),
        () => rerenderReview(true), 'send-back');
      if (!ok) return false;
    }
    state.reviews = recordSentBack(state.reviews, jobId, ok, notes);
    await saveReviews(state.sys, state.reviews);
    renderReviewParts();
    app.refreshMap?.();
    return true;
  }

  Object.assign(app, { drawReview, pdfLib, pickReview, renderReviewParts, rerenderReview, sendBack, zoomAct });
}
