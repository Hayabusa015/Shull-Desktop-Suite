/* Search everything (Ctrl+K): the screens, the units and sections, the jobs, and the files and the words inside
 * them, in one list. File Butler searches the files; without it, the documents in its library index are searched
 * by name. Part of the page: main.mjs calls install(app). */
import { courseList } from '../core/workwork.mjs';
import { reviewable } from '../review/review.mjs';
import { listResources } from '../create/revise.mjs';

const plain = (s) => String(s ?? '').toLowerCase();
/** Every typed word starts a word of the text ("chem 3.2", "unit map"). "u3" also finds "Unit 3". */
export function found(query, ...texts) {
  const words = plain(texts.join(' ')).split(/[\s·,()/]+/);
  return plain(query).trim().split(/\s+/).every((q) => words.some((w) => w.startsWith(q)));
}

/** What the search knows without asking anyone, in the order it shows. */
export function near(query, { places, courses, jobs }) {
  const q = query.trim(), out = [];
  const take = (group, most, rows) => { for (const r of rows.slice(0, most)) out.push({ group, ...r }); };
  take('Go to', q ? 5 : 30, places.flatMap((p) => p.screens.map(([id, label]) => ({ id: `go-${id}`, label, sub: label === p.label ? '' : p.label, icon: p.icon, run: { screen: id } })))
    .filter((x) => !q || found(q, x.label, x.sub)));
  if (!q) return out;
  const units = courses.flatMap((c) => c.units.map((u) => ({ c, u })));
  take('Units and sections', 7, [
    ...units.filter(({ c, u }) => found(q, c.name, `u${u.number}`, 'unit', u.number, u.title))
      .map(({ c, u }) => ({ id: `u-${c.slug}-${u.number}`, label: `${c.name} Unit ${u.number}: ${u.title}`, sub: 'Unit map', icon: 'grid', course: c.slug, run: { unit: [c.slug, u.number] } })),
    ...units.flatMap(({ c, u }) => u.sections.filter((s) => found(q, c.name, s.code, s.title))
      .map((s) => ({ id: `s-${c.slug}-${s.code}`, label: `${s.code} ${s.title}`, sub: `${c.name} · New document`, icon: 'pulse', course: c.slug, run: { section: [c.slug, u.number, s.code] } }))),
  ]);
  take('Jobs', 5, jobs.filter((j) => found(q, j.title, j.where)).map((j) => ({ id: `j-${j.id}`, label: j.title, sub: `${j.where} · ${j.review ? 'Review' : 'Queue'}`, icon: j.review ? 'review' : 'queue', run: { job: j } })));
  return out;
}

const folderOf = (path) => path.split('/').slice(0, -1).join(' / ');
/** File Butler's answers: files by name, words inside documents, then the other libraries. */
export function fromFiles(hits, others) {
  const row = (h, library, group) => ({ group, id: `f-${library ?? ''}-${h.path}`, label: h.name, sub: folderOf(h.path), snippet: h.snippet, icon: h.isFolder ? 'folder' : 'file', run: { file: { library, path: h.path, file: !h.isFolder } } });
  return [
    ...hits.filter((h) => !h.inText).slice(0, 12).map((h) => row(h, null, 'Files')),
    ...hits.filter((h) => h.inText).slice(0, 12).map((h) => row(h, null, 'Inside documents')),
    ...others.flatMap(([name, id, rows]) => rows.slice(0, 6).map((h) => row(h, id, `Files in ${name}`))),
  ];
}

export function install(app) {
  const { $, esc, icon, state } = app;
  const box = $('#find');
  let items = [], at = 0, asked = 0, note = '', timer;

  const jobs = () => {
    const done = new Set(reviewable(state.ctl?.jobs ?? []).map((j) => j.ticket.jobId));
    return (state.ctl?.jobs ?? []).map((j) => { const t = app.jobTitle(j.ticket), id = j.ticket.jobId; return { id, title: t.title, where: t.where, review: done.has(id) }; });
  };
  // Google Drive closed or a document waiting is no reason not to look: what's in the files is kept on this PC.
  const connected = () => app.filesEngine().status().state === 'ready';
  /** Without File Butler: the filed documents it left a list of, to revise. */
  const filed = (q) => listResources(state.library?.resources ?? [], { text: q }).slice(0, 12)
    .map((r) => ({ group: 'Saved documents', id: `r-${r.resourceId}`, label: r.title, sub: 'Revise', icon: 'file', run: { revise: r.resourceId } }));

  const marked = (text) => esc(text).replace(/«([^»]*)»/g, '<mark>$1</mark>');
  function draw() {
    const list = $('#find-list');
    if (!list) return;
    let group = '';
    list.innerHTML = items.map((x, i) => {
      const head = x.group === group ? '' : `<li class="side-label" role="presentation">${esc(group = x.group)}</li>`;
      return `${head}<li role="option" id="find-${i}" data-i="${i}" aria-selected="${i === at}" ${x.course ? `data-course="${x.course}"` : ''}>${icon(x.icon, { size: 17 })}
        <span class="fmain"><span>${esc(x.label)}</span>${x.snippet ? `<span class="fsnip">${marked(x.snippet)}</span>` : ''}</span>${x.sub ? `<span class="fsub">${esc(x.sub)}</span>` : ''}</li>`;
    }).join('');
    $('#find-note').textContent = note;
    const input = $('#find-q');
    if (items.length) input.setAttribute('aria-activedescendant', `find-${at}`); else input.removeAttribute('aria-activedescendant');
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  function look() {
    const q = $('#find-q').value, mine = ++asked;
    const here = near(q, { places: app.places(), courses: state.pack ? courseList(state.pack) : [], jobs: jobs() });
    at = 0;
    clearTimeout(timer);
    const words = q.trim().length >= 2;
    items = words && !connected() ? [...here, ...filed(q.trim())] : here;
    const nothing = () => (items.length || !words ? '' : 'Nothing found.');
    note = words && connected() ? 'Looking through your files…' : words && !connected() ? `${nothing()} Open Library to search the files and the words inside them.`.trim() : '';
    draw();
    if (!words || !connected()) return;
    timer = setTimeout(async () => {
      const ask = (cmd, args, none) => app.askFiles(cmd, args).catch(() => none);
      const [hits, others, unread] = await Promise.all([ask('library_search', { query: q }, []), ask('library_find', { query: q }, []), ask('search_unread', {}, 0)]);
      if (mine !== asked) return;
      items = [...here, ...fromFiles(hits, others)];
      note = [nothing(), unread ? `${unread} document${unread === 1 ? ' is' : 's are'} still being read.` : ''].filter(Boolean).join(' ');
      draw();
    }, 120);
  }

  function go(x) {
    box.close();
    const r = x.run;
    if (r.screen) return app.show(r.screen);
    if (r.file) return app.openInFiles(r.file);
    if (r.revise) { state.revise = { resourceId: r.revise, objectives: [], notes: '', fromJob: null }; return app.show('library'); }
    if (r.job) {
      const k = r.job.review ? 'reviewJob' : 'viewJob';
      state[k] = r.job.id; app.keep(k, r.job.id);
      return app.show(r.job.review ? 'review' : 'queue');
    }
    const [course, unit, code] = r.unit ?? r.section;
    state.sel = { course, unit }; app.keep('sel', state.sel);
    if (code) { state.codes = { ...state.codes, [`${course}:${unit}`]: [code] }; app.keep('codes', state.codes); }
    app.show(code ? 'create' : 'map');
  }

  function openFind() {
    if (state.mode !== 'ready' || box.open) return;
    box.innerHTML = `<input id="find-q" type="text" role="combobox" aria-expanded="true" aria-controls="find-list" aria-label="Search everything" placeholder="A file, a unit, a section, a job or a screen" autocomplete="off" spellcheck="false">
      <ul id="find-list" role="listbox" aria-label="Results"></ul><p id="find-note" role="status"></p>`;
    box.showModal();
    look();
  }

  $('#find-open').addEventListener('click', openFind);
  // On the way down, so a terminal that has the keyboard doesn't take the key first.
  addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); openFind(); } }, true);
  box.addEventListener('input', look);
  box.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && items.length) { e.preventDefault(); at = (at + step + items.length) % items.length; draw(); }
    else if (e.key === 'Enter' && items[at]) { e.preventDefault(); go(items[at]); }
  });
  box.addEventListener('mousemove', (e) => { const li = e.target.closest('[data-i]'); if (li && Number(li.dataset.i) !== at) { at = Number(li.dataset.i); for (const x of box.querySelectorAll('[data-i]')) x.setAttribute('aria-selected', String(x === li)); } });
  box.addEventListener('click', (e) => {
    const li = e.target.closest('[data-i]');
    if (li) go(items[Number(li.dataset.i)]);
    else if (e.target === box) box.close();
  });
  Object.assign(app, { openFind });
}
