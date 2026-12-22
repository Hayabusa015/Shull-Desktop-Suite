/* The Curriculum tab: the drag-and-drop board and applying its changes (plan §11, playbook E1/E2).
 * Part of the page: main.mjs calls install(app). The logic is in src/curriculum/ (tested in Node); this
 * file draws it, handles dragging, and runs Claude Code in the WorkWork clone for each change step.
 *
 * Nothing in WorkWork changes until Matt approves a change record here, and then only through WorkWork's
 * own Secretary (governance/CHANGE_CONTROL.md §1a). Board edits are a draft kept on this computer. */
import { APP } from '../core/name.mjs';
import { copyText } from '../core/ui.mjs';
import { courseList, cloneState } from '../core/workwork.mjs';
import { pullWorkWork } from '../core/setup.mjs';
import { readRoadmap, startBoard, edit, replay, proposedText, readsBack, lineDiff } from '../curriculum/board.mjs';
import { knockOn } from '../curriculum/knockon.mjs';
import { changeRecord, createChange, listChanges, writeDecision, setAsideRecord, recordStatus, canRun, changesDir, CHANGE_FILES, STAGE_LABEL } from '../curriculum/apply.mjs';
import { claudeCommandLine, newSessionId, shellQuote } from '../run/runner.mjs';

const EDITS_KEY = 'cf.boardEdits';

export function install(app) {
  const { $, COURSE_ICON, XTERM, esc, icon, renderMain, state, toast, whyNoPack, readCourses } = app;
  const fail = (e) => app.fail(e);
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const B = state.board = {
    course: load('cf.boardCourse', 'physics'), edits: load(EDITS_KEY, {}), review: false, adding: null, renaming: null,
    changes: [], statuses: {}, words: {}, run: null, verify: {}, drag: null, dropped: 0, busy: false, localChanges: null,
  };
  const saveEdits = () => { try { localStorage.setItem(EDITS_KEY, JSON.stringify(B.edits)); } catch { /* fine */ } };

  /* ---------- the model: WorkWork's decisions text + this computer's draft edits ---------- */
  let memo = { key: null, value: null };
  function model() {
    const pack = state.pack, c = B.course;
    const text = pack?.decisions?.[c], cur = pack?.cur;
    if (!text || !cur) return { problem: "The course files haven't been read yet." };
    const key = `${pack.commit}|${c}|${text.length}|${JSON.stringify(B.edits[c] ?? [])}`;
    if (memo.key === key) return memo.value;
    const roadmap = readRoadmap(cur, c, text);
    if (roadmap.problem) return { problem: roadmap.problem };
    const r = replay(startBoard(roadmap), B.edits[c] ?? []);
    if (r.dropped) { B.dropped = r.dropped; B.edits = { ...B.edits, [c]: r.edits }; saveEdits(); }
    const proposal = proposedText(roadmap, r.board);
    const value = { roadmap, board: r.board, proposal, text, cur, problems: readsBack(cur, c, proposal.text, proposal.units), hunks: lineDiff(roadmap.lines, proposal.lines) };
    memo = { key: `${pack.commit}|${c}|${text.length}|${JSON.stringify(B.edits[c] ?? [])}`, value };
    return value;
  }
  const library = () => (state.library?.ok ? state.library.resources : []);
  const lessons = () => state.planner?.session?.state?.lessons ?? [];
  const knock = (m) => knockOn({ cur: m.cur, course: B.course, roadmap: m.roadmap, board: m.board, proposal: m.proposal, oldText: m.text, library: library(), lessons: lessons() });

  function doEdit(e) {
    const m = model();
    edit(m.board, e); // throws with the reason if it can't be done
    B.edits = { ...B.edits, [B.course]: [...(B.edits[B.course] ?? []), e] };
    saveEdits();
    renderMain();
  }
  const newKey = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  /* ---------- drawing ---------- */
  function boardView() {
    const title = '<h1 class="page-title">Curriculum</h1>';
    if (!state.pack) return `${title}<div class="notice">${icon('warn')}<span><strong>The course tree couldn't be read.</strong> ${esc(whyNoPack())}</span></div>`;
    const m = model();
    if (m.problem) return `${title}<div class="notice">${icon('warn')}<span>${esc(m.problem)}</span></div>`;
    const courses = courseList(state.pack);
    const n = (B.edits[B.course] ?? []).length;
    const chips = courses.map((c) => `<button type="button" class="uchip" data-bact="course" data-c="${c.slug}" aria-pressed="${c.slug === B.course}">${icon(COURSE_ICON[c.slug] ?? 'flask', { size: 16 })}<span>${esc(c.name)}</span></button>`).join('');
    const policy = `<div class="seg" role="group" aria-label="When a section leaves a unit">${[['retire', 'Retire its code'], ['close', 'Close the gap']].map(([v, l]) => `<button type="button" data-bact="policy" data-v="${v}" aria-pressed="${m.board.policy === v}">${l}</button>`).join('')}</div>`;
    return `<div class="bpage" data-course="${B.course}">
      <div class="gal-head">${title}<div class="uchips" role="group" aria-label="Course">${chips}</div></div>
      <p class="lede">Drag a section to another place or unit, or drag a unit by its heading to reorder. Codes follow position. Nothing changes in WorkWork until you apply it and then approve the change record.</p>
      ${B.dropped ? `<div class="notice">${icon('info')}<span>WorkWork changed since you last edited this board, so ${B.dropped} of your changes no longer fit and were dropped.</span></div>` : ''}
      <div class="btools"><span class="muted">When a section leaves a unit:</span>${policy}
        <span class="bspacer"></span>
        ${n ? `<span class="muted">${n} change${n === 1 ? '' : 's'} on the board</span><button type="button" class="btn press" data-bact="undo">Undo</button><button type="button" class="btn press" data-bact="reset">Start over</button>` : '<span class="muted">No changes yet</span>'}
        <button type="button" class="btn primary press" data-bact="review" ${m.hunks.length ? '' : 'disabled'}>Review the change</button></div>
      <div class="board" id="board">${columns(m)}</div>
      ${B.review && m.hunks.length ? reviewPanel(m) : ''}
      ${changesView()}
    </div>`;
  }

  function columns(m) {
    const was = new Map(m.roadmap.units.flatMap((u) => u.sections.map((s) => [s.code, s.title])));
    const cols = m.proposal.units.map((u) => {
      const locked = u.locked;
      const pieces = [
        ...u.sections.map((s) => ({ slot: Number(s.code.split('.')[1]), html: card(s, locked, was) })),
        ...u.retired.map((r) => ({ slot: r.slot, html: `<li class="bretired" title="${esc(r.tail)}"><b class="bcode">${u.number}.${r.slot}</b><span>Retired, never reused</span></li>` })),
      ].sort((a, b) => a.slot - b.slot).map((p) => p.html).join('');
      const renaming = B.renaming === u.key;
      const head = renaming
        ? `<form class="brename" data-bform="rename-unit" data-key="${u.key}"><input value="${esc(u.title)}" aria-label="Unit title" maxlength="80" required><button class="btn primary press" type="submit">Save</button><button class="btn press" type="button" data-bact="cancel">Cancel</button></form>`
        : `<span class="bnum">U${u.number}</span>${u.from != null && u.from !== u.number ? `<span class="bwas">was U${u.from}</span>` : ''}${u.from == null ? '<span class="bwas new">new</span>' : ''}
          <h3 title="${esc(u.title)}">${esc(u.title)}</h3><span class="bcount" title="sections">${u.sections.length}</span>
          ${locked ? `<span class="block" title="${esc(u.why)}">${icon('lock', { size: 15 })}</span>`
            : `<button type="button" class="bicon" data-bact="rename" data-key="${u.key}" title="Rename unit" aria-label="Rename U${u.number}">${icon('pencil', { size: 15 })}</button>${!u.sections.length && !u.retired.length ? `<button type="button" class="bicon" data-bact="remove-unit" data-key="${u.key}" title="Remove unit" aria-label="Remove U${u.number}">${icon('trash', { size: 15 })}</button>` : ''}`}`;
      const add = locked ? '' : B.adding === u.key
        ? `<form class="badd" data-bform="add-section" data-key="${u.key}"><input placeholder="New section title" aria-label="New section title" maxlength="80" required><button class="btn primary press" type="submit">Add</button><button class="btn press" type="button" data-bact="cancel">Cancel</button></form>`
        : `<button type="button" class="badd-btn" data-bact="add" data-key="${u.key}">${icon('plus', { size: 14 })}Add a section</button>`;
      return `<section class="bcol${locked ? ' locked' : ''}" data-unit="${u.key}" aria-label="U${u.number} ${esc(u.title)}">
        <header class="bhead" ${locked || renaming ? '' : `draggable="true" data-drag-unit="${u.key}"`}>${head}</header>
        ${locked ? `<p class="bwhy">${esc(u.why)}</p>` : ''}
        <ol class="bcards" data-drop="${u.key}">${pieces || '<li class="bempty">No sections</li>'}</ol>${add}</section>`;
    }).join('');
    const addUnit = B.adding === 'unit'
      ? `<section class="bcol bnew"><form class="badd" data-bform="add-unit"><input placeholder="New unit title" aria-label="New unit title" maxlength="80" required><button class="btn primary press" type="submit">Add</button><button class="btn press" type="button" data-bact="cancel">Cancel</button></form></section>`
      : `<section class="bcol bnew"><button type="button" class="badd-btn" data-bact="add" data-key="unit">${icon('plus', { size: 14 })}Add a unit</button></section>`;
    return cols + addUnit;
  }

  function card(s, locked, was) {
    const renaming = B.renaming === s.key;
    if (renaming) return `<li class="bcard editing"><form class="brename" data-bform="rename-section" data-key="${s.key}"><input value="${esc(s.title)}" aria-label="Section title" maxlength="100" required><button class="btn primary press" type="submit">Save</button><button class="btn press" type="button" data-bact="cancel">Cancel</button></form></li>`;
    const moved = s.from && s.from !== s.code, renamed = s.from && was.get(s.from) !== s.title;
    return `<li class="bcard${moved || !s.from || renamed ? ' changed' : ''}" ${locked ? '' : `draggable="true" tabindex="0" aria-roledescription="Draggable section. Alt and the arrow keys move it." data-card="${s.key}"`}>
      ${locked ? '' : `<span class="bgrip" aria-hidden="true">${icon('dots', { size: 14 })}</span>`}<b class="bcode">${esc(s.code)}</b>
      <span class="btitle">${esc(s.title)}${moved ? ` <span class="bwas">was ${esc(s.from)}</span>` : ''}${!s.from ? ' <span class="bwas new">new</span>' : ''}${renamed ? ' <span class="bwas">renamed</span>' : ''}</span>
      ${locked ? '' : `<span class="bacts"><button type="button" class="bicon" data-bact="rename" data-key="${s.key}" title="Rename" aria-label="Rename ${esc(s.code)}">${icon('pencil', { size: 14 })}</button><button type="button" class="bicon" data-bact="remove-section" data-key="${s.key}" title="Remove" aria-label="Remove ${esc(s.code)}">${icon('trash', { size: 14 })}</button></span>`}</li>`;
  }

  function diffHtml(hunks) {
    return hunks.map((h) => `<div class="bhunk"><div class="bhunk-at">Line ${h.at}</div>${h.lines.map((l) => `<div class="bl ${l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : 'ctx'}"><i>${l.kind === ' ' ? '' : l.kind}</i>${esc(l.text) || '&nbsp;'}</div>`).join('')}</div>`).join('');
  }
  const ul = (title, rows) => (rows.length ? `<h4>${esc(title)}</h4><ul>${rows.map((r) => `<li>${r}</li>`).join('')}</ul>` : '');

  function knockHtml(k) {
    return [
      ul('Section codes that change', k.codeChanges.map((c) => `<b>${esc(c.from)} → ${esc(c.to)}</b> ${esc(c.title)}`)),
      ul('Sections removed', k.removed.map((r) => `<b>${esc(r.code)}</b> ${esc(r.title)} <span class="muted">(${k.policy === 'retire' ? 'code retired, never reused' : 'gap closed'})</span>`)),
      ul('Sections added', k.added.map((a) => `<b>${esc(a.code)}</b> ${esc(a.title)}`)),
      ul('Sections renamed', k.renamed.map((r) => `<b>${esc(r.code)}</b> ${esc(r.was)} → ${esc(r.title)}`)),
      ul('Units that change number', k.unitChanges.map((u) => `<b>U${u.from} → U${u.to}</b> ${esc(u.title)}`)),
      ul('Units renamed', k.unitsRenamed.map((u) => `<b>U${u.number}</b> ${esc(u.was)} → ${esc(u.title)}`)),
      ul('Units added', k.unitsAdded.map((u) => `<b>U${u.number}</b> ${esc(u.title)}`)),
      state.library?.ok ? ul(`Documents already saved (${k.documents.length}). File Butler offers to rename these after the change is in WorkWork`, k.documents.map((d) => `${esc(d.title)} <span class="muted">${d.changes.map((c) => `${esc(c.from)} → ${esc(c.to ?? 'no new home')}`).join(', ')}</span>`))
        : `<h4>Documents already saved</h4><p class="muted">Not known: File Butler's library index isn't available on this computer.</p>`,
      state.planner?.session ? ul(`Lesson plans that point at a changed code (${k.plans.length})`, k.plans.map((p) => `${esc(p.date ?? 'Unscheduled')} <span class="muted">${esc(p.from)} → ${esc(p.to ?? 'no new home')}</span>`))
        : '<h4>Lesson plans</h4><p class="muted">Not checked: open the Planner once so its lessons are loaded.</p>',
      ul('Lines in DECISIONS.md this leaves as they are, which mention what changes', k.staleLines.map((s) => `<span class="muted">line ${s.line}</span> <code>${esc(s.text.trim())}</code>`)),
      ul('Check before applying', k.warnings.map(esc)),
    ].join('');
  }

  function reviewPanel(m) {
    const k = knock(m);
    const blocked = m.problems.length ? m.problems : null;
    const can = canRun({ jobRunning: !!state.ctl?.running, changeRunning: !!B.run, localChanges: B.localChanges });
    return `<section class="card breview" id="breview" aria-label="The change">
      <div class="breview-head"><h2>The change to <code>courses/${esc(B.course)}/DECISIONS.md</code></h2><button type="button" class="btn press" data-bact="close-review">Close</button></div>
      ${blocked ? `<div class="notice">${icon('warn')}<span><strong>WorkWork wouldn't read this back as the board shows it, so it can't be applied.</strong> ${blocked.map(esc).join(' ')}</span></div>` : ''}
      <div class="bcols2"><div><h3>Exact lines</h3><div class="bdiff">${diffHtml(m.hunks)}</div></div><div class="bknock"><h3>What else it reaches</h3>${knockHtml(k)}</div></div>
      <div class="bapply">
        ${state.desktop?.pty ? `<button type="button" class="btn primary press${B.busy ? ' busy' : ''}" data-bact="apply" ${blocked || !can.can || B.busy ? 'disabled' : ''}>Apply: write the change record</button>` : ''}
        <span class="muted">${!can.can ? esc(can.why) : state.desktop?.pty ? "Claude Code writes a PENDING change record in WorkWork with these exact lines. You approve it below before DECISIONS.md changes." : "This window can't open a terminal, so a change can't be applied here."}</span>
      </div></section>`;
  }

  function changesView() {
    const list = B.changes.filter((c) => c.change.course === B.course);
    const term = B.run ? `<div class="bterm"><div class="bterm-head"><span class="st run"><i></i>${B.run.step === 'record' ? 'Writing the change record' : 'Recording your decision'}</span><button type="button" class="btn press" data-bact="finish-run">Finished</button><button type="button" class="btn press" data-bact="cancel-run">Cancel</button></div><div id="bterm-slot" class="term-slot"></div></div>` : '';
    if (!list.length && !term) return '';
    return `<section class="bchanges"><h2>Changes for ${esc(courseList(state.pack).find((c) => c.slug === B.course)?.name ?? B.course)}</h2>${term}<ol>${list.map(changeItem).join('')}</ol></section>`;
  }

  function changeItem(c) {
    const id = c.change.id;
    const running = B.run?.id === id;
    const status = c.record?.ok ? B.statuses[c.record.path] : null;
    const tone = { implemented: 'ok', rejected: 'off', pending: 'wait', recording: 'run', 'record-failed': 'bad', 'decision-failed': 'bad' }[c.stage];
    const v = B.verify[id];
    const acts = [];
    if (!running && !B.run) {
      if (c.stage === 'pending' || c.stage === 'decision-failed') {
        acts.push(`<label class="bwords"><span>Your decision, in your own words (recorded verbatim)</span><textarea data-bwords="${id}" rows="2" placeholder="For example: Approve, move Friction into Unit 4.">${esc(B.words[id] ?? '')}</textarea></label>`);
        acts.push(`<button type="button" class="btn primary press" data-bact="decide" data-id="${id}" data-v="approve">Approve and apply</button><button type="button" class="btn press" data-bact="decide" data-id="${id}" data-v="reject">Reject</button>`);
      }
      if (c.stage === 'record-failed' || c.stage === 'recording') acts.push(`<button type="button" class="btn press" data-bact="retry-record" data-id="${id}">Write the record again</button>`);
      if (c.stage === 'implemented' && !v) acts.push(`<button type="button" class="btn press" data-bact="verify" data-id="${id}">Check WorkWork now</button>`);
    }
    acts.push(`<button type="button" class="btn press" data-bact="open-change" data-id="${id}">${icon('folder', { size: 16 })}Open folder</button>`);
    if (!state.desktop?.pty) acts.push(`<button type="button" class="btn press" data-bact="copy-change" data-id="${id}">${icon('terminal', { size: 16 })}Copy command</button>`);
    const problem = (c.stage === 'record-failed' && c.record?.problem) || (c.stage === 'decision-failed' && c.decision?.problem);
    return `<li class="bchange">
      <div class="bchange-head"><span class="st ${tone}"><i></i>${esc(running ? (B.run.step === 'record' ? 'Writing the change record' : 'Recording your decision') : STAGE_LABEL[c.stage])}</span>
        ${c.record?.ok ? `<b>${esc(c.record.changeId)}</b>${status ? ` <span class="muted">WorkWork says ${esc(status)}</span>` : ''}` : ''}
        <span class="muted">${esc(new Date(c.change.createdAt).toLocaleString())}</span></div>
      ${problem ? `<p class="bproblem">${esc(problem)}</p>` : ''}
      ${c.stage === 'implemented' ? `<p class="${v?.ok === false ? 'bproblem' : 'muted'}">${v ? esc(v.detail) : 'Applied by the Secretary.'} File Butler offers to rename the filed documents the next time it loads the rules, and nothing is renamed until you choose Rename there.</p>` : ''}
      <details><summary>What it changes</summary><div class="bdiff">${diffHtml(c.change.hunks.map((h) => ({ at: h.at, lines: [...h.current.filter((x) => !h.proposed.includes(x)).map((t) => ({ kind: '-', text: t })), ...h.proposed.filter((x) => !h.current.includes(x)).map((t) => ({ kind: '+', text: t }))] })))}</div><pre class="bknock-text">${esc(c.change.knockOnText)}</pre></details>
      <div class="bacts-row">${acts.join('')}</div></li>`;
  }

  /* ---------- the terminal for a change step ---------- */
  const term = (() => {
    let xt = null, fit = null, el = null, loading = null;
    const loadXterm = () => loading ??= (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import(XTERM.js), import(XTERM.fit)]);
      if (!document.querySelector('link[data-xterm]')) document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="vendor/xterm.css" data-xterm>');
      el = document.createElement('div'); el.className = 'term'; el.id = 'bterm';
      const cs = getComputedStyle(document.documentElement), v = (x) => cs.getPropertyValue(x).trim();
      xt = new Terminal({ fontFamily: "'Cascadia Mono', 'SF Mono', Consolas, 'DejaVu Sans Mono', monospace", fontSize: 13, lineHeight: 1.2, cursorBlink: true, scrollback: 5000, theme: { background: v('--bg'), foreground: v('--text'), cursor: v('--accent'), selectionBackground: v('--hover') } });
      fit = new FitAddon(); xt.loadAddon(fit); xt.open(el);
      xt.onData((d) => B.run?.proc.write(d));
      new ResizeObserver(() => { try { fit.fit(); B.run?.proc.resize(xt.cols, xt.rows); } catch { /* hidden */ } }).observe(el);
    })();
    return {
      async mount() {
        const slot = $('#bterm-slot');
        if (!slot) return;
        await loadXterm();
        if (el.parentNode !== slot) { slot.append(el); xt.reset(); xt.write(B.run?.out ?? ''); try { fit.fit(); } catch { /* fine */ } }
      },
      write: (d) => xt?.write(d),
      size: () => (xt ? { cols: Math.max(40, xt.cols), rows: Math.max(10, xt.rows) } : { cols: 120, rows: 30 }),
    };
  })();
  // A redraw replaces the page, so the board's sideways scroll and the page's scroll are put back.
  let scroll = null;
  function mountBoard() {
    if (scroll) { const b = $('#board'); if (b) b.scrollLeft = scroll.x; const m = $('#main'); if (m) m.scrollTop = scroll.y; }
    if (B.run) term.mount().catch(() => {});
  }

  async function startRun(c, step) {
    const sys = state.sys, ck = state.checks;
    const promptPath = sys.join(c.dir, step === 'record' ? CHANGE_FILES.prompt : CHANGE_FILES.decide);
    const result = sys.join(c.dir, step === 'record' ? CHANGE_FILES.record : CHANGE_FILES.decision);
    const line = claudeCommandLine({ platform: sys.platform, claude: ck.claude.path, jobDir: c.dir, promptPath, sessionId: newSessionId() });
    const { cols, rows } = term.size();
    const proc = state.desktop.pty.spawn(undefined, [], { cols, rows, cwd: ck.workwork.dir });
    const run = B.run = { id: c.change.id, course: c.change.course, step, proc, out: '', heard: Date.now(), closing: false };
    const hear = (d) => { if (B.run !== run) return; run.heard = Date.now(); run.out = (run.out + d).slice(-300000); term.write(d); };
    proc.onData(hear);
    proc.onError((e) => { hear(`\r\n${String(e?.message ?? e)}\r\n`); ended(run); });
    proc.onExit(() => ended(run));
    // The run's last step writes its result file; once it's there and the terminal is quiet, close Claude Code.
    run.watch = setInterval(async () => {
      if (B.run !== run || run.closing || Date.now() - run.heard < 8000) return;
      if (await sys.exists(result)) { run.closing = true; hear('\r\n\x1b[32mDone. Closing Claude Code.\x1b[0m\r\n'); await proc.write('/exit\r'); }
    }, 3000);
    renderMain();
    await proc.write(`${line}\r`);
  }

  async function ended(run) {
    if (run.ended) return;
    run.ended = true;
    clearInterval(run.watch);
    if (B.run === run) B.run = null;
    await refreshChanges();
    const c = B.changes.find((x) => x.change.id === run.id);
    if (c?.stage === 'implemented') await verifyChange(c).catch(fail);
    else if (c?.stage === 'pending') toast(`${c.record.changeId} is written and waiting for your decision.`, { tone: 'ok' });
    else if (c?.stage === 'rejected') toast(`${c.record.changeId} is rejected. Nothing in the curriculum changed.`);
    else if (c) toast(STAGE_LABEL[c.stage], { tone: 'bad' });
    renderMain();
  }

  async function refreshChanges() {
    if (!state.sys || !state.checks?.workwork?.dir) return;
    B.changes = await listChanges(state.sys, changesDir(state.sys));
    for (const c of B.changes) if (c.record?.ok) B.statuses[c.record.path] = await recordStatus(state.sys, state.checks.workwork.dir, c.record.path);
    for (const c of B.changes) if (!B.verify[c.change.id] && c.stage === 'implemented') {
      const v = await state.sys.readText(state.sys.join(c.dir, 'verified.json')).then(JSON.parse, () => null);
      if (v) B.verify[c.change.id] = v;
    }
  }

  /** Bring WorkWork up to date and read it again. Returns false when it couldn't be. */
  async function freshen() {
    const ck = state.checks;
    if (ck?.workwork?.canPull) {
      const r = await pullWorkWork(state.sys, ck.workwork.dir);
      if (!r.ok) toast(r.problem);
    }
    await readCourses();
    B.localChanges = (await cloneState(state.sys, ck.workwork.dir)).localChanges;
    memo = { key: null, value: null };
    return !!state.pack;
  }

  /** After the Secretary applied it: does WorkWork now read the course as the change proposed? */
  async function verifyChange(c) {
    await freshen();
    const sys = state.sys, cur = state.pack?.cur, course = c.change.course;
    const now = state.pack?.decisions?.[course];
    const proposed = await sys.readText(sys.join(c.dir, CHANGE_FILES.proposed)).catch(() => null);
    let v;
    if (!cur || now == null || proposed == null) v = { ok: false, detail: APP + " couldn't read WorkWork to check the change." };
    else {
      const sig = (t) => JSON.stringify(cur.curriculum(t, course).units.map((u) => [u.unit, u.title, u.sections.map((s) => [s.code, s.title])]));
      v = sig(now) === sig(proposed)
        ? { ok: true, detail: `Checked in ${APP}: WorkWork (${state.pack.commit.slice(0, 7)}) now reads the ${course} units and sections exactly as the board showed.` }
        : { ok: false, detail: `WorkWork (${state.pack.commit.slice(0, 7)}) doesn't read the ${course} units and sections as the board showed. Open the record and DECISIONS.md to see what differs.` };
    }
    B.verify[c.change.id] = { ...v, at: new Date().toISOString() };
    await sys.writeText(sys.join(c.dir, 'verified.json'), JSON.stringify(B.verify[c.change.id], null, 2)).catch(() => {});
    toast(v.detail, { tone: v.ok ? 'ok' : 'bad' });
  }

  async function apply() {
    const sys = state.sys;
    const before = model();
    if (before.problems.length) throw new Error(before.problems.join(' '));
    B.busy = true; renderMain();
    try {
      if (!(await freshen())) throw new Error(state.packError ?? "WorkWork couldn't be read.");
      const can = canRun({ jobRunning: !!state.ctl?.running, changeRunning: !!B.run, localChanges: B.localChanges });
      if (!can.can) throw new Error(can.why);
      const m = model();
      if (m.text !== before.text) {
        const same = JSON.stringify(m.hunks) === JSON.stringify(before.hunks);
        if (!same) { toast('WorkWork changed since you made these changes. Check the change again, then press Apply.'); return; }
      }
      if (m.problems.length) throw new Error(m.problems.join(' '));
      const k = knock(m);
      const change = await changeRecord({ course: B.course, commit: state.pack.commit, oldText: m.text, proposal: m.proposal, hunks: m.hunks, knock: k, edits: B.edits[B.course] ?? [], policy: m.board.policy, libraryKnown: !!state.library?.ok, plannerKnown: !!state.planner?.session });
      const dir = await createChange(sys, changesDir(sys), change, m.proposal.text);
      // The draft now lives in the change folder; the board goes back to what WorkWork says.
      B.edits = { ...B.edits, [B.course]: [] }; saveEdits(); B.review = false;
      await refreshChanges();
      const c = B.changes.find((x) => x.dir === dir);
      await startRun(c, 'record');
      toast('Claude Code is writing the change record in WorkWork.', { tone: 'ok' });
    } finally { B.busy = false; renderMain(); }
  }

  async function decide(id, approve) {
    const c = B.changes.find((x) => x.change.id === id);
    if (!c?.record?.ok) throw new Error('That change has no record yet.');
    if (!(await freshen())) throw new Error(state.packError ?? "WorkWork couldn't be read.");
    const can = canRun({ jobRunning: !!state.ctl?.running, changeRunning: !!B.run, localChanges: B.localChanges });
    if (!can.can) throw new Error(can.why);
    const status = await recordStatus(state.sys, state.checks.workwork.dir, c.record.path);
    if (status !== 'PENDING') throw new Error(`WorkWork says ${c.record.changeId} is ${status ?? 'missing'}, not PENDING, so it can't be decided here.`);
    const words = (B.words[id] ?? '').trim();
    await writeDecision(state.sys, c.dir, c.change, { changeId: c.record.changeId, path: c.record.path, approve, words, at: new Date().toISOString().slice(0, 10) });
    await refreshChanges();
    await startRun(B.changes.find((x) => x.change.id === id), 'decision');
  }

  /* ---------- clicks, forms and typing ---------- */
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-bact]');
    if (!b || state.tab !== 'curriculum') return;
    const act = b.dataset.bact, key = b.dataset.key;
    try {
      if (act === 'course') { B.course = b.dataset.c; localStorage.setItem('cf.boardCourse', JSON.stringify(B.course)); B.review = false; B.adding = B.renaming = null; B.dropped = 0; renderMain(); }
      else if (act === 'policy') doEdit({ op: 'policy', value: b.dataset.v });
      else if (act === 'rename') { B.renaming = key; B.adding = null; renderMain(); $('.brename input')?.select(); }
      else if (act === 'add') { B.adding = key; B.renaming = null; renderMain(); $('.badd input')?.focus(); }
      else if (act === 'cancel') { B.adding = B.renaming = null; renderMain(); }
      else if (act === 'remove-section') doEdit({ op: 'remove-section', key });
      else if (act === 'remove-unit') doEdit({ op: 'remove-unit', key });
      else if (act === 'undo') { B.edits = { ...B.edits, [B.course]: (B.edits[B.course] ?? []).slice(0, -1) }; saveEdits(); renderMain(); }
      else if (act === 'reset') { B.edits = { ...B.edits, [B.course]: [] }; saveEdits(); B.review = false; renderMain(); toast('The board is back to what WorkWork says.'); }
      else if (act === 'review') { B.review = true; renderMain(); $('#breview')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); B.localChanges = (await cloneState(state.sys, state.checks.workwork.dir)).localChanges; renderMain(); }
      else if (act === 'close-review') { B.review = false; renderMain(); }
      else if (act === 'apply') await apply();
      else if (act === 'decide') await decide(b.dataset.id, b.dataset.v === 'approve');
      else if (act === 'retry-record') {
        const c = B.changes.find((x) => x.change.id === b.dataset.id);
        const can = canRun({ jobRunning: !!state.ctl?.running, changeRunning: !!B.run, localChanges: B.localChanges });
        if (!can.can) throw new Error(can.why);
        await setAsideRecord(state.sys, c.dir); await refreshChanges();
        await startRun(B.changes.find((x) => x.change.id === b.dataset.id), 'record');
      }
      else if (act === 'verify') await verifyChange(B.changes.find((x) => x.change.id === b.dataset.id));
      else if (act === 'finish-run') await B.run?.proc.write('/exit\r');
      else if (act === 'cancel-run') await B.run?.proc.kill();
      else if (act === 'open-change') await state.sys.open(B.changes.find((x) => x.change.id === b.dataset.id).dir);
      else if (act === 'copy-change') {
        const c = B.changes.find((x) => x.change.id === b.dataset.id);
        const step = c.stage === 'pending' || c.stage === 'decision-failed' ? null : 'record';
        if (!step) throw new Error('Type your decision and press Approve or Reject in the app that can open a terminal.');
        const text = `cd ${shellQuote(state.sys.platform, state.checks.workwork.dir)}\n${claudeCommandLine({ platform: state.sys.platform, claude: state.checks.claude.path, jobDir: c.dir, promptPath: state.sys.join(c.dir, CHANGE_FILES.prompt), sessionId: newSessionId() }).replace(/; exit \$\S+$/, '')}`;
        await copyText(text).then(() => toast('Command copied. Run it in a terminal.'), () => toast("Couldn't copy."));
      }
      renderMain();
    } catch (x) { fail(x); renderMain(); }
  });

  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-bform]');
    if (!f) return;
    e.preventDefault();
    const v = f.querySelector('input').value, key = f.dataset.key;
    try {
      const k = f.dataset.bform;
      if (k === 'rename-unit') doEdit({ op: 'rename-unit', key, title: v });
      else if (k === 'rename-section') doEdit({ op: 'rename-section', key, title: v });
      else if (k === 'add-section') doEdit({ op: 'add-section', to: key, title: v, key: newKey('n') });
      else if (k === 'add-unit') doEdit({ op: 'add-unit', title: v, key: newKey('nu') });
      B.adding = B.renaming = null;
      renderMain();
    } catch (x) { fail(x); }
  }, true);

  document.addEventListener('input', (e) => { const id = e.target.dataset?.bwords; if (id) B.words[id] = e.target.value; });

  // Alt + arrows move the focused section: up and down within its unit, left and right to the next unit.
  document.addEventListener('keydown', (e) => {
    const c = e.target.closest?.('[data-card]');
    if (!c || !e.altKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) || state.tab !== 'curriculum') return;
    e.preventDefault();
    const m = model(), key = c.dataset.card;
    const ui = m.board.units.findIndex((u) => u.sections.some((s) => s.key === key));
    const u = m.board.units[ui], si = u.sections.findIndex((s) => s.key === key);
    let to = u.key, index = si;
    if (e.key === 'ArrowUp') index = si - 1;
    else if (e.key === 'ArrowDown') index = si + 1;
    else {
      const step = e.key === 'ArrowLeft' ? -1 : 1;
      let j = ui + step;
      while (m.board.units[j]?.locked) j += step;
      if (!m.board.units[j]) return;
      to = m.board.units[j].key; index = m.board.units[j].sections.length;
    }
    if (to === u.key && (index < 0 || index >= u.sections.length)) return;
    try { doEdit({ op: 'move-section', key, to, index }); } catch (x) { fail(x); return; }
    requestAnimationFrame(() => document.querySelector(`[data-card="${key}"]`)?.focus());
  });

  /* ---------- dragging ---------- */
  const clearMarks = () => document.querySelectorAll('.drop-before,.drop-end,.drop-col,.dragging').forEach((x) => x.classList.remove('drop-before', 'drop-end', 'drop-col', 'dragging'));
  /** Where in a unit's list the pointer is: the section index the dragged card would take. */
  function sectionIndex(list, y) {
    const cards = [...list.querySelectorAll('[data-card]')].filter((x) => x.dataset.card !== B.drag?.key);
    const i = cards.findIndex((x) => { const r = x.getBoundingClientRect(); return y < r.top + r.height / 2; });
    return { index: i < 0 ? cards.length : i, before: i < 0 ? null : cards[i] };
  }
  function unitIndex(x) {
    const cols = [...document.querySelectorAll('.bcol[data-unit]')].filter((c) => c.dataset.unit !== B.drag?.key);
    const i = cols.findIndex((c) => { const r = c.getBoundingClientRect(); return x < r.left + r.width / 2; });
    return { index: i < 0 ? cols.length : i, before: i < 0 ? null : cols[i] };
  }
  document.addEventListener('dragstart', (e) => {
    if (state.tab !== 'curriculum') return;
    const c = e.target.closest?.('[data-card]'), u = e.target.closest?.('[data-drag-unit]');
    if (c) { B.drag = { kind: 'section', key: c.dataset.card }; e.dataTransfer.setData('text/x-shull-section', c.dataset.card); requestAnimationFrame(() => c.classList.add('dragging')); }
    else if (u) { B.drag = { kind: 'unit', key: u.dataset.dragUnit }; e.dataTransfer.setData('text/x-shull-unit', u.dataset.dragUnit); requestAnimationFrame(() => u.closest('.bcol').classList.add('dragging')); }
    else return;
    e.dataTransfer.effectAllowed = 'move';
  });
  document.addEventListener('dragover', (e) => {
    if (!B.drag || state.tab !== 'curriculum') return;
    if (B.drag.kind === 'section') {
      const col = e.target.closest?.('.bcol[data-unit]');
      if (!col || col.classList.contains('locked')) return;
      e.preventDefault();
      const list = col.querySelector('.bcards');
      const { before } = sectionIndex(list, e.clientY);
      document.querySelectorAll('.drop-before,.drop-end').forEach((x) => x.classList.remove('drop-before', 'drop-end'));
      (before ?? list).classList.add(before ? 'drop-before' : 'drop-end');
    } else {
      if (!e.target.closest?.('#board')) return;
      e.preventDefault();
      const { before } = unitIndex(e.clientX);
      document.querySelectorAll('.drop-col').forEach((x) => x.classList.remove('drop-col'));
      (before ?? document.querySelector('.bcol.bnew'))?.classList.add('drop-col');
    }
    e.dataTransfer.dropEffect = 'move';
  });
  document.addEventListener('drop', (e) => {
    if (!B.drag || state.tab !== 'curriculum') return;
    const drag = B.drag;
    e.preventDefault();
    try {
      if (drag.kind === 'section') {
        const col = e.target.closest?.('.bcol[data-unit]');
        if (col && !col.classList.contains('locked')) doEdit({ op: 'move-section', key: drag.key, to: col.dataset.unit, index: sectionIndex(col.querySelector('.bcards'), e.clientY).index });
      } else if (e.target.closest?.('#board')) {
        const m = model();
        const { index } = unitIndex(e.clientX);
        if (m.board.units.findIndex((u) => u.key === drag.key) !== index) doEdit({ op: 'move-unit', key: drag.key, index });
      }
    } catch (x) { fail(x); }
    B.drag = null; clearMarks();
  });
  document.addEventListener('dragend', () => { B.drag = null; clearMarks(); });

  // Pick up change folders (and runs that finished while the window was closed) when the tab opens.
  let looked = false;
  async function onShow() {
    if (looked || !state.sys) return;
    looked = true;
    await refreshChanges().catch(() => {});
    if (state.tab === 'curriculum') renderMain();
  }

  Object.assign(app, {
    boardView: () => { onShow(); const b = $('#board'); scroll = b ? { x: b.scrollLeft, y: $('#main')?.scrollTop ?? 0 } : null; return boardView(); },
    mountBoard,
  });
}
