/* A sheet drawn on the screen: the pages create/pageplan.mjs lays out, looking like his printed worksheets. Every
 * length is a share of the page's width (app.css .pp), so one drawing serves a card and the maker. Pure HTML. */
import { KINDS, layout } from './pageplan.mjs';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Words as they print, with the builders' _{…}, _x and ^{…}, ^2 set low and high. */
const rich = (v) => esc(v).replace(/_\{([^}]*)\}|(?<=\p{L})_([A-Za-z0-9])/gu, (_, a, b) => `<sub>${a ?? b}</sub>`).replace(/\^\{([^}]*)\}|\^(\d)/g, (_, a, b) => `<sup>${a ?? b}</sup>`).replace(/\n/g, '<br>');
const bar = (w, unit = 'cqw') => `<i class="pp-bar" style="width:${w}${unit}"></i>`;
const bars = (...w) => w.map((x) => bar(x, '%')).join('');
const text = (x, wide = 'cqw') => (x.t ? `<span>${rich(x.t)}</span>` : x.bar ? bar(x.bar === true ? 62 : x.bar, x.bar === true ? '%' : wide) : '');
const label = (t) => `<b class="pp-l">${rich(t)}</b>`;
const list = (items) => items.map((x) => `<div class="pp-li"><span>•</span>${text(x)}</div>`).join('');
const cells = (row) => row.cells.map((c) => `<span>${text(c)}</span>`).join('');
const DRAW = {
  remember: (p) => `${label('REMEMBER')}<div>${p.text ? rich(p.text) : bars(96, 58)}</div>${list(p.items)}`,
  recall: (p) => `${label('BEFORE YOU START — YOU ALREADY KNOW THIS')}${list(p.items)}`,
  equations: (p) => `${label('EQUATIONS YOU MAY USE')}<div class="pp-eq" style="grid-template-columns:repeat(${p.cols},minmax(0,1fr))">${p.items.map((e) => `<div><b class="pp-n">${rich(e.note)}</b>${e.t ? `<b>${rich(e.t)}</b>` : bar(e.bar)}</div>`).join('')}</div>`,
  directions: (p) => `${label('DIRECTIONS')}<div>${p.text ? rich(p.text) : bars(88)}</div>`,
  questions: (q) => `<div class="pp-q1"><b>${q.n}.</b><b class="pp-n">${rich(q.tier)}</b></div><div>${q.text ? rich(q.text) : bars(94, 52)}</div>${q.parts.map((a) => `<div class="pp-part">${rich(a)}</div>`).join('')}${'<div class="pp-rule"></div>'.repeat(q.rules)}${
    q.work ? `<div class="pp-work" style="height:${q.work}cqw">SHOW WORK HERE<span>${rich(q.answer)}</span></div>` : q.answer ? `<div class="pp-ans">${rich(q.answer)}</div>` : ''}`,
  mc: (q) => `<div class="pp-li"><b>${q.n}.</b>${text(q)}</div><div class="pp-opts">${['A', 'B', 'C', 'D'].map((l, i) => `<div class="pp-li"><b>${l}.</b>${bar(14 + ((i * 7) % 11))}</div>`).join('')}</div>`,
  title: (p) => `${label(p.label)}${p.lead ? `<div>${rich(p.lead)}</div>` : ''}`,
  thead: cells, trow: cells,
  match: (p) => `${label(p.label)}<div>${rich(p.text)}</div>${p.rows.map((r) => `<div class="pp-m"><u></u><span>${r.term ? rich(r.term) : bar(r.tb)}</span><b class="pp-n">${r.l}</b><span>${r.desc ? rich(r.desc) : bar(r.db)}</span></div>`).join('')}`,
  order: (p) => `${label(p.label)}<div>${rich(p.text)}</div>${p.items.map((x) => `<div class="pp-o"><u></u>${text(x)}</div>`).join('')}`,
  label: (p) => `<div class="pp-fig">${label(p.label)}<div>${rich(p.text)}</div><em>${rich(p.note)}</em></div><div class="pp-labels">${label('LABEL')}${Array.from({ length: p.n }, (_, i) => `<div><b>${i + 1}</b><u></u></div>`).join('')}</div>`,
  picture: (p) => `${label(p.label)}<em>${rich(p.note)}</em>`,
  blanks: (p) => `${label(p.label)}${p.rows.map((r) => `<div class="pp-b">${r.map((c) => (c.f ? `<span>${text(c)}</span><u style="flex:${Number(c.f) || 1}"></u>` : `<span>${text(c)}</span>`)).join('')}</div>`).join('')}`,
  lines: (p) => `${label(p.label)}${p.items.map((x) => `<div>${x.t ? rich(x.t) : bars(70)}</div>${'<div class="pp-rule wide"></div>'.repeat(p.each)}`).join('')}`,
};
const part = (p) => `<div class="pp-p pp-${p.is}${p.geo ? ' geo' : ''}" style="min-height:${p.h}cqw${p.cols && p.cells ? `;grid-template-columns:${p.cols}` : ''}">${DRAW[p.is](p)}</div>`;

/**
 * The pages as HTML, in the course's colours.
 * @param {object} t a template or a page to start from ({course, blocks})
 * @param {{words?: object, head?: {code, title, unit}, sel?: string, press?: string, only?: number}} [o]
 *   `press`: the data-act each piece on the page has (the maker's); `only`: just the first pages, for a card
 */
export function paper(t, { words = {}, head = null, sel = null, press = '', only = Infinity } = {}) {
  const { pages, points } = layout(t, words), course = t.course.charAt(0).toUpperCase() + t.course.slice(1);
  const code = head?.code ? `U${String(head.unit).padStart(2, '0')} / S${head.code}` : 'UNIT / SECTION';
  return pages.slice(0, only).map((p) => `<div class="pp" data-course="${t.course}"${press ? '' : ' aria-hidden="true"'}><div class="pp-in ${p.n % 2 ? 'odd' : 'even'}">
    ${p.n === 1 ? `<div class="pp-head"><div class="pp-h1"><div><b class="pp-n"><span>${esc(code)}</span> ${esc(course.toUpperCase())} · PRACTICE SET</b><strong>${rich(head?.title || 'The title goes here')}</strong></div>
      <small><b>Mr. Shull</b> · High School ${esc(course)}<br>James A. Garfield Local Schools</small></div><div class="pp-name"><span>NAME</span><span>DATE</span><span>PERIOD</span><span>SCORE</span><b>/ ${points}</b></div></div>` : ''}
    <div class="pp-body">${p.groups.map((g) => `<div class="pp-g${g.id === sel ? ' sel' : ''}">${g.parts.map(part).join('')}${press ? `<button type="button" data-act="${press}" data-id="${esc(g.id)}" data-page="${p.n}" aria-label="Change ${esc(KINDS[g.kind].name)}" aria-pressed="${g.id === sel}"></button>` : ''}</div>`).join('')}</div>
    <div class="pp-foot"><span>SHULL SCIENCE</span><span>${p.n} of ${pages.length}</span></div></div></div>`).join('');
}
