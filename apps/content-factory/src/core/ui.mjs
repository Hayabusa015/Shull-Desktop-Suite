/* Laboratory Graphite interaction pieces (Matt's Interaction and Motion brief, 2026-12-07).
 * Markup only; the look and every timing live in packages/design-system/suite-look.css.
 * Rule: a percentage is shown only when something real was counted. Work with no measurable progress
 * gets an indeterminate bar, never an invented number. */

import { MODELS, modelEntry } from '../content/catalog.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** A job's status key (runner.mjs jobStatus) as a submission phase, with the words to show. */
export function jobPhase(key) {
  switch (key) {
    case 'queued': case 'not-started': return { phase: 'queued', label: 'Queued' };
    case 'generating': return { phase: 'processing', label: 'Generating' };
    case 'generated': return { phase: 'validating', label: 'Nest is checking' };
    case 'file-requested': return { phase: 'validating', label: 'Waiting for Nest' };
    case 'filing': return { phase: 'validating', label: 'Saving' };
    case 'needs-review': return { phase: 'completed', label: 'Ready for review' };
    case 'filed': return { phase: 'completed', label: 'Saved' };
    case 'cancelled': return { phase: 'idle', label: 'Cancelled' };
    case 'failed': case 'mismatch': case 'rejected': case 'filing-failed': case 'partly-filed': case 'interrupted':
      return { phase: 'failed', label: 'Needs attention' };
    default: return { phase: 'validating', label: 'Checking' };
  }
}

const CHECK = '<svg class="submit-check" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const WARN = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8l6.6 11.7H1.4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6.3v3.4M8 11.6v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

/**
 * The stateful submission button.
 * @param {{phase: string, label: string, act: string, icon?: string, reason?: string, retryAct?: string, retryLabel?: string, attrs?: string}} o
 *   idle: a primary button that runs `act`; queued/processing/validating: busy, an indeterminate bar, not clickable;
 *   completed: a drawn check and the label; failed: the label, the reason beneath and a Retry that runs `retryAct`.
 */
export function submitButton({ phase = 'idle', label, act, icon = '', reason = '', retryAct = '', retryLabel = 'Try again', attrs = '', ignite = false, generating = false }) {
  const busy = ['queued', 'processing', 'validating'].includes(phase);
  const inner = phase === 'completed' ? `${CHECK}${esc(label)}` : phase === 'failed' ? `${WARN}${esc(label)}` : `${busy ? '' : icon}${esc(label)}`;
  const btn = `<button type="button" class="btn primary press submit sweep${ignite && phase === 'idle' ? ' fx-ignite' : ''}" data-phase="${phase}" data-act="${busy || phase === 'completed' ? '' : esc(phase === 'failed' && retryAct ? retryAct : act)}"
    ${busy ? 'aria-busy="true" aria-disabled="true"' : ''} ${attrs}>${busy && generating ? '<span class="fx-busy-title">Generating…</span>' : ''}<span class="submit-label">${inner}</span>${busy ? '<span class="submit-ind" aria-hidden="true"></span>' : ''}</button>`;
  if (phase !== 'failed' || !reason) return btn;
  return `<span class="submit-wrap">${btn}<span class="submit-reason" role="alert">${WARN}<span>${esc(reason)}${retryAct ? ` <button type="button" class="btn press edge" data-act="${esc(retryAct)}">${esc(retryLabel)}</button>` : ''}</span></span></span>`;
}

/** Indeterminate bar: work is under way and nothing can be counted. */
export const indeterminate = (label) => `<div class="pind" role="progressbar" aria-label="${esc(label)}" aria-busy="true"></div>`;

/** Segmented bar: one segment per deliverable. `states` holds 'on' | 'part' | 'bad' | ''. */
export function segments(states, label, cls = '') {
  const on = states.filter((s) => s === 'on').length;
  return `<div class="pseg ${cls}" role="img" aria-label="${esc(label)}: ${on} of ${states.length}">${states.map((s) => `<i class="${s}"></i>`).join('')}</div>`;
}

/** Pipeline of stages. Each stage: {label, n?, state: 'done'|'now'|'fail'|''}. */
export function pipeline(stages, label) {
  return `<ol class="pipe" aria-label="${esc(label)}">${stages.map((s) => `<li class="${s.state ?? ''}"${s.state === 'now' || s.state === 'fail' ? ' aria-current="step"' : ''}><b aria-hidden="true"></b><span>${esc(s.label)}${s.n != null ? ` <span class="n">${s.n}</span>` : ''}</span></li>`).join('')}</ol>`;
}

/** Stages of one job, in the app's real order, from its status key. */
export function jobStages(key) {
  const order = ['Queued', 'Generating', 'Checking', 'Review', 'Saving', 'Saved'];
  const at = { 'not-started': 0, queued: 0, generating: 1, generated: 2, 'file-requested': 4, filing: 4, 'needs-review': 3, filed: 5,
    interrupted: 1, failed: 1, cancelled: 1, 'waiting-pictures': 1, mismatch: 2, rejected: 2, 'filing-failed': 4, 'partly-filed': 4 }[key] ?? 2;
  const bad = ['interrupted', 'failed', 'mismatch', 'rejected', 'filing-failed', 'partly-filed'].includes(key);
  if (key === 'file-requested') order[4] = 'Requested';
  const final = key === 'filed';
  return order.map((label, i) => ({ label, state: i < at || (final && i === at) ? 'done' : i === at ? (bad ? 'fail' : key === 'cancelled' ? '' : 'now') : '' }));
}

/** Circular dial for a counted fraction. */
export function dial(done, total, label) {
  const r = 18, c = 2 * Math.PI * r, f = total ? Math.min(done, total) / total : 0;
  return `<svg class="dial" viewBox="0 0 44 44" role="img" aria-label="${esc(label)}: ${done} of ${total}"><circle class="track" cx="22" cy="22" r="${r}"/><circle class="val" cx="22" cy="22" r="${r}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - f)).toFixed(2)}"/><text x="22" y="26" text-anchor="middle">${done}</text></svg>`;
}

/** The logo, breathing while real loading is under way. */
export const loader = (text) => `<div class="lg-loader" role="status"><img src="logo.png" alt="" width="56" height="56"><span>${esc(text)}</span></div>`;

/** The fluid-fill button (adapted from Uiverse.io, adamgiebl; see suite-look.css). */
export const fillButton = (inner, attrs = '') => `<button type="button" class="btn fill press" ${attrs}>${inner}<span class="btn-fill" aria-hidden="true"></span></button>`;

/** Ripple on `.btn.ripple`: one ring from where it was pressed. */
export function installRipple(root = document) {
  root.addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('.btn.ripple');
    if (!b || b.disabled) return;
    const r = b.getBoundingClientRect(), size = Math.max(r.width, r.height) * 2;
    const s = document.createElement('span');
    s.className = 'rip';
    s.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
    b.append(s);
    s.addEventListener('animationend', () => s.remove(), { once: true });
  });
}

/** The same two choices appear on Create, Settings, Queue and the phone. */
export function providerTabs(provider, jobId = '') {
  const mark = {
    claude: '<path d="M12 2v20M2 12h20M5 5l14 14M5 19 19 5M8 3l8 18M3 8l18 8M3 16l18-8M8 21l8-18"/>',
    codex: '<path d="M8 8l4 4-4 4m6 0h3M7 20a5 5 0 0 1-2-9.6A7 7 0 0 1 18.7 9 5.6 5.6 0 0 1 17 20Z"/>'
  };
  return `<span class="creator-switch" role="group" aria-label="Document creator">${['claude', 'codex'].map(id =>
    `<button type="button" data-creator="${id}" data-job="${esc(jobId)}" aria-pressed="${id === (provider === 'codex' ? 'codex' : 'claude')}"><svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${mark[id]}</svg>${id === 'codex' ? 'Codex' : 'Claude'}<i aria-hidden="true"></i></button>`
  ).join('')}</span>`;
}

/**
 * The Claude model picker (catalog MODELS). `attrs` says which job or setting it changes. A model that isn't in the
 * list still shows, by its own name, so a job made with it doesn't quietly change.
 */
export function modelSelect(current, { attrs = 'data-model-pick', label = 'Claude model', words = 'Model' } = {}) {
  const cur = current || 'opus';
  const list = MODELS.some((m) => m.id === cur) ? MODELS : [...MODELS, modelEntry(cur)];
  const opts = list.map((m) => `<option value="${esc(m.id)}"${m.id === cur ? ' selected' : ''}>${MODELS.includes(m) ? 'Newest ' : ''}${esc(m.label)}</option>`).join('');
  return `<label class="modelpick" title="${esc(modelEntry(cur).note)}"><span>${esc(words)}</span><select ${attrs} aria-label="${esc(label)}">${opts}</select></label>`;
}

/**
 * Draw `el` again without the keyboard losing its place: the button that had it, known by its data, has it again.
 * @param {() => Element|void} draw returns the element that stands there now, when it is another one
 */
export function keepFocus(el, draw) {
  const had = document.activeElement, sign = (x) => x.tagName + JSON.stringify(x.dataset), sig = had !== el && el.contains(had) ? sign(had) : null;
  const now = draw() ?? el;
  if (sig) [...now.querySelectorAll(had.tagName)].find((x) => sign(x) === sig)?.focus({ preventScroll: true });
}

/** Put text on the clipboard. A page inside another window can be refused that; the older way needs only the press. */
export async function copyText(text) {
  try { return await navigator.clipboard.writeText(text); } catch { /* refused */ }
  const box = Object.assign(document.createElement('textarea'), { value: text, readOnly: true }), had = document.activeElement;
  box.style.cssText = 'position:fixed;top:0;opacity:0';
  document.body.append(box);
  box.select();
  const copied = document.execCommand('copy');
  box.remove();
  had?.focus?.();
  if (!copied) throw new Error("Couldn't copy.");
}
