/* Rules tab: what Content Factory read from WorkWork.
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { courseList } from '../core/workwork.mjs';
import { templateSource } from '../content/templates.mjs';

export function install(app) {
  const { esc, icon, state } = app;

  function rulesView() {
    const p = state.pack;
    if (!p) return `<h1 class="page-title">Rules</h1><p class="lede">${esc(state.packError ?? 'WorkWork is not set up yet.')}</p>`;
    const unmapped = courseList(p).filter((c) => c.unmappedCodes.length);
    return `<h1 class="page-title">Rules</h1>
      <p class="lede">Everything Content Factory knows about courses and names is read from your WorkWork folder each time it opens. Nothing is copied.</p>
      <div class="grid2"><div class="card"><dl class="kv">
        <dt>Folder</dt><dd class="mono">${esc(p.origin.dir)}</dd>
        <dt>Commit</dt><dd class="mono">${esc(p.commit.slice(0, 12))}</dd>
        <dt>Committed</dt><dd>${esc(new Date(p.committedAt).toLocaleString())}</dd>
        <dt>Local changes</dt><dd>${p.origin.localChanges ? 'Yes: files changed in the folder, not committed' : 'None'}</dd>
        <dt>Courses</dt><dd>${courseList(p).map((c) => `${esc(c.name)}: ${c.units.length} units, ${c.units.reduce((n, u) => n + u.sections.length, 0)} sections`).join('<br>')}</dd>
      </dl></div>
      <div class="card"><strong>Document types</strong> <span class="det">(standards/NAMING.md)</span><div class="types">${p.types.map((t) => `<span>${esc(t.replace(/_/g, ' '))}</span>`).join('')}</div>
        ${templateRules()}</div></div>
      ${unmapped.length ? `<div class="notice" style="margin-top:14px">${icon('info')}<span><strong>Codes in DECISIONS.md that aren't in any unit:</strong> ${unmapped.map((c) => `${esc(c.name)} ${c.unmappedCodes.map(esc).join(', ')}`).join('; ')}. Nothing is built against them.</span></div>` : ''}`;
  }

  /** Where the list of templates that can make a job comes from, and anything in WorkWork's list that wasn't used. */
  function templateRules() {
    const { source, problems } = templateSource();
    const from = source === 'workwork' ? 'WorkWork (templates/content-factory.json)' : 'Content Factory\'s built-in list';
    return `<p class="det" style="margin-top:10px">Templates that can make a job: ${esc(from)}</p>${problems.length ? `<div class="notice" style="margin-top:8px">${icon('info')}<span>${problems.map(esc).join('<br>')}</span></div>` : ''}`;
  }

  Object.assign(app, { rulesView });
}
