/* Matt's own templates, in Make: the ones he has, the pages he can start one from, and the maker that changes one.
 * What a template is, is in create/pageplan.mjs; where they are kept, create/templatestore.mjs; the drawn page,
 * create/paper.mjs. main.mjs calls install(app) and hands the clicks here first (`makerAct`). */
import {
  CHOICES, COLS, COURSES, EACH, KINDS, NAME_MAX, SAY_MAX, WORKSHEET, about, addPiece, blankBlocks, canAdd, cleanBlock, count, firstName, freeName, isSheet, movePiece, sameLayout, standing, startFrom, sum, topCount,
} from '../create/pageplan.mjs';
import { paper } from '../create/paper.mjs';
import { templateStore } from '../create/templatestore.mjs';
import { fillButton, keepFocus, loader } from '../core/ui.mjs';
import { APP } from '../core/name.mjs';

export const SPECS = 'templates/worksheet/specs';
const LETTER = { chemistry: 'C', physics: 'P', geology: 'G' };
const PAGES = ['page', 'pages'];

/**
 * Every page he can start from: the sheets of the jobs finished on this PC, newest first, then WorkWork's own. One of
 * each layout in a course; the others that have it too are named on it.
 * @returns {Promise<object[]>} startFrom()'s pages with {key, also: string[]}
 */
export async function loadStarts(sys, workwork, jobs = []) {
  const found = [];
  const read = async (path, key) => {
    let spec;
    try { spec = JSON.parse((await sys.readText(path)).replace(/^\uFEFF/, '')); } catch { return; } // half written, or not a spec
    if (!isSheet(spec)) return;
    spec.sectionsContent.forEach((_, i) => { let p = null; try { p = startFrom(spec, i); } catch { /* not a shape this knows */ } if (p) found.push({ ...p, key: `${key}#${i}` }); });
  };
  for (const { id, dir } of jobs) for (const f of (await sys.readdir(dir).catch(() => [])).filter((n) => /^\.page-spec\..+\.json$/.test(n)).sort()) await read(sys.join(dir, f), `job:${id}:${f}`);
  const dir = sys.join(workwork, ...SPECS.split('/'));
  for (const f of (await sys.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.json')).sort()) await read(sys.join(dir, f), `ember:${f}`);
  const by = new Map();
  for (const p of found) {
    const k = sameLayout(p), has = by.get(k), name = startName(p);
    if (!has) by.set(k, { ...p, also: [] });
    else if (name !== startName(has) && !has.also.includes(name)) has.also.push(name);
  }
  return [...by.values()];
}
/** "P3.5 Friction" */
export const startName = (p) => `${LETTER[p.course]}${p.code} ${p.title}`.trim();

export function install(app) {
  const { $, COURSE_ICON, currentUnit, esc, icon, keep, renderMain, state, toast } = app;
  const T = state.maker = { list: null, trouble: null, store: null, screen: null, starts: null, course: null, draft: null, base: null, words: {}, head: null, open: null, asking: false, theirs: null, saving: false };
  let opening = null, readAt = 0, saves = 0, serial = 0;
  const newId = (p) => `${p}${Date.now().toString(36)}${(serial++).toString(36)}`;

  /* ---------- his templates ---------- */
  /** Read them, at most once a minute while Make is drawn again and again; at once (`again`) before one is changed, so
   *  the copy the other PC saved is the one that opens. */
  function openTemplates(again = false) {
    if (opening && !again && Date.now() - readAt < 60000) return opening;
    readAt = Date.now();
    return opening = (async () => {
      const was = JSON.stringify([T.list, T.trouble]), turn = saves;
      try {
        if (!T.store) {
          const [db, user] = await Promise.all(['db', 'user'].map((n) => Promise.resolve(window.claude?.use?.(n)).catch(() => null)));
          const uid = await Promise.resolve(user?.id?.()).catch(() => null);
          if (!db || !uid) throw new Error('Your own templates are kept in your private Claude storage, and this window can\'t reach it. Sign in to Claude, then open Make again.');
          T.store = templateStore(db, uid);
        }
        const list = await T.store.list();
        if (turn === saves) T.list = list; // a save since then knows better
        T.trouble = null;
      } catch (e) { T.trouble = String(e?.message ?? e); }
      if (state.tab === 'create' && state.mode === 'ready' && !T.screen && !again && JSON.stringify([T.list, T.trouble]) !== was) keepFocus($('#main'), renderMain);
    })();
  }
  /** The template of his the next job is laid out by, when it is one of this course; else null. */
  const ownTemplate = (course) => (state.template === WORKSHEET && state.ownTemplate ? T.list?.find((t) => t.id === state.ownTemplate && t.course === course.slug) ?? null : null);
  /** Why a job can't be laid out by the one he chose yet, '' when nothing stands in the way. */
  const ownWaiting = () => (state.template === WORKSHEET && state.ownTemplate && !T.list ? T.trouble ?? 'Your templates are still opening.' : '');
  const choose = (id) => { state.ownTemplate = id; keep('ownTemplate', id); };

  const thumb = (t, o = {}) => `<div class="tprev tm-thumb" aria-hidden="true">${paper(t, { ...o, only: 1 })}</div>`;
  function ownView(course) {
    openTemplates();
    const list = T.list?.filter((t) => t.course === course.slug) ?? [], other = (T.list?.length ?? 0) - list.length, own = ownTemplate(course);
    const cards = list.map((t, i) => {
      const chosen = own?.id === t.id, n = standing(t).pages.length;
      return `<li class="tcard tm-own${chosen ? ' chosen' : ''}" style="--i:${i}">${thumb(t)}<div class="tbody"><h3>${esc(t.name)}</h3><p>${esc(about(t))}</p>
        <div class="trow"><span class="pill ok">${count(n, PAGES)}</span><span class="tm-do"><button type="button" class="btn press" data-act="tm-edit" data-id="${esc(t.id)}" aria-label="Change ${esc(t.name)}">${icon('pencil', { size: 15 })}Change</button>
        ${fillButton(chosen ? `${icon('check', { size: 16 })}Chosen` : 'Choose', `data-act="tm-pick" data-id="${esc(t.id)}" aria-pressed="${chosen}" aria-label="${chosen ? 'Chosen' : 'Choose'} ${esc(t.name)}"`)}</span></div></div></li>`;
    }).join('');
    return `<h2 class="sub">Your templates</h2>
      <p class="lede">Worksheets and practice sets you laid out yourself. Ember still writes the words and keeps your design rules.${other ? ` ${other} more for your other courses.` : ''}</p>
      ${T.trouble ? `<div class="notice">${icon('warn')}<span>${esc(T.trouble)}</span><button type="button" class="btn press" data-act="tm-retry">Try again</button></div>` : ''}
      ${cards ? `<ul class="tgrid tm-list">${cards}</ul>` : ''}
      <div class="tm-new"><span><b>Make your own</b>Start from a page you already like and keep its layout, or start blank.</span><button type="button" class="btn press" data-act="tm-new" ${T.list ? '' : 'disabled'}>${icon('plus', { size: 16 })}Make a template</button></div>`;
  }

  /* ---------- pick a page to start from ---------- */
  const back = (words, act = 'tm-cancel') => `<button type="button" class="tm-back press" data-act="${act}"><span aria-hidden="true">←</span> ${esc(words)}</button>`;
  function startView() {
    const list = T.starts?.filter((p) => p.course === T.course) ?? [], C = COURSES[T.course], blank = { course: T.course, blocks: blankBlocks(T.course) };
    const card = (inner, i) => `<li class="tcard tm-start" style="--i:${Math.min(i, 8)}">${inner}</li>`;
    const cards = list.map((p, i) => card(`${thumb(p, { words: p.words, head: p })}<div class="tbody"><h3>${esc(startName(p))}</h3><p>${esc(about(p))} ${p.pages ? `${count(p.pages, PAGES)[0].toUpperCase()}${count(p.pages, PAGES).slice(1)}.` : ''}</p>
      ${p.also.length ? `<p class="tnote">Same layout: ${esc(p.also.slice(0, 3).join(', '))}${p.also.length > 3 ? ` and ${p.also.length - 3} more` : ''}.</p>` : ''}
      <div class="trow">${fillButton('Keep this layout', `data-act="tm-from" data-key="${esc(p.key)}" aria-label="Keep the layout of ${esc(startName(p))}"`)}</div></div>`, i)).join('');
    return `<div data-course="${T.course}">${back('New document')}<h1 class="page-title">Start from a page you already like</h1>
      <p class="lede">${APP} keeps the layout: what is on the page, how much of it, and how long it runs. The words stay behind.</p>
      <div class="cchips" role="group" aria-label="Course">${Object.entries(COURSES).map(([slug, c]) => `<button type="button" class="cchip" data-course="${slug}" data-act="tm-course" data-c="${slug}" aria-pressed="${slug === T.course}">${icon(COURSE_ICON[slug], { size: 16, duo: true })}${c.name}</button>`).join('')}</div>
      ${T.starts ? `<ul class="tgrid">${cards}${card(`${thumb(blank)}<div class="tbody"><h3>Blank page</h3><p>${C.must.length ? `Only what every ${C.name} sheet must have. Add the rest.` : 'An empty sheet. Add what you want on it.'}</p><div class="trow"><button type="button" class="btn press" data-act="tm-blank">Start blank</button></div></div>`, list.length)}</ul>
        <p class="lede tm-after">These are Ember's own worksheets, and every one ${APP} makes on this PC from now on. Cut-and-glue sheets and drawing grids can't be kept as a template yet.</p>` : loader('Reading your worksheets…')}</div>`;
  }

  /* ---------- the maker ---------- */
  const others = () => T.list ?? [];
  const stand = () => standing(T.draft, T.words, others());
  const step = (b, field, name, { min, max }) => `<div class="tm-row"><span>${esc(name)}</span><span class="tm-step"><button type="button" data-act="tm-step" data-id="${b.id}" data-f="${field}" data-v="-1" ${b[field] <= min ? 'disabled' : ''} aria-label="Fewer: ${esc(name)}">−</button><output>${b[field]}</output><button type="button" data-act="tm-step" data-id="${b.id}" data-f="${field}" data-v="1" ${b[field] >= max ? 'disabled' : ''} aria-label="More: ${esc(name)}">+</button></span></div>`;
  const pick = (b, field, name, choices) => `<div class="tm-row"><span>${esc(name)}</span><div class="seg" role="group" aria-label="${esc(name)}">${choices.map(([v, l]) => `<button type="button" data-act="tm-set" data-id="${b.id}" data-f="${field}" data-v="${v}" aria-pressed="${String(b[field] ?? false) === v}">${esc(l)}</button>`).join('')}</div></div>`;
  const YES = [['false', 'No'], ['true', 'Yes']], ORDER = ['small', 'medium', 'large', 'draw'], sized = (key) => ORDER.map((v) => CHOICES[key].find(([id]) => id === v)).filter(Boolean);

  function pieceView(b, i, blocks) {
    const C = COURSES[T.draft.course], k = KINDS[b.kind], open = T.open === b.id, first = topCount(blocks), stays = C.must.includes(b.kind);
    const body = !open ? '' : `<div class="tm-body">
      ${b.kind === 'directions' ? `<label class="opt"><span>Your own words (leave empty and Ember writes them)</span><textarea data-tm="say" rows="3" maxlength="${SAY_MAX}" placeholder="Written to fit each sheet">${esc(b.say ?? '')}</textarea></label>` : ''}
      ${k.n === undefined ? '' : step(b, 'n', k.step, k)}
      ${b.kind === 'table' ? step(b, 'cols', 'Columns', COLS) + pick(b, 'room', 'Room in each row', sized('room')) + (T.draft.course === 'geology' ? '' : pick(b, 'example', 'A worked example first', YES)) : ''}
      ${b.work ? pick(b, 'work', 'Room to work', [['none', 'None'], ['lines', 'Lines'], ...sized('work')]) : ''}
      ${b.size ? pick(b, 'size', 'Size', sized('size')) : ''}
      ${b.kind === 'lines' ? step(b, 'each', 'Lines for each', EACH) : ''}
      ${k.top ? '' : pick(b, 'brk', 'Start a new page', YES)}
      ${stays ? `<p class="muted">Every ${C.name} sheet has this.</p>` : ''}</div>`;
    return `<li class="tm-piece${open ? ' open' : ''}" data-id="${b.id}" ${k.top ? '' : 'draggable="true"'}><div class="tm-line">
      <button type="button" class="tm-name" data-act="tm-open" data-id="${b.id}" aria-expanded="${open}"><b>${esc(k.name)}</b><span>${esc(sum(b, T.draft.course))}${b.brk ? ', on a new page' : ''}</span></button>
      ${k.top ? '' : `<button type="button" class="tm-i" data-act="tm-move" data-id="${b.id}" data-to="${i - 1}" ${i <= first ? 'disabled' : ''} aria-label="Move ${esc(k.name)} up">↑</button><button type="button" class="tm-i" data-act="tm-move" data-id="${b.id}" data-to="${i + 1}" ${i >= blocks.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(k.name)} down">↓</button>`}
      ${stays ? '' : `<button type="button" class="tm-i" data-act="tm-off" data-id="${b.id}" aria-label="Take ${esc(k.name)} off the page">${icon('x', { size: 16 })}</button>`}</div>${body}</li>`;
  }
  const fitView = (s) => `<div id="tm-fit" class="tm-fit ${s.ok ? 'ok' : 'over'}" role="status"><i></i><span><b>${esc(s.fit)}</b> ${esc(s.more)}</span></div>`;
  const paperView = () => `<div id="tm-paper" class="tm-paper">${paper(T.draft, { words: T.words, head: T.head, sel: T.open, press: 'tm-open' })}</div>`;
  function barView(s) {
    const q = T.draft.blocks.find((b) => b.kind === 'questions');
    return `<div id="tm-bar" class="pickbar tm-bar"><span>${[q && count(q.n, KINDS.questions.word), `${s.points} points`, count(s.pages.length, PAGES)].filter(Boolean).join(' · ')}${s.stop ? ` <span class="tm-why">${esc(s.stop)}</span>` : ''}</span>
      <span class="tm-do"><button type="button" class="btn press" data-act="tm-cancel">Cancel</button><button type="button" class="btn primary press" data-act="tm-save" ${s.stop || T.saving ? 'disabled' : ''}>${T.saving ? 'Saving…' : T.base ? 'Save changes' : 'Save template'}</button></span></div>`;
  }
  function makerView() {
    if (T.screen === 'start') return startView();
    const t = T.draft, C = COURSES[t.course], s = stand();
    return `<div data-course="${t.course}" class="tm">${T.base ? back('New document') : back('Pick another page', 'tm-new')}
      <div class="gal-head"><h1 class="page-title">${T.base ? 'Change this template' : 'Make a template'}</h1><span class="chip">${icon(COURSE_ICON[t.course], { size: 14, duo: true })}${C.name}</span></div>
      <p class="lede">${t.from ? `Started from ${esc(t.from.title)}. The layout is kept, so change only what you want different.` : 'A blank page. Add what you want on it.'}</p>
      ${T.theirs === null ? '' : `<div class="notice">${icon('warn')}<span><strong>This template was changed on another computer.</strong> ${T.theirs ? 'Open that copy, or save yours beside it as a new one.' : 'Save yours as a new one to keep it.'}</span>${T.theirs ? '<button type="button" class="btn press" data-act="tm-theirs">Open that copy</button>' : ''}<button type="button" class="btn press" data-act="tm-both">Save mine as new</button></div>`}
      <div class="tm-cols"><div class="tm-left">
        <label class="opt"><span>Name</span><input type="text" data-tm="name" maxlength="${NAME_MAX}" value="${esc(t.name)}" placeholder="e.g. Friday practice" /></label>
        <h2 class="sub3">On the page, top to bottom</h2><p class="muted">Press a piece here or on the page to change it.</p>
        <ul class="tm-pieces"><li class="tm-fixed">${icon('lock', { size: 16 })}Title, name line, score and footer are always there</li>${t.blocks.map(pieceView).join('')}</ul>
        <h3 class="sub3">Add to the page</h3>
        <div class="tm-add">${canAdd(t).map((k) => `<button type="button" class="btn press" data-act="tm-add" data-k="${k}">${icon('plus', { size: 14 })}${esc(KINDS[k].name)}</button>`).join('')}</div>
        <p class="muted">${esc(C.rule)}</p>
        <h3 class="sub3">Keep it to</h3><div class="seg" role="group" aria-label="Keep it to">${[[1, '1 page'], [2, '2 pages'], [0, 'Any length']].map(([v, l]) => `<button type="button" data-act="tm-pages" data-v="${v}" aria-pressed="${t.pages === v}">${l}</button>`).join('')}</div>
        ${T.base ? `<div class="tm-remove">${T.asking ? `<span>Remove “${esc(T.base.name)}”? Documents made with it stay as they are.</span><button type="button" class="btn press" data-act="tm-keep">Keep it</button><button type="button" class="btn press" data-act="tm-remove">Remove</button>` : `<button type="button" class="btn press" data-act="tm-ask">${icon('trash', { size: 15 })}Remove this template</button>`}</div>` : ''}
      </div><div class="tm-right">${fitView(s)}${paperView()}<p class="muted">${Object.keys(T.words).length ? 'The words are only a sample from the page you started with. ' : ''}Grey bars are where Ember will write. The drawing is close, not exact: the finished pages are counted before you see them.</p></div></div>
      ${barView(s)}</div>`;
  }

  const show = (screen) => { T.screen = screen; T.asking = false; T.theirs = null; renderMain(); $('#main').scrollTop = 0; };
  /** `draw`, with the drawn pages left where they were scrolled to. */
  const paperStays = (draw) => { const y = $('#tm-paper')?.scrollTop ?? 0; draw(); const p = $('#tm-paper'); if (p) p.scrollTop = y; };
  /** Draw the maker again where it is: the scroll and the keyboard keep their place. */
  const redraw = () => paperStays(() => { const m = $('#main'), y = m.scrollTop; keepFocus(m, renderMain); m.scrollTop = y; });
  /** After typing: everything but the box being typed in. */
  function redrawAround() {
    const s = stand();
    $('#tm-fit').outerHTML = fitView(s); paperStays(() => { $('#tm-paper').outerHTML = paperView(); }); $('#tm-bar').outerHTML = barView(s);
    const b = T.draft.blocks.find((x) => x.id === T.open), line = b && document.querySelector(`.tm-piece[data-id="${b.id}"] .tm-name span`);
    if (line) line.textContent = sum(b, T.draft.course);
  }
  function open(draft, base, start) {
    T.draft = draft; T.base = base; T.words = start?.words ?? {}; T.head = start ? { code: start.code, title: start.title, unit: start.unit } : null; T.open = null;
    show('maker');
  }
  async function readStarts() {
    if (state.ctl && !state.ctl.loaded) await state.ctl.refresh(); // the outbox hasn't been looked at yet
    const jobs = (state.ctl?.jobs ?? []).filter((j) => j.ticket?.template === WORKSHEET && j.finished && j.dir).slice(0, 40).map((j) => ({ id: j.ticket.jobId, dir: j.dir }));
    T.starts = await loadStarts(state.sys, state.checks.workwork.dir, jobs);
  }
  /** Another computer changed it first (`copy`), or removed it (null): the list has that now, his own stays in the maker. */
  const clash = (id, copy) => { T.theirs = copy && !copy.removed ? copy : false; T.list = [...T.list.filter((t) => t.id !== id), ...(T.theirs ? [copy] : [])]; };
  async function save(template, base) {
    T.saving = true; saves++; redraw();
    try {
      const r = await T.store.save(template, base);
      if (r.saved) {
        T.list = [...T.list.filter((t) => t.id !== r.saved.id), r.saved].sort((a, b) => a.name.localeCompare(b.name));
        state.template = WORKSHEET; keep('template', WORKSHEET); choose(r.saved.id); state.split = null; keep('split', null);
        T.saving = false;
        show(null);
        toast(`“${r.saved.name}” is saved, and chosen for this document.`, { tone: 'ok' });
      } else clash(template.id, r.conflict);
    } finally { T.saving = false; if (T.screen) redraw(); }
  }
  const change = (id, f) => { T.draft = { ...T.draft, blocks: T.draft.blocks.map((b) => (b.id === id ? cleanBlock({ ...b, ...f(b) }, T.draft.course) : b)) }; redraw(); };

  /** The clicks of these screens. @returns {Promise<boolean>} whether it was one */
  async function makerAct(act, b) {
    if (!act?.startsWith('tm-')) return false;
    const d = b.dataset, t = T.draft;
    if (act === 'tm-pick') {
      const on = state.template === WORKSHEET && state.ownTemplate === d.id;
      state.template = on ? null : WORKSHEET; keep('template', state.template); choose(on ? null : d.id); state.split = null; keep('split', null); renderMain();
    } else if (act === 'tm-retry') { T.trouble = null; renderMain(); await openTemplates(true); renderMain(); }
    else if (act === 'tm-new') {
      T.course = (T.screen === 'maker' ? t : currentUnit().course).course ?? currentUnit().course.slug; T.starts = null; show('start');
      await readStarts(); if (T.screen === 'start') renderMain();
    } else if (act === 'tm-course') { T.course = d.c; renderMain(); }
    else if (act === 'tm-from') {
      const p = T.starts.find((x) => x.key === d.key), title = startName(p);
      open({ id: newId('t'), course: p.course, name: freeName(firstName(p), p.course, others()), pages: p.pages, blocks: p.blocks, from: { key: p.key, title } }, null, p);
    } else if (act === 'tm-blank') open({ id: newId('t'), course: T.course, name: '', pages: 1, blocks: blankBlocks(T.course), from: null }, null, null);
    else if (act === 'tm-edit') {
      await openTemplates(true);
      const mine = T.list?.find((x) => x.id === d.id);
      if (T.trouble || !mine) { renderMain(); toast(T.trouble ?? 'That template was removed on another computer.'); return true; }
      // Its sample words, when the page it started from can still be read here.
      if (mine.from && !T.starts) await readStarts().catch(() => {});
      open(mine, mine, mine.from ? T.starts?.find((x) => x.key === mine.from.key) ?? null : null);
    } else if (act === 'tm-cancel') { T.draft = T.base = null; show(null); }
    else if (act === 'tm-open') { T.open = T.open === d.id && !d.page ? null : d.id; redraw(); document.querySelector(d.page ? '.tm-piece.open' : '#tm-paper .pp-g.sel')?.scrollIntoView({ block: 'nearest' }); }
    else if (act === 'tm-step') change(d.id, (x) => ({ [d.f]: x[d.f] + Number(d.v) }));
    else if (act === 'tm-set') change(d.id, () => ({ [d.f]: d.v === 'true' ? true : d.v === 'false' ? false : d.v }));
    else if (act === 'tm-move') { T.draft = { ...t, blocks: movePiece(t.blocks, d.id, Number(d.to)) }; redraw(); }
    else if (act === 'tm-off') { T.draft = { ...t, blocks: t.blocks.filter((x) => x.id !== d.id) }; if (T.open === d.id) T.open = null; redraw(); }
    else if (act === 'tm-add') { const id = newId('n'); T.draft = { ...t, blocks: addPiece(t, d.k, id) }; T.open = id; redraw(); }
    else if (act === 'tm-pages') { T.draft = { ...t, pages: Number(d.v) }; redraw(); }
    else if (act === 'tm-save') await save(t, T.base);
    else if (act === 'tm-theirs') open(T.theirs, T.theirs, null);
    else if (act === 'tm-both') { T.theirs = null; await save({ ...t, id: newId('t'), name: freeName(t.name.trim(), t.course, others()) }, null); }
    else if (act === 'tm-ask' || act === 'tm-keep') { T.asking = act === 'tm-ask'; redraw(); }
    else if (act === 'tm-remove') {
      saves++;
      const r = await T.store.remove(T.base);
      if (!r.saved) { clash(T.base.id, r.conflict); T.asking = false; redraw(); return true; }
      T.list = T.list.filter((x) => x.id !== r.saved.id);
      if (state.ownTemplate === r.saved.id) { choose(null); state.template = null; keep('template', null); }
      T.draft = T.base = null; show(null);
      toast(`“${r.saved.name}” is removed.`);
    }
    return true;
  }
  /** Typing in the maker. @returns {boolean} whether it was here */
  function makerInput(el) {
    if (!el.dataset.tm) return false;
    if (el.dataset.tm === 'name') T.draft = { ...T.draft, name: el.value };
    else T.draft = { ...T.draft, blocks: T.draft.blocks.map((b) => (b.id === T.open ? cleanBlock({ ...b, say: el.value }, T.draft.course) : b)) };
    redrawAround();
    return true;
  }
  // A piece can also be dragged to its place in the list.
  let dragged = null;
  const over = (e) => (dragged ? e.target.closest?.('.tm-piece[draggable]') : null);
  document.addEventListener('dragstart', (e) => { const li = e.target.closest?.('.tm-piece[draggable]'); if (li) { dragged = li.dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); } });
  document.addEventListener('dragover', (e) => { if (over(e)) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    const li = over(e);
    if (!li) return;
    e.preventDefault();
    T.draft = { ...T.draft, blocks: movePiece(T.draft.blocks, dragged, T.draft.blocks.findIndex((b) => b.id === li.dataset.id)) };
    redraw();
  });
  document.addEventListener('dragend', () => { dragged = null; });

  Object.assign(app, { ownView, ownTemplate, ownWaiting, makerView, makerAct, makerInput, /** Something else was chosen to make. */ dropOwnTemplate: () => { choose(null); T.screen = null; } });
}
