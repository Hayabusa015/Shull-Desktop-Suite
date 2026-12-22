/* Unit map tab and the dashboard (playbook C8).
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { courseList } from '../core/workwork.mjs';
import { EXAM_SCOPES, EXAM_LABEL } from '../create/exam.mjs';
import { familyOf } from '../create/revise.mjs';
import { STATUSES, statusInfo, columns, unitGrid, courseCells, progress, missing } from '../review/unitmap.mjs';
import { pipeline, segments, dial } from '../core/ui.mjs';
import { typeLabel } from '../create/pick.mjs';

export function install(app) {
  const { $, COURSE_ICON, currentUnit, esc, icon, keep, renderMain, renderTree, state, whyNoPack } = app;
  // From other parts of the page, looked up when called.
  const plannerToday = (...a) => app.plannerToday(...a);

  /* ---------- the unit map and dashboard (playbook C8) ---------- */
  const mapColumns = () => columns().filter((c) => !state.hiddenTypes.includes(c.type));
  /** Everything a square's status comes from, as it stands now on this computer. */
  function mapData() {
    const c = state.ctl;
    const jobs = c ? c.jobs.map((j) => ({ ...j, statusKey: c.statusOf(j).key })) : [];
    return { jobs, library: state.library?.ok ? state.library.resources : [], reviews: state.reviews ?? {} };
  }
  const unitProgress = (course, unit) => progress(unitGrid({ course, unit, columns: mapColumns(), ...mapData() }).flatMap((r) => r.cells));
  /** A small ring: finished work in the course colour, work in progress lighter. */
  function ring(p, size = 18) {
    if (!p.total || !p.started) return '';
    const r = 7, c = 2 * Math.PI * r;
    const done = (p.done / p.total) * c, started = (p.started / p.total) * c;
    return `<svg class="ring" viewBox="0 0 18 18" width="${size}" height="${size}" role="img" aria-label="${p.done} of ${p.total} finished, ${p.started} started"><circle cx="9" cy="9" r="${r}" class="rbg"/><circle cx="9" cy="9" r="${r}" class="rstart" stroke-dasharray="${started} ${c}"/><circle cx="9" cy="9" r="${r}" class="rdone" stroke-dasharray="${done} ${c}"/></svg>`;
  }
  /** A bar split by status, so what is finished and what is waiting can both be read at a glance. */
  function bar(p) {
    if (!p.total) return '<div class="pbar"></div>';
    const segs = STATUSES.filter((x) => x.key !== 'not-started' && p.by[x.key]).map((x) => `<i class="seg ${x.key}" style="flex:${p.by[x.key]}" title="${p.by[x.key]} ${esc(x.label)}"></i>`).join('');
    return `<div class="pbar" role="img" aria-label="${p.done} of ${p.total} finished, ${p.started} started">${segs}<i class="seg rest" style="flex:${p.total - p.started}"></i></div>`;
  }
  let signature = '';
  /** Forget what the map last drew, so the next refresh redraws it. */
  function forgetMapSignature() { signature = ''; }
  /** Redraw the sidebar rings and the map only when what they show changed. */
  function refreshMap() {
    if (!state.pack || state.mode !== 'ready') return;
    const d = mapData();
    const sig = JSON.stringify([d.jobs.map((j) => [j.ticket.jobId, j.statusKey]), d.library.map((r) => [r.resourceId, r.files.length]), d.reviews, state.hiddenTypes]);
    if (sig === signature) return;
    signature = sig;
    renderTree();
    if (state.tab === 'map' || state.tab === 'today') { const y = $('#main').scrollTop; renderMain(); $('#main').scrollTop = y; }
  }

  function mapView() {
    if (!state.pack) return `<h1 class="page-title">Unit map</h1><div class="notice">${icon('warn')}<span><strong>The course tree couldn't be read.</strong> ${esc(whyNoPack())}</span></div>`;
    const { course, unit } = currentUnit();
    if (!unit) return '<h1 class="page-title">Unit map</h1><p class="lede">No units were found in WorkWork.</p>';
    const data = mapData();
    const cols = mapColumns();
    const dash = courseList(state.pack).map((c) => {
      const p = progress(courseCells({ course: c, columns: cols, ...data }));
      return `<button class="dcard" data-course="${c.slug}" data-act="map-course" data-c="${c.slug}" aria-pressed="${c.slug === course.slug}">
        <span class="dtop">${icon(COURSE_ICON[c.slug], { size: 18, duo: true })}<strong>${esc(c.name)}</strong><span class="muted">${p.done} finished · ${p.started} started</span>${dial(p.done, p.total, `${c.name} finished`)}</span>${bar(p)}</button>`;
    }).join('');
    const units = course.units.filter((u) => u.sections.length).map((u) => `<button class="uchip" data-act="map-unit" data-c="${course.slug}" data-u="${u.number}" aria-pressed="${u.number === unit.number}" title="${esc(u.title)}">${ring(unitProgress(course, u))}<span>U${u.number}</span></button>`).join('');
    const grid = unitGrid({ course, unit, columns: cols, ...data });
    const p = progress(grid.flatMap((r) => r.cells));
    const gaps = missing(grid);
    const head = cols.map((c) => `<th scope="col">${esc(c.label)}</th>`).join('');
    const segOf = (k) => (['approved', 'ready-for-class'].includes(k) ? 'on' : ['generated', 'needs-review', 'filed', 'generating'].includes(k) ? 'part' : ['attention', 'needs-revision'].includes(k) ? 'bad' : '');
    // Reached a stage = at it or past it, in the app's own order (Generated, Needs review, Filed, Approved).
    const RANK = { generating: 0, generated: 1, attention: 1, 'needs-review': 2, 'needs-revision': 2, filed: 3, approved: 4, 'ready-for-class': 4 };
    const cellsAll = grid.flatMap((r) => r.cells), reached = (n) => cellsAll.filter((c) => (RANK[c.key] ?? -1) >= n).length;
    const stages = [['Generated', 1], ['Reviewed', 2], ['Filed', 3], ['Approved', 4]].map(([label, n]) => ({ label, n: reached(n), state: reached(n) ? 'done' : '' }));
    const rows = grid.map((r) => `<tr><th scope="row"><b>${esc(r.code)}</b><span>${esc(r.title)}</span>${segments(r.cells.map((c) => segOf(c.key)), `${r.code} approved`, 'mini')}</th>${r.cells.map((c) => {
      const st = statusInfo(c.key);
      return `<td><button class="mcell ${c.key} ${st.tone}" data-act="map-cell" data-code="${esc(r.code)}" data-type="${esc(c.type)}" data-job="${esc(c.jobId ?? '')}" data-res="${esc(c.resourceId ?? '')}" data-key="${c.key}" title="${esc(`${r.code} ${typeLabel(c.type)}: ${st.label}`)}" aria-label="${esc(`${r.code} ${typeLabel(c.type)}: ${st.label}`)}"><i></i><span>${esc(st.label)}</span></button></td>`;
    }).join('')}</tr>`).join('');
    const show = columns().map((c) => `<label class="chk"><input type="checkbox" data-maptype="${esc(c.type)}" ${state.hiddenTypes.includes(c.type) ? '' : 'checked'} />${esc(c.label)}</label>`).join('');
    const legend = STATUSES.map((x) => `<span class="lg"><i class="seg ${x.key}"></i>${esc(x.label)}</span>`).join('');
    return `<div data-course="${course.slug}"><div class="gal-head"><h1 class="page-title">Unit map</h1>
        <div class="examgo" role="group" aria-label="Build an exam">${EXAM_SCOPES.map((v) => `<button class="btn press" data-act="map-exam" data-v="${v}">${icon('calendar', { size: 16 })}${EXAM_LABEL[v]}</button>`).join('')}</div></div>
      <p class="lede">Where every document stands, from the jobs on this computer, your reviews and File Butler's library. Nothing counts as approved until you approve it.</p>
      <div class="dash">${plannerToday()}${dash}</div>
      <h2 class="sub">${esc(course.name)} · Unit ${unit.number}: ${esc(unit.title)}</h2>
      <div class="uchips" role="group" aria-label="Unit">${units}</div>
      <div class="unitpipe">${pipeline(stages, `Unit ${unit.number} documents`)}</div>
      <div class="mapwrap"><table class="map"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
      <div class="legend">${legend}</div>
      <p class="muted">${p.started} of ${p.total} squares started · ${p.done} finished. A square is "not started" until a job or a filed document exists for it.</p>
      <fieldset class="opt forms"><legend>Columns</legend><div class="checks">${show}</div></fieldset>
      <h2 class="sub">What's missing in this unit</h2>
      ${gaps.length ? `<ul class="gaps">${gaps.map((g) => `<li><b>${esc(g.code)}</b> ${esc(g.title)}<span class="muted"> · no ${g.types.map((t) => esc(typeLabel(t))).join(', ')}</span></li>`).join('')}</ul>` : '<p class="muted">Every square in these columns has been started.</p>'}
      <p class="muted">Today shows what your planned lessons still need in the next two weeks.</p></div>`;
  }

  /** A square was clicked: see it, review it, revise it or make it. */
  function mapCell(b) {
    const { course, unit } = currentUnit();
    const { code, type, job, res, key } = b.dataset;
    const familyId = familyOf(type)?.id;
    if (job && ['generating'].includes(key)) { state.viewJob = job; keep('viewJob', job); $('.tab[data-tab="queue"]').click(); return; }
    if (job && ['attention'].includes(key)) { state.viewJob = job; keep('viewJob', job); $('.tab[data-tab="queue"]').click(); return; }
    if (job && ['generated', 'needs-review', 'needs-revision', 'approved', 'ready-for-class', 'filed'].includes(key)) {
      if (key === 'generated') { state.viewJob = job; keep('viewJob', job); $('.tab[data-tab="queue"]').click(); return; }
      state.reviewJob = job; keep('reviewJob', job); $('.tab[data-tab="review"]').click(); return;
    }
    if (res) { state.revise = { resourceId: res, objectives: [], notes: '', fromJob: null }; $('.tab[data-tab="library"]').click(); return; }
    // Nothing yet: Create, with this section and template already chosen.
    state.sel = { course: course.slug, unit: unit.number }; keep('sel', state.sel);
    state.codes = { ...state.codes, [`${course.slug}:${unit.number}`]: [code] }; keep('codes', state.codes);
    if (familyId) { state.template = familyId; keep('template', familyId); }
    renderTree(); $('.tab[data-tab="create"]').click();
  }

  Object.assign(app, { forgetMapSignature, mapCell, mapData, mapView, refreshMap, ring, unitProgress });
}
