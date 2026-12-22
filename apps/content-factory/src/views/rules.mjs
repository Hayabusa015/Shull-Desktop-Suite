/* Rules tab: what Content Factory read from WorkWork.
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { APP } from '../core/name.mjs';
import { courseList } from '../core/workwork.mjs';
import { standingNotes } from '../create/standing.mjs';
import { typeLabel } from '../create/pick.mjs';
import { templateSource } from '../content/templates.mjs';

export function install(app) {
  const { esc, icon, state } = app;

  function rulesView() {
    const p = state.pack;
    if (!p) return `<h1 class="page-title">Rules</h1><p class="lede">${esc(state.packError ?? 'WorkWork is not set up yet.')}</p>`;
    const unmapped = courseList(p).filter((c) => c.unmappedCodes.length);
    return `<h1 class="page-title">Rules</h1>
      <p class="lede">Everything ${APP} knows about courses and names is read from your WorkWork folder each time it opens. Nothing is copied.</p>
      <div class="grid2"><div class="card"><dl class="kv">
        <dt>Folder</dt><dd class="mono">${esc(p.origin.dir)}</dd>
        <dt>Commit</dt><dd class="mono">${esc(p.commit.slice(0, 12))}</dd>
        <dt>Committed</dt><dd>${esc(new Date(p.committedAt).toLocaleString())}</dd>
        <dt>Local changes</dt><dd>${p.origin.localChanges ? 'Yes: files changed in the folder, not committed' : 'None'}</dd>
        <dt>Courses</dt><dd>${courseList(p).map((c) => `${esc(c.name)}: ${c.units.length} units, ${c.units.reduce((n, u) => n + u.sections.length, 0)} sections`).join('<br>')}</dd>
      </dl></div>
      <div class="card"><strong>Document types</strong> <span class="det">(standards/NAMING.md)</span><div class="types">${p.types.map((t) => `<span>${esc(t.replace(/_/g, ' '))}</span>`).join('')}</div>
        ${templateRules()}</div></div>
      ${standingCard(p)}
      ${unmapped.length ? `<div class="notice" style="margin-top:14px">${icon('info')}<span><strong>Codes in DECISIONS.md that aren't in any unit:</strong> ${unmapped.map((c) => `${esc(c.name)} ${c.unmappedCodes.map(esc).join(', ')}`).join('; ')}. Nothing is built against them.</span></div>` : ''}`;
  }

  /** Matt's own notes that go on every new document of a type, each with a way to widen or remove it. */
  function standingCard(p) {
    const list = standingNotes(state.settings), name = (key) => courseList(p).find((c) => c.key === key)?.name ?? key;
    return `<h2 class="sub">Your standing notes</h2><div class="card">${list.length ? `<ul class="standing">${list.map((n) => `<li><div><strong>${esc(typeLabel(n.type))} · ${esc(n.course ? name(n.course) : 'All courses')}</strong><p>${esc(n.text)}</p></div>
        <div class="decrow">${n.course ? `<button class="btn press" data-act="standing-all" data-id="${esc(n.id)}">Use in all courses</button>` : ''}<button class="btn press" data-act="standing-remove" data-id="${esc(n.id)}">Remove</button></div></li>`).join('')}</ul>`
      : '<p class="muted" style="margin:0">None yet. In Review, write a note and press "Use this note on every new…". It then goes into the prompt of each new document of that type.</p>'}</div>`;
  }

  /** Where the list of templates that can make a job comes from, and anything in WorkWork's list that wasn't used. */
  function templateRules() {
    const { source, problems } = templateSource();
    const from = source === 'workwork' ? 'WorkWork (templates/content-factory.json)' : `${APP}'s built-in list`;
    return `<p class="det" style="margin-top:10px">Templates that can make a job: ${esc(from)}</p>${problems.length ? `<div class="notice" style="margin-top:8px">${icon('info')}<span>${problems.map(esc).join('<br>')}</span></div>` : ''}`;
  }

  Object.assign(app, { rulesView });
}
