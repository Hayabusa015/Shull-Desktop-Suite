/* Planner tab (playbook D2, plan §10; data model ADR-0024).
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { courseList } from '../core/workwork.mjs';
import { renderPdf } from '../review/pdfview.mjs';
import { plannerStore } from '../planner/plannerstore.mjs';
import { plannerSession } from '../planner/plannersession.mjs';
import { plannerHtml, todayHtml, readEditor, readScanForm, DENSITIES, VIEWS as PLANNER_VIEWS } from '../planner/plannerview.mjs';
import { scanInstructions, guessClass, readScan, moveProposal, proposalLessons, icanRequest, cleanIcan } from '../planner/planscan.mjs';
import { talkInstructions, readTalk, readTalkForm, talkLessons } from '../planner/plantalk.mjs';
import { printModel, pdfBytes, scopeRange } from '../planner/planpdf.mjs';
import { icsFile, readIcsDaysOff, googlePlan, sendToGoogle, googleProblem, calendarsOf, GOOGLE } from '../planner/plancal.mjs';
import { talkHtml, outHtml, icsDaysHtml, templateHtml } from '../planner/plannerextras.mjs';
import { mondayOf, lessonNote } from '../planner/planner.mjs';

export function install(app) {
  const { $, PDFJS, esc, icon, keep, renderMain, renderTree, state, toast } = app;
  // From other parts of the page, looked up when called.
  const fail = (...a) => app.fail(...a);
  const pdfLib = (...a) => app.pdfLib(...a);

  /* ---------- the Planner (playbook D2, plan §10; data model ADR-0024) ---------- */
  const PL_COURSES = [{ slug: 'chemistry', name: 'Chemistry', units: [] }, { slug: 'physics', name: 'Physics', units: [] }, { slug: 'geology', name: 'Geology', units: [] }];
  const plCourses = () => (state.pack ? courseList(state.pack) : PL_COURSES);
  const plResources = () => (state.library?.ok ? state.library.resources : []);
  const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const H = { esc, icon };
  let plOpening = null;
  /** Open the planner's private storage: the artifact database, in the signed-in person's own space. */
  function openPlanner() {
    if (plOpening) return plOpening;
    plOpening = (async () => {
      const P = state.planner;
      const [db, user] = await Promise.all([
        Promise.resolve(window.claude?.use?.('db')).catch(() => null),
        Promise.resolve(window.claude?.use?.('user')).catch(() => null),
      ]);
      const uid = await Promise.resolve(user?.id?.()).catch(() => null);
      if (!db) { P.unavailable = "The planner keeps your plans in your private Claude storage, and that isn't switched on in this copy of Content Factory yet."; P.ready = true; return; }
      if (!uid) { P.unavailable = 'Sign in to Claude to open your plans. They are kept in your own private space, so the planner needs to know it is you.'; P.ready = true; return; }
      P.session = plannerSession(plannerStore(db, uid));
      const r = await P.session.load();
      if (!r.ok) P.unavailable = r.message;
      P.ready = true;
    })();
    plOpening.then(() => { keep('hasPlan', !!state.planner.session?.state.year?.classes.length); if (['planner', 'map', 'today'].includes(state.tab)) renderMain(); });
    return plOpening;
  }
  function plannerView() {
    const P = state.planner;
    if (!P.ready) { openPlanner(); return '<h1 class="page-title">Planner</h1><p class="loading">Opening your plans…</p>'; }
    const st = P.session?.state;
    // WorkWork's units, live: check once per WorkWork commit whether any moved number (SHULL-CHG-0172).
    if (P.session && st?.year && state.pack && P.curriculumChecked !== `${st.year.id}@${state.pack.commit}`) {
      P.curriculumChecked = `${st.year.id}@${state.pack.commit}`;
      P.session.checkCurriculum(courseList(state.pack)).then((r) => { if (st.renumber) plRedraw(); else if (!r.ok) toast(r.message); });
    }
    return plannerHtml(H, {
      unavailable: P.unavailable, year: st?.year ?? null, lessons: st?.lessons ?? [], courses: plCourses(), resources: plResources(),
      clipboard: P.clipboard, view: P.view, date: P.date ?? todayIso(), editing: P.editing, conflict: P.conflict, editError: P.editError,
      imp: P.imp, stab: P.stab, settingsOpen: P.settingsOpen, pop: P.pop, drop: P.drop, density: P.density, undo: P.undo, removed: st?.removed ?? [], duplicates: P.session ? P.session.duplicates().length : 0,
      notice: P.notice, yearError: P.yearError, draft: P.draft, scan: P.scan, years: st?.years ?? [], renumber: st?.renumber ?? null,
      panels: st?.year ? plPanels(st) : '', extraTabs: st?.year ? plTabs(st) : [],
    });
  }
  /* ---------- D3 and D4: talk to plan, print or send, calendar files, the template ---------- */
  /** Talk to plan and Print or send, above the grid while open. */
  function plPanels(st) {
    const P = state.planner;
    return talkHtml(H, { talk: P.talk, year: st.year, courses: plCourses(), dictation: !!P.dictation, listening: !!P.listening })
      + outHtml(H, { out: P.out, year: st.year, lessons: st.lessons, courses: plCourses(), date: P.date ?? todayIso(), can: P.can ?? {} });
  }
  function plTabs(st) {
    const P = state.planner;
    return [
      { key: 'template', label: 'Lesson template', html: templateHtml(H, { year: st.year, tplId: P.tplId }) },
      { key: 'ics', label: 'Days off from a file', html: icsDaysHtml(H, { year: st.year, icsDays: P.icsDays }) },
    ];
  }
  const plUse = (name) => Promise.resolve(window.claude?.use?.(name)).catch(() => null);
  /** The microphone (the artifact's `dictation`), wired once: partial words show live, final ones join the box. */
  async function plDictation() {
    const P = state.planner;
    if (P.dictation !== undefined) return P.dictation;
    const d = await plUse('dictation');
    P.dictation = d ?? null;
    if (d) {
      d.onPartial?.(({ text }) => { const live = document.querySelector('.ptalk-live'); if (live) live.textContent = text; });
      d.onFinal?.(({ text }) => {
        const box = document.querySelector('#pl-talk-text');
        const live = document.querySelector('.ptalk-live'); if (live) live.textContent = '';
        if (!box || !text) return;
        box.value = `${box.value}${box.value && !/\s$/.test(box.value) ? ' ' : ''}${text}`;
        if (P.talk) P.talk.transcript = box.value;
      });
      d.onState?.(({ state: s1, reason }) => {
        P.listening = s1 === 'listening';
        const b = document.querySelector('[data-act="pl-talk-mic"]');
        if (b) { b.classList.toggle('on', P.listening); b.setAttribute('aria-pressed', String(P.listening)); b.lastChild.textContent = P.listening ? 'Stop' : 'Start talking'; }
        if (s1 === 'idle' && reason === 'hidden') toast('Listening stopped because the window was hidden.');
      });
    }
    return P.dictation;
  }
  /** What this window can do for Print or send: save files, reach connectors, write to the PC. */
  async function plCan() {
    const [downloads, mcp] = await Promise.all([plUse('downloads'), plUse('mcp')]);
    return { downloads, mcp, desktop: !!state.sys };
  }
  /** Save a file the Planner made: the viewer's Downloads through the `downloads` capability, else this PC's Downloads folder. */
  async function plSave(filename, data, text = null) {
    const can = state.planner.can ?? await plCan();
    if (can.downloads) {
      try { await can.downloads.save({ filename, data }); toast(`Saved ${filename}.`); return true; }
      catch (e) {
        if (e?.code === 'declined') return false;
        if (e?.code === 'rate_limited') { toast('A save is already waiting for your answer.'); return false; }
        if (!state.sys) { toast(`Couldn't save ${filename}: ${e?.message ?? e?.code ?? e}`); return false; }
      }
    }
    if (state.sys) {
      const dir = state.sys.join(state.sys.home, 'Downloads');
      const path = state.sys.join(dir, filename);
      await state.sys.mkdir(dir);
      await state.sys.writeText(path, text ?? new TextDecoder('latin1').decode(data));
      toast(`Saved ${filename} in Downloads.`);
      state.sys.reveal(path)?.catch?.(() => {});
      return true;
    }
    toast("This window can't save files. Open Content Factory in the Claude app to save it.");
    return false;
  }
  /** Ask Claude to write up what was said, and show the cards for review. Nothing is saved here. */
  async function plTalk(transcript) {
    const P = state.planner, S = P.session;
    const said = String(transcript ?? '').trim();
    if (!said) { P.talk = { ...(P.talk ?? {}), stage: 'error', transcript: said, error: 'Say or type what you plan to teach first.' }; plRedraw(); return; }
    if (P.listening) await P.dictation?.stop?.().catch(() => {});
    P.talk = { stage: 'writing', transcript: said };
    plRedraw();
    try {
      const sample = await plSample();
      if (!sample) throw new Error("Writing it up needs Claude, and that isn't switched on in this copy of Content Factory yet.");
      const r = await sample(talkInstructions({ transcript: said, year: S.state.year, courses: plCourses(), weekOf: P.date ?? todayIso(), today: todayIso() }), { modelTier: 'complex', cache: false });
      const { cells, notes } = readTalk(r.text, { year: S.state.year, courses: plCourses() });
      P.talk = cells.length ? { stage: 'review', transcript: said, cells, notes, keep: cells.map((c) => c.key) } : { stage: 'error', transcript: said, error: notes.join(' ') || 'No lesson was found in what was said.' };
    } catch (e) {
      P.talk = { stage: 'error', transcript: said, error: e?.code === 'rate_limited' ? 'Claude is busy right now. Try again in a minute.' : e?.code === 'not_granted' ? 'Content Factory needs your OK to ask Claude. Try again and allow it.' : String(e?.message ?? e) };
    }
    plRedraw();
  }
  const plFormClasses = (fd, name = 'classes') => fd.getAll(name).map(String);
  // A class's template, picked in the Lesson template tab.
  document.addEventListener('change', (e) => {
    const sel = e.target.closest?.('select[data-act-change="pl-tpl-class"]');
    const S = state.planner.session;
    if (!sel || !S) return;
    S.setClassTemplate(sel.dataset.class, sel.value).then((r) => { state.planner.notice = r.message ?? null; plRedraw(); }).catch(fail);
  });
  // The district's calendar file, read for days off to tick.
  document.addEventListener('change', (e) => {
    if (!e.target.classList?.contains('pl-icsfile')) return;
    const f = e.target.files?.[0]; e.target.value = '';
    const P = state.planner, S = P.session;
    if (!f || !S?.state.year) return;
    f.text().then((t) => {
      P.icsDays = /BEGIN:VCALENDAR/i.test(t) ? { name: f.name, list: readIcsDaysOff(t, S.state.year) } : { name: f.name, error: `${f.name} isn't a calendar file (.ics).` };
      P.stab = 'ics'; P.settingsOpen = true; plRedraw();
    }).catch(fail);
  });

  /**
   * Open Create on a lesson's section, with its template when one is given. The lesson's topic and checked I can
   * statement go along as that section's note; a note already typed there stays.
   */
  function createFor({ course, unit, code, family = null }, lesson) {
    const nk = `${course}:${unit}`, cur = state.notes[nk] ?? { overall: '', sections: {} }, said = lessonNote(lesson);
    state.sel = { course, unit }; keep('sel', state.sel);
    state.codes = { ...state.codes, [nk]: [code] }; keep('codes', state.codes);
    if (family) { state.template = family; keep('template', family); state.exam = 'unit'; keep('exam', 'unit'); }
    if (said && !cur.sections?.[code]?.trim()) { state.notes = { ...state.notes, [nk]: { ...cur, sections: { ...cur.sections, [code]: said } } }; keep('notes', state.notes); }
    renderTree(); $('.tab[data-tab="create"]').click();
  }

  function plannerToday() {
    const P = state.planner;
    if (!P.ready) { openPlanner(); return ''; }
    if (P.unavailable) return '';
    const st = P.session.state;
    return todayHtml(H, { year: st.year, lessons: st.lessons, today: todayIso(), courses: plCourses() });
  }
  /** Put the lesson window beside the card it belongs to: to its right, or its left when there's no room. */
  function placePop() {
    const pop = document.querySelector('.plpop'); if (!pop) return;
    const card = [...document.querySelectorAll('.lcard')].find((c) => c.dataset.id === pop.dataset.id);
    if (!card) { state.planner.pop = null; pop.remove(); return; }
    const r = card.getBoundingClientRect(), w = pop.offsetWidth, ht = pop.offsetHeight, gap = 10;
    const left = r.right + gap + w <= innerWidth - 8 ? r.right + gap : Math.max(8, r.left - gap - w);
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.min(Math.max(8, r.top), Math.max(8, innerHeight - ht - 8))}px`;
  }
  const plRedraw = () => { if (state.tab === 'planner') { const y = $('#main').scrollTop; renderMain(); $('#main').scrollTop = y; placePop(); } };
  $('#main').addEventListener('scroll', () => { if (state.planner.pop) placePop(); }, { passive: true });
  addEventListener('resize', () => { if (state.planner.pop) placePop(); });
  let previewAnchor = null;
  let closeTimer;
  function hidePreview() {
    clearTimeout(closeTimer);
    document.querySelector('.dynamic-preview:popover-open')?.hidePopover();
    previewAnchor?.removeAttribute('aria-describedby');
    previewAnchor = null;
  }
  function showPreview(target) {
    const anchor = target.closest?.('[data-preview-day]');
    if (!anchor || state.planner.pop || state.planner.dragId) return;
    const panel = document.getElementById(`day-preview-${anchor.dataset.previewDay}`);
    if (!panel) return;
    clearTimeout(closeTimer);
    if (previewAnchor === anchor && panel.matches(':popover-open')) return;
    hidePreview();
    previewAnchor = anchor;
    anchor.setAttribute('aria-describedby', panel.id);
    panel.showPopover();
    const box = anchor.getBoundingClientRect();
    const gap = 6;
    const beside = box.right + gap + panel.offsetWidth <= innerWidth - gap;
    const left = beside ? box.right + gap : Math.max(gap, box.left - gap - panel.offsetWidth);
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.max(gap, Math.min(box.top, innerHeight - panel.offsetHeight - gap))}px`;
  }
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    if (e.target.closest?.('.dynamic-preview')) clearTimeout(closeTimer);
    else showPreview(e.target);
  });
  document.addEventListener('pointerout', (e) => {
    if (e.target.closest?.('[data-preview-day], .dynamic-preview') && !e.relatedTarget?.closest?.('[data-preview-day], .dynamic-preview')) {
      closeTimer = setTimeout(hidePreview, 220);
    }
  });
  document.addEventListener('focusin', (e) => {
    if (e.target.matches?.(':focus-visible')) showPreview(e.target);
  });
  document.addEventListener('focusout', (e) => { if (e.target === previewAnchor) hidePreview(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hidePreview(); });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest?.('.dynamic-preview')) hidePreview(); });
  document.addEventListener('scroll', (e) => {
    if (previewAnchor && !e.target.closest?.('.dynamic-preview')) hidePreview();
  }, true);
  addEventListener('resize', hidePreview);
  // The import button counts the lessons ticked as they are ticked.
  document.addEventListener('change', (e) => {
    const f = e.target.closest?.('form[data-form="pl-imp-go"]'); if (!f || e.target.name !== 'ids') return;
    const n = f.querySelectorAll('input[name="ids"]:checked').length;
    f.querySelector('[data-imp-count]').textContent = `Import ${n} lesson${n === 1 ? '' : 's'}`;
  });
  // Remember whether the calendar settings are open, so a save doesn't fold them away.
  document.addEventListener('toggle', (e) => { if (e.target.classList?.contains('plsettings')) state.planner.settingsOpen = e.target.open; }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (state.planner.pop || state.planner.drop)) { state.planner.pop = null; state.planner.drop = null; plRedraw(); } });
  document.addEventListener('click', (e) => { // a click anywhere else closes the lesson window and the drop question
    const P = state.planner;
    if (P.drop && !e.target.closest('.pldrop')) { P.drop = null; plRedraw(); return; }
    if (!P.pop || e.target.closest('.plpop, .lcard')) return;
    P.pop = null; plRedraw();
  });
  // Dragging a lesson to another day of its own class: the day under the mouse glows.
  const dropCell = (e) => {
    const P = state.planner, td = e.target.closest?.('td.drop');
    const l = P.dragId && P.session?.state.lessons.find((x) => x.id === P.dragId);
    return td && l && td.dataset.class === l.classId ? td : null;
  };
  const unglow = () => document.querySelectorAll('td.drop.dropping').forEach((t) => t.classList.remove('dropping'));
  document.addEventListener('dragstart', (e) => {
    const c = e.target.closest?.('.lcard[data-id]'); if (!c || state.tab !== 'planner') return;
    state.planner.dragId = c.dataset.id; state.planner.pop = null;
    e.dataTransfer.setData('text/x-shull-lesson', c.dataset.id); e.dataTransfer.effectAllowed = 'move';
    requestAnimationFrame(() => c.classList.add('dragging'));
  });
  document.addEventListener('dragover', (e) => {
    const td = dropCell(e); if (!td) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    if (!td.classList.contains('dropping')) { unglow(); td.classList.add('dropping'); }
  });
  document.addEventListener('dragleave', (e) => { const td = e.target.closest?.('td.drop'); if (td && !td.contains(e.relatedTarget)) td.classList.remove('dropping'); });
  document.addEventListener('drop', (e) => {
    const td = dropCell(e); if (!td) return;
    e.preventDefault(); unglow();
    const id = state.planner.dragId; state.planner.dragId = null;
    plannerAct('pl-move', { dataset: { id, date: td.dataset.date, x: e.clientX, y: e.clientY } }).catch(fail);
  });
  document.addEventListener('dragend', () => { state.planner.dragId = null; unglow(); document.querySelectorAll('.lcard.dragging').forEach((c) => c.classList.remove('dragging')); });
  const plLesson = (id) => state.planner.session.state.lessons.find((l) => l.id === id);
  /** Click actions inside the Planner. Returns true when it handled the click. */
  async function plannerAct(act, b) {
    // One click at a time: a second click while the first is still saving is ignored (a double click on
    // "Add these lessons" once saved every lesson twice).
    const P = state.planner;
    if (!act.startsWith('pl-')) return plannerActNow(act, b);
    if (P.busy) return true;
    P.busy = true;
    try { return await plannerActNow(act, b); } finally { P.busy = false; }
  }
  async function plannerActNow(act, b) {
    const P = state.planner, S = P.session;
    // The microphone has to start straight from the click, before anything is awaited.
    if (act === 'pl-talk-mic') {
      const d = P.dictation;
      if (!d) return true;
      if (P.listening) { await d.stop().catch(() => {}); return true; }
      const box = document.querySelector('#pl-talk-text'); if (box && P.talk) P.talk.transcript = box.value;
      d.start().catch((e) => {
        if (e?.code === 'not_granted') { P.dictation = null; toast('The microphone wasn\'t allowed, so type instead, or use Windows voice typing (Windows key + H).'); plRedraw(); }
        else if (e?.code !== 'dismissed') toast(`The microphone didn't start: ${e?.message ?? e?.code ?? e}`);
      });
      return true;
    }
    if (act === 'pl-open-tab') { $('.tab[data-tab="planner"]').click(); return true; }
    if (!act.startsWith('pl-')) return false;
    if (act === 'pl-day') { P.view = 'day'; keep('plView', 'day'); P.date = b.dataset.date || null; if (state.tab !== 'planner') $('.tab[data-tab="planner"]').click(); else plRedraw(); return true; }
    if (!S) return true;
    const report = (r) => { P.notice = r.message ?? null; if (r.conflicts?.length) toast(r.message, { tone: 'bad' }); };
    if (!['pl-remove', 'pl-dedupe', 'pl-undo'].includes(act)) P.undo = null;
    if (act === 'pl-view') { P.view = PLANNER_VIEWS.includes(b.dataset.view) ? b.dataset.view : 'week'; keep('plView', P.view); }
    else if (act === 'pl-go') { if (b.dataset.date) P.date = b.dataset.date; }
    else if (act === 'pl-today') P.date = todayIso();
    else if (act === 'pl-open') { P.pop = P.pop === b.dataset.id ? null : b.dataset.id; P.editing = null; }
    else if (act === 'pl-pop-close') P.pop = null;
    else if (act.startsWith('pl-imp-') && act !== 'pl-imp-go') {
      const im = P.imp; P.settingsOpen = true; P.stab = 'import';
      if (!im?.lessons) return true;
      const form = document.querySelector('form[data-form="pl-imp-go"]');
      if (form) { const fd = new FormData(form); im.picked = fd.getAll('ids'); im.targetClassId = String(fd.get('target') ?? im.targetClassId); im.from = String(fd.get('from') ?? '') || null; }
      const cls = im.year.classes.find((c) => c.id === im.classId);
      const all = im.lessons.filter((l) => l.classId === im.classId && l.status !== 'skipped');
      if (act === 'pl-imp-class') {
        const c = im.year.classes.find((x) => x.id === b.dataset.class);
        im.classId = b.dataset.class; im.picked = im.lessons.filter((l) => l.classId === im.classId && l.status !== 'skipped').map((l) => l.id);
        im.targetClassId = S.state.year.classes.find((x) => x.course === c?.course && x.name === c?.name)?.id ?? S.state.year.classes.find((x) => x.course === c?.course)?.id ?? S.state.year.classes[0]?.id ?? null;
        im.from = im.targetClassId ? S.importStart(im.targetClassId) : null;
      } else if (act === 'pl-imp-all') im.picked = all.map((l) => l.id);
      else if (act === 'pl-imp-none') im.picked = [];
      else if (act === 'pl-imp-unit') im.picked = [...new Set([...im.picked, ...all.filter((l) => String(l.section?.unit) === b.dataset.unit).map((l) => l.id)])];
      void cls;
    } else if (act === 'pl-stab') { P.stab = b.dataset.stab; P.settingsOpen = true; }
    else if (act === 'pl-off-remove') { const r = await S.removeDaysOff(b.dataset.key); P.settingsOpen = true; P.yearError = r.ok ? null : r.message; if (r.ok) P.notice = r.message; }
    else if (act === 'pl-density') { P.density = DENSITIES.some(([d]) => d === b.dataset.density) ? b.dataset.density : 'semi'; keep('plDensity', P.density); P.pop = null; }
    else if (act === 'pl-move') {
      // A lesson was dropped on a day: place it, or ask what to do when that day already has a lesson.
      const l = plLesson(b.dataset.id);
      const busyDay = l && S.state.lessons.some((x) => x.id !== l.id && x.classId === l.classId && x.date === b.dataset.date);
      if (!l || l.date === b.dataset.date) { /* nothing to do */ }
      else if (busyDay) P.drop = { id: l.id, classId: l.classId, date: b.dataset.date, x: Math.min(Number(b.dataset.x) || 0, innerWidth - 290), y: Math.min(Number(b.dataset.y) || 0, innerHeight - 250) };
      else { const r = await S.moveLesson({ lessonId: l.id, date: b.dataset.date, mode: 'move' }); report(r); if (!r.ok) toast(r.message); }
      P.pop = null;
    } else if (act === 'pl-drop') {
      const d = P.drop; P.drop = null;
      if (d) { const r = await S.moveLesson({ lessonId: d.id, date: d.date, mode: b.dataset.mode }); P.undo = r.removed?.length ? r.removed : null; report(r); if (!r.ok && !r.conflicts?.length) toast(r.message); }
    } else if (act === 'pl-drop-cancel') P.drop = null;
    else if (act === 'pl-edit') { P.editing = structuredClone(plLesson(b.dataset.id)); P.pop = null; P.conflict = null; P.editError = null; }
    else if (act === 'pl-close') { P.editing = null; P.conflict = null; }
    else if (act === 'pl-remove') {
      const r = await S.removeLessons([b.dataset.id]);
      P.pop = null; P.editing = null; P.undo = r.ok ? r.removed : null; report(r); if (!r.ok && !r.conflicts?.length) toast(r.message);
    } else if (act === 'pl-renumber' || act === 'pl-renumber-keep') {
      const r = act === 'pl-renumber' ? await S.applyRenumber() : await S.dismissRenumber(); report(r);
    } else if (act === 'pl-dedupe') {
      const r = await S.removeDuplicates(); P.undo = r.ok ? r.removed : null; report(r);
    } else if (act === 'pl-undo' || act === 'pl-restore') {
      const r = await S.restoreLessons(act === 'pl-undo' ? (P.undo ?? []) : [b.dataset.id]); P.undo = null; report(r);
    } else if (act === 'pl-approve' || act === 'pl-approve-week') {
      const r = await S.approve(act === 'pl-approve' ? [b.dataset.id] : String(b.dataset.ids ?? '').split(',').filter(Boolean)); report(r);
    } else if (act === 'pl-copy') {
      const source = plLesson(b.dataset.id);
      if (source) {
        P.clipboard = structuredClone(source);
        P.pop = null;
        P.notice = 'Lesson copied. Choose Paste lesson on a meeting day for this course.';
      }
    } else if (act === 'pl-paste' && P.clipboard) {
      const r = await S.addLesson({ classId: b.dataset.class, date: b.dataset.date, copy: P.clipboard });
      P.notice = r.ok ? 'Lesson pasted.' : r.message;
    } else if (act === 'pl-add') {
      const r = await S.addLesson({ classId: b.dataset.class, date: b.dataset.date || null });
      if (r.ok) { P.editing = structuredClone(r.lesson); P.conflict = null; } else toast(r.message);
    } else if (act === 'pl-bump' || act === 'pl-bump-all') {
      const r = await S.bump({ lessonId: P.pop ?? P.editing.id, by: Number(b.dataset.by), all: act === 'pl-bump-all' });
      report(r); if (r.ok || r.conflicts) { P.editing = null; P.pop = null; } else toast(r.message);
    } else if (act === 'pl-res' || act === 'pl-unres') {
      const cur = plLesson(P.editing.id).resources;
      const next = act === 'pl-res' ? [...cur, b.dataset.res] : cur.filter((x) => x !== b.dataset.res);
      // Keep what was typed but not saved yet on screen.
      const form = document.querySelector('form[data-form="pl-lesson"]');
      const typed = form ? readEditor(new FormData(form), { lesson: P.editing, year: S.state.year }) : {};
      const r = await S.setResources(P.editing.id, next);
      if (r.ok) P.editing = { ...structuredClone(r.lesson), ...typed }; else if (r.conflict) { P.conflict = r.conflict; P.mine = r.mine; } else toast(r.message);
    } else if (act === 'pl-take-theirs') { const r = S.takeTheirs(P.conflict); P.editing = structuredClone(r.lesson); P.conflict = null; }
    else if (act === 'pl-keep-mine') {
      const r = await S.keepMine(P.mine, P.conflict);
      if (r.ok) { P.editing = structuredClone(r.lesson); P.conflict = null; P.notice = 'Saved your version.'; } else if (r.conflict) { P.conflict = r.conflict; P.mine = r.mine; } else toast(r.message);
    } else if (act === 'pl-scan-close') { P.scan = null; }
    else if (act === 'pl-talk-open') {
      P.talk = { stage: 'input', transcript: P.talk?.transcript ?? '' }; P.out = null; P.editing = null; P.pop = null;
      plDictation().then(() => { if (P.talk) plRedraw(); }).catch(() => {});
    } else if (act === 'pl-talk-close') {
      if (P.listening) await P.dictation?.stop?.().catch(() => {});
      P.talk = null;
    } else if (act === 'pl-talk-redo') {
      const box = document.querySelector('#pl-talk-text');
      plTalk(box ? box.value : P.talk?.transcript).catch(fail); return true;
    } else if (act === 'pl-out-open') {
      const { from, to } = scopeRange(S.state.year, 'week', P.date ?? todayIso());
      P.out = { scope: P.view === 'month' ? 'month' : P.view === 'day' ? 'day' : 'week', from, to, classIds: [] }; P.talk = null; P.editing = null; P.pop = null;
      plCan().then((can) => { P.can = can; if (P.out) plRedraw(); }).catch(() => {});
    } else if (act === 'pl-out-close') P.out = null;
    else if (act === 'pl-gcal-cals') {
      const mcp = P.can?.mcp; if (!mcp || !P.out) return true;
      P.out.google = { ...(P.out.google ?? {}), stage: 'loading', message: 'Asking Google Calendar for your calendars…', error: null, done: null };
      plRedraw();
      try {
        const r = await mcp.callTool(GOOGLE, 'list_calendars', {});
        const calendars = calendarsOf(r.payload);
        const links = (await S.calendarLinks()).links;
        P.out.google = { ...P.out.google, stage: null, calendars, calendarId: links?.calendarId && calendars.some((c) => c.id === links.calendarId) ? links.calendarId : (calendars.find((c) => c.primary) ?? calendars[0])?.id ?? null, error: calendars.length ? null : "Google Calendar didn't list a calendar you can add events to." };
      } catch (e) { P.out.google = { ...P.out.google, stage: null, error: googleProblem(e) }; }
    } else if (act === 'pl-gcal-send') {
      const g = P.out?.google, mcp = P.can?.mcp;
      if (!g?.plan || !mcp) return true;
      g.stage = 'sending'; g.error = null; g.done = null; g.message = 'Sending to Google Calendar…';
      plRedraw();
      const r = await sendToGoogle(g.plan, {
        call: (tool, input) => mcp.callTool(GOOGLE, tool, input), calendarId: g.calendarId, links: g.links,
        onProgress: (n, t) => { const el = document.querySelector('.plout .loading'); if (el) el.textContent = `Sending to Google Calendar… ${n} of ${t}`; },
      });
      const kept = await S.saveCalendarLinks(r.links);
      const did = [r.done.created && `${r.done.created} added`, r.done.updated && `${r.done.updated} changed`, r.done.removed && `${r.done.removed} removed`].filter(Boolean).join(', ') || 'nothing changed';
      g.stage = null; g.plan = null; g.links = r.links;
      if (r.error) g.error = `${googleProblem(r.error)} So far: ${did}.`;
      else g.done = `Google Calendar is up to date: ${did}.`;
      if (!kept.ok) g.error = `${g.error ? `${g.error} ` : ''}${kept.message}`;
    } else if (act === 'pl-tpl-pick') { P.tplId = b.dataset.tpl; P.stab = 'template'; P.settingsOpen = true; }
    else if (act === 'pl-tpl-move' || act === 'pl-tpl-remove') {
      const r = await S.editTemplate(b.dataset.tpl, act === 'pl-tpl-move' ? { op: 'move', fieldId: b.dataset.field, to: b.dataset.to } : { op: 'remove', fieldId: b.dataset.field });
      P.tplId = b.dataset.tpl; P.stab = 'template'; P.settingsOpen = true; P.yearError = r.ok ? null : r.message; if (r.ok && act === 'pl-tpl-remove') P.notice = r.message;
    }
    else if (act === 'pl-ican') {
      const form = document.querySelector('form[data-form="pl-lesson"]');
      const typed = form ? readEditor(new FormData(form), { lesson: P.editing, year: S.state.year }) : {};
      const sample = await plSample();
      if (!sample) { toast("Drafting needs Claude, and that isn't switched on in this copy of Content Factory."); return true; }
      const cls = S.state.year.classes.find((c) => c.id === P.editing.classId);
      const course = plCourses().find((c) => c.slug === cls?.course);
      const sec = typed.section ?? P.editing.section;
      const unit = course?.units.find((u) => u.number === sec?.unit);
      const section = unit?.sections.find((x) => x.code === sec?.code);
      try {
        const r = await sample(icanRequest({ course: course?.name ?? cls?.course ?? 'science', unit: unit ? `${unit.number}: ${unit.title}` : null, section: section ? `${section.code} ${section.title}` : null, topic: typed.fields?.topic ?? P.editing.fields?.topic ?? '', parts: Array.isArray(typed.fields?.lesson) ? typed.fields.lesson : [] }), { modelTier: 'quick' });
        const ican = cleanIcan(r.text);
        if (!ican) { toast("Claude didn't come back with a statement. Try again."); return true; }
        P.editing = { ...P.editing, ...typed, fields: { ...(typed.fields ?? P.editing.fields), ican }, drafts: [...new Set([...(typed.drafts ?? P.editing.drafts ?? []), 'ican'])] };
      } catch (e) { toast(e?.code === 'rate_limited' ? 'Claude is busy. Try again in a minute.' : `Couldn't draft one: ${e?.message ?? e}`); return true; }
    } else if (act === 'pl-make') {
      const sec = P.editing?.section;
      if (!sec?.code || !state.pack || state.mode !== 'ready') { toast('Make it needs the desktop app with WorkWork set up.'); return true; }
      const form = document.querySelector('form[data-form="pl-lesson"]');
      createFor(sec, { ...P.editing, ...(form ? readEditor(new FormData(form), { lesson: P.editing, year: S.state.year }) : {}) });
      return true;
    }
    plRedraw();
    return true;
  }
  /** Form submits inside the Planner. Returns true when it handled the submit. */
  async function plannerSubmit(k, f) {
    const P = state.planner;
    if (!k.startsWith('pl-')) return false;
    if (P.busy) return true;
    P.busy = true;
    try { return await plannerSubmitNow(k, f); } finally { P.busy = false; }
  }
  async function plannerSubmitNow(k, f) {
    if (!k.startsWith('pl-')) return false;
    const P = state.planner, S = P.session;
    if (!S) return true;
    const fd = new FormData(f);
    if (k === 'pl-year') {
      P.draft = { start: fd.get('start'), end: fd.get('end') };
      const r = await S.createYear(P.draft);
      P.yearError = r.ok ? null : r.message;
      if (r.ok) P.date = todayIso();
    } else if (k === 'pl-class') {
      const meets = fd.getAll('meets').map(Number);
      const r = await S.addClass({ name: fd.get('name'), course: fd.get('course'), meets });
      P.yearError = r.ok ? null : r.message;
    } else if (k === 'pl-class-edit') {
      const r = await S.updateClass(f.dataset.class, { name: fd.get('name'), course: fd.get('course'), meets: fd.getAll('meets').map(Number) });
      P.yearError = r.ok ? null : r.message;
      if (r.ok) P.notice = r.message;
    } else if (k === 'pl-off') {
      const r = await S.addDaysOff({ from: fd.get('from'), to: fd.get('to') || null, label: String(fd.get('label') ?? '').trim(), cancel: fd.get('cancel') === 'on' });
      P.yearError = r.ok || r.conflicts ? null : r.message;
      if (r.message && r.ok !== false) P.notice = r.message; else if (r.conflicts) P.notice = r.message;
    } else if (k === 'pl-imp-load') {
      const r = await S.readYear(String(fd.get('year')));
      P.settingsOpen = true; P.stab = 'import';
      if (r.ok) P.imp = { yearId: r.year.id, year: r.year, lessons: r.lessons, classId: null, picked: [], targetClassId: null, from: null }; else { P.imp = null; P.yearError = r.message; }
    } else if (k === 'pl-imp-go') {
      const im = P.imp; P.settingsOpen = true; P.stab = 'import';
      const target = String(fd.get('target') ?? ''), from = String(fd.get('from') ?? '') || null;
      im.picked = fd.getAll('ids'); im.targetClassId = target; im.from = from;
      const r = await S.importLessons({ sourceLessons: im.lessons, sourceClassId: im.classId, ids: im.picked, targetClassId: target, from });
      P.yearError = r.ok ? null : r.message; if (r.ok) { P.notice = r.message; im.picked = []; im.from = S.importStart(target); }
    } else if (k === 'pl-off-edit') {
      const r = await S.updateDaysOff(f.dataset.key, { from: fd.get('from'), to: fd.get('to') || fd.get('from'), label: String(fd.get('label') ?? '') });
      P.settingsOpen = true; P.yearError = r.ok ? null : r.message; if (r.ok) P.notice = 'Saved.';
    } else if (k === 'pl-common') {
      const r = await S.addCommonDaysOff(fd.getAll('ids'), { movePlan: fd.get('move') === 'on' });
      P.settingsOpen = true; P.yearError = r.ok ? null : r.message; if (r.ok) P.notice = r.message;
    } else if (k === 'pl-open-year') {
      const r = await S.openYear(String(fd.get('year')));
      P.yearError = r.ok ? null : r.message; P.editing = null; P.date = null;
    } else if (k === 'pl-next') {
      if (!confirm('Start next school year from this one? Every lesson is copied onto next year\'s days; this year is not changed.')) return true;
      const r = await S.startNextYear({ start: fd.get('start'), end: fd.get('end') });
      P.yearError = r.ok || r.copied != null ? null : r.message;
      if (r.message && (r.ok || r.copied != null)) { P.notice = r.message; P.date = null; P.editing = null; }
    } else if (k === 'pl-scan-save') {
      const read = readScanForm(fd, P.scan.proposal);
      const p = read.weekOf !== read.proposal.weekOf ? moveProposal(read.proposal, read.weekOf) : read.proposal;
      const { lessons, skipped } = proposalLessons(p, { year: S.state.year, lessons: S.state.lessons, classFor: read.classFor, keep: read.keep, now: new Date().toISOString() });
      const why = [...new Set(skipped.map((x) => x.reason))].join(' ');
      if (!lessons.length) { P.scan = { ...P.scan, proposal: p, classFor: read.classFor, keep: [...read.keep], error: why || 'No day is ticked to add.' }; }
      else {
        const r = await S.addLessons(lessons);
        P.notice = `${r.message}${skipped.length ? ` Left out: ${why}` : ''} I can statements are marked as drafts until you check them.`;
        P.scan = null; P.view = 'week'; keep('plView', 'week'); P.date = p.weekOf;
      }
    } else if (k === 'pl-talk-go') {
      plTalk(fd.get('transcript')).catch(fail); return true;
    } else if (k === 'pl-talk-save') {
      const read = readTalkForm(fd, P.talk.cells, { courses: plCourses(), year: S.state.year });
      const { lessons, skipped } = talkLessons(read.cells, { year: S.state.year, lessons: S.state.lessons, keep: read.keep, now: new Date().toISOString() });
      const why = [...new Set(skipped.map((x) => x.reason))].join(' ');
      if (!lessons.length) P.talk = { ...P.talk, transcript: read.transcript, cells: read.cells, keep: [...read.keep], error: why || 'No card is ticked to add.' };
      else {
        const r = await S.addLessons(lessons);
        P.notice = `${r.message}${skipped.length ? ` Left out: ${why}` : ''}${lessons.some((l) => l.drafts?.length) ? ' I can statements are marked as drafts until you check them.' : ''}`;
        P.talk = null; P.view = 'week'; keep('plView', 'week'); P.date = mondayOf(lessons.map((l) => l.date).sort()[0]);
      }
    } else if (k === 'pl-pdf') {
      const scope = String(fd.get('scope') ?? 'week'), date = String(fd.get('date') ?? '') || (P.date ?? todayIso());
      const [course, unit] = String(fd.get('unit') ?? '').split('|');
      P.out = { ...P.out, scope, classIds: plFormClasses(fd), unit: fd.get('unit') ? String(fd.get('unit')) : null };
      try {
        const model = printModel({ year: S.state.year, lessons: S.state.lessons, courses: plCourses(), scope, date, classIds: plFormClasses(fd), unit: scope === 'unit' && course ? { course, unit: Number(unit) } : null });
        const bytes = pdfBytes(model, { made: todayIso() });
        await plSave(model.filename, bytes);
      } catch (e) { toast(String(e?.message ?? e)); }
      return true;
    } else if (k === 'pl-ics') {
      const from = String(fd.get('from')), to = String(fd.get('to'));
      P.out = { ...P.out, from, to, classIds: plFormClasses(fd) };
      if (to < from) { toast('The last day has to be after the first.'); return true; }
      const f = icsFile({ year: S.state.year, lessons: S.state.lessons, courses: plCourses(), from, to, classIds: plFormClasses(fd), daysOff: fd.get('daysoff') === 'on' });
      if (!f.lessons) { toast('No lessons are planned in those dates for those classes.'); return true; }
      await plSave(`Lesson plans ${from} to ${to}.ics`, f.text, f.text);
      return true;
    } else if (k === 'pl-gcal-plan') {
      const g = P.out.google ?? {};
      const calendarId = String(fd.get('calendar') ?? g.calendarId ?? '') || null;
      if (!g.calendars?.length) { toast('Choose a calendar first.'); return true; }
      const from = String(fd.get('from')), to = String(fd.get('to'));
      const r = await S.calendarLinks();
      if (!r.ok) { P.out.google = { ...g, error: r.message }; plRedraw(); return true; }
      const links = r.links?.calendarId === calendarId ? r.links : null;
      const plan = googlePlan({ year: S.state.year, lessons: [...S.state.lessons, ...S.state.removed], courses: plCourses(), from, to, classIds: plFormClasses(fd), links });
      const moved = r.links && !links ? ' Events sent to another calendar before stay where they are.' : '';
      P.out.google = { ...g, calendarId, from, to, plan, links: links ?? { calendarId, events: {} }, error: null, done: moved ? moved.trim() : null };
      P.out.classIds = plFormClasses(fd);
    } else if (k === 'pl-ics-days') {
      const ids = new Set(fd.getAll('ids').map(String));
      const r = await S.addDaysOffList((P.icsDays?.list ?? []).filter((d) => ids.has(d.id)), { movePlan: fd.get('move') === 'on' });
      P.settingsOpen = true; P.stab = 'ics'; P.yearError = r.ok ? null : r.message;
      if (r.ok) { P.notice = r.message; P.icsDays = { ...P.icsDays, list: P.icsDays.list.map((d) => (ids.has(d.id) ? { ...d, added: true } : d)) }; }
    } else if (k === 'pl-tpl-rename' || k === 'pl-tpl-add') {
      const r = await S.editTemplate(f.dataset.tpl, k === 'pl-tpl-add' ? { op: 'add', label: fd.get('label'), kind: String(fd.get('kind') ?? 'text') } : { op: 'rename', fieldId: f.dataset.field, label: fd.get('label') });
      P.tplId = f.dataset.tpl; P.stab = 'template'; P.settingsOpen = true; P.yearError = r.ok ? null : r.message; if (r.ok) P.notice = r.message;
    } else if (k === 'pl-lesson') {
      const change = readEditor(fd, { lesson: plLesson(P.editing.id), year: S.state.year });
      const r = await S.saveLesson(P.editing.id, change);
      if (r.ok) { P.editing = null; P.editError = null; P.notice = null; toast('Lesson saved.'); }
      else if (r.conflict) { P.conflict = r.conflict; P.mine = r.mine; P.editing = structuredClone(r.mine); }
      else P.editError = r.message;
    }
    plRedraw();
    return true;
  }
  /** Claude, for reading scans and drafting I can statements (the artifact's `sample`), or null. */
  const plSample = () => Promise.resolve(window.claude?.use?.('sample')).catch(() => null);
  const dataUrlBlob = (u) => { const [head, b64] = u.split(','); const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: head.slice(5, head.indexOf(';')) || 'image/jpeg' }); };
  const fileBase64 = async (file) => { const a = new Uint8Array(await file.arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
  /** Read a scanned or photographed week and show it for review. Nothing is saved here. */
  async function plScan(file) {
    const P = state.planner, S = P.session;
    if (!S?.state.year || !file) return;
    P.editing = null;
    P.scan = { stage: 'reading', message: `Reading ${file.name}… Claude is reading the handwriting. This takes about a minute.` };
    plRedraw();
    try {
      const sample = await plSample();
      if (!sample) throw new Error("Reading scans needs Claude, and that isn't switched on in this copy of Content Factory yet.");
      const limits = await Promise.resolve(sample.limits?.()).catch(() => null);
      if (limits && !limits.images) throw new Error("Claude can't take pictures in this window, so the scan can't be read here.");
      let images;
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        const r = await renderPdf(await pdfLib(), await fileBase64(file), { scale: 2, maxPages: 2, standardFontDataUrl: PDFJS.fonts });
        images = r.images.map(dataUrlBlob);
      } else if (file.type.startsWith('image/')) images = [file];
      else throw new Error('Pick a PDF scan or a photo of the page.');
      const r = await sample(scanInstructions({ courses: plCourses() }), { images, modelTier: 'complex', cache: false });
      const proposal = readScan(r.text, { courses: plCourses(), weekOf: P.date ?? todayIso() });
      const classFor = {};
      for (const c of proposal.cells) classFor[c.course] ??= guessClass(S.state.year, c.course);
      P.scan = { stage: 'review', proposal, classFor, keep: proposal.cells.map((c) => c.key) };
    } catch (e) {
      P.scan = { stage: 'error', message: e?.code === 'rate_limited' ? 'Claude is busy right now. Try again in a minute.' : e?.code === 'not_granted' ? 'Content Factory needs your OK to ask Claude. Try again and allow it.' : String(e?.message ?? e) };
    }
    plRedraw();
  }
  document.addEventListener('change', (e) => {
    if (!e.target.classList?.contains('pl-scanfile')) return;
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) plScan(f).catch(fail);
  });
  // A scan dropped anywhere on the Planner.
  document.addEventListener('dragover', (e) => { if (state.tab === 'planner' && e.dataTransfer?.types?.includes('Files') && e.target.closest?.('.planner')) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (state.tab !== 'planner' || !f || !e.target.closest?.('.planner')) return;
    e.preventDefault();
    plScan(f).catch(fail);
  });
  // Typing a class name that says its course ("Physics – Period 4") picks that course.
  document.addEventListener('input', (e) => {
    const f = e.target.form;
    if (e.target.name !== 'name' || f?.dataset.form !== 'pl-class') return;
    const hit = ['chemistry', 'physics', 'geology'].find((c) => e.target.value.toLowerCase().includes(c));
    if (hit) f.elements.course.value = hit;
  });
  // A section change in the editor redraws the section list from that unit (the form keeps what was typed).
  document.addEventListener('change', (e) => {
    if (e.target.id !== 'pl-unit' || !state.planner.editing) return;
    const P = state.planner;
    const fd = new FormData(e.target.form);
    const change = readEditor(fd, { lesson: P.editing, year: P.session.state.year });
    P.editing = { ...P.editing, ...change, section: change.section ? { ...change.section, code: null } : null };
    plRedraw();
  });
  // Resources dragged from the library list onto the card's resource area.
  document.addEventListener('dragstart', (e) => { const r = e.target.closest?.('[data-act="pl-res"]'); if (r) e.dataTransfer.setData('text/x-shull-resource', r.dataset.res); });
  document.addEventListener('dragover', (e) => { if (e.target.closest?.('[data-drop="resources"]')) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    const zone = e.target.closest?.('[data-drop="resources"]');
    const id = e.dataTransfer?.getData('text/x-shull-resource');
    if (!zone || !id) return;
    e.preventDefault();
    plannerAct('pl-res', { dataset: { res: id } }).catch(fail);
  });

  Object.assign(app, { createFor, openPlanner, todayIso, plannerAct, plannerSubmit, plannerToday, plannerView });
}
