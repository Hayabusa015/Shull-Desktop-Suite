/* Laboratory Graphite interaction pieces (Matt's Interaction and Motion brief, 2026-12-07).
 * Markup only; the look and every timing live in packages/design-system/laboratory-graphite.css.
 * Rule: a percentage is shown only when something real was counted. Work with no measurable progress
 * gets an indeterminate bar, never an invented number. */

import { MODELS, modelEntry } from '../content/catalog.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const PHASES = ['idle', 'queued', 'processing', 'validating', 'completed', 'failed'];

/** A job's status key (runner.mjs jobStatus) as a submission phase, with the words to show. */
export function jobPhase(key) {
  switch (key) {
    case 'queued': case 'not-started': return { phase: 'queued', label: 'Queued' };
    case 'generating': return { phase: 'processing', label: 'Generating' };
    case 'generated': return { phase: 'validating', label: 'File Butler is checking' };
    case 'file-requested': return { phase: 'validating', label: 'Waiting for File Butler' };
    case 'filing': return { phase: 'validating', label: 'Filing' };
    case 'needs-review': return { phase: 'completed', label: 'Ready for review' };
    case 'filed': return { phase: 'completed', label: 'Filed' };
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
export function submitButton({ phase = 'idle', label, act, icon = '', reason = '', retryAct = '', retryLabel = 'Try again', attrs = '' }) {
  const busy = ['queued', 'processing', 'validating'].includes(phase);
  const inner = phase === 'completed' ? `${CHECK}${esc(label)}` : phase === 'failed' ? `${WARN}${esc(label)}` : `${busy ? '' : icon}${esc(label)}`;
  const btn = `<button type="button" class="btn primary press submit sweep" data-phase="${phase}" data-act="${busy || phase === 'completed' ? '' : esc(phase === 'failed' && retryAct ? retryAct : act)}"
    ${busy ? 'aria-busy="true" aria-disabled="true"' : ''} ${attrs}><span class="submit-label">${inner}</span>${busy ? '<span class="submit-ind" aria-hidden="true"></span>' : ''}</button>`;
  if (phase !== 'failed' || !reason) return btn;
  return `<span class="submit-wrap">${btn}<span class="submit-reason" role="alert">${WARN}<span>${esc(reason)}${retryAct ? ` <button type="button" class="btn press edge" data-act="${esc(retryAct)}">${esc(retryLabel)}</button>` : ''}</span></span></span>`;
}

/** Satin bar for a counted fraction. */
export function satinBar(done, total, label) {
  const pct = total ? Math.round((100 * Math.min(done, total)) / total) : 0;
  return `<div class="pbar" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${Math.min(done, total)}"><i style="width:${pct}%"></i></div>`;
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
  const order = ['Queued', 'Generating', 'Checking', 'Review', 'Filing', 'Filed'];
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

/** Milestone track (vertical). Each step: {label, state: 'done'|'now'|''}. */
export function milestones(steps, label) {
  return `<ol class="mtrack" aria-label="${esc(label)}">${steps.map((s) => `<li class="${s.state ?? ''}"${s.state === 'now' ? ' aria-current="step"' : ''}><b aria-hidden="true">${s.state === 'done' ? CHECK : ''}</b><span>${esc(s.label)}</span></li>`).join('')}</ol>`;
}

/** Skeleton placeholders. */
export const skeleton = (lines = 3) => `<div aria-hidden="true">${Array.from({ length: lines }, (_, i) => `<span class="skel line${i === lines - 1 ? ' short' : ''}"></span>`).join('')}</div>`;

/** The logo loader: the orbit turns and the waveform draws while real loading is under way. */
export const loader = (text) => `<div class="lg-loader" role="status"><svg viewBox="0 0 256 256" aria-hidden="true">
  <g class="orbit"><circle class="ring" cx="128" cy="128" r="88"/><circle class="node" cx="189" cy="65" r="12"/><circle class="node" cx="67" cy="191" r="12"/></g>
  <path class="wave" d="M16 134 H74 L94 94 L116 178 L140 54 L164 178 L186 94 L206 134 H240"/></svg><span>${esc(text)}</span></div>`;

/** The fluid-fill button (adapted from Uiverse.io, adamgiebl; see laboratory-graphite.css). */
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
 * The Claude model picker (catalog MODELS). `attrs` says which job or setting it changes. A model no longer in the
 * list still shows, by its own name, so a job made with it doesn't quietly change.
 */
export function modelSelect(current, { attrs = 'data-model-pick', label = 'Claude model', words = 'Model' } = {}) {
  const cur = current ?? '';
  const list = MODELS.some((m) => m.id === cur) ? MODELS : [...MODELS, modelEntry(cur)];
  const opts = list.map((m) => `<option value="${esc(m.id)}"${m.id === cur ? ' selected' : ''}>${esc(m.label)}</option>`).join('');
  return `<label class="modelpick" title="${esc(modelEntry(cur).note)}"><span>${esc(words)}</span><select ${attrs} aria-label="${esc(label)}">${opts}</select></label>`;
}
