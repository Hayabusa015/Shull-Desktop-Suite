/* The limits at the foot of the menu: how much of the 5-hour window and of the week Claude and Codex have left.
 * Read when the window opens, now and then while it is on screen, after a job, and on a press (run/limits.mjs).
 * Part of the page: main.mjs calls install(app). */
import { askClaude, askCodex, tellsUsage } from '../run/limits.mjs';

const MINUTE = 60000;
export const WHO = [['claude', 'Claude'], ['codex', 'Codex']];
const WINDOWS = [['five', '5 hours', '5 hr'], ['week', 'Week', 'Week']];

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** When a window starts over, short enough for the menu: a time within a day, else the day. */
export const shortReset = (t, now = Date.now()) => (!t ? '' : t - now < 864e5 ? clock(t).replace(/\s?[AP]M$/i, '') : new Date(t).toLocaleDateString([], { weekday: 'short' }));
const longReset = (t, now) => (new Date(t).toDateString() === new Date(now).toDateString() ? clock(t) : `${new Date(t).toLocaleDateString([], { weekday: 'long' })} at ${clock(t)}`);

/** The card, from {claude: {five, week, at}, codex: …}: a bar for each window, full when nothing is used and
 * draining as it is. '' when nothing is known. */
export function limitsHtml(limits, { now = Date.now(), busy = false } = {}) {
  const groups = WHO.filter(([id]) => limits[id]).map(([id, name]) => {
    const bars = WINDOWS.map(([w, label, short]) => {
      const x = limits[id][w];
      if (!x) return `<span class="lim none" title="${name}, ${label}: not known"><span class="limbar"></span><b>–</b><span>${short}</span></span>`;
      // Once its time has passed a window has started over; how much is used since isn't known until the next look.
      const over = x.resets && x.resets <= now, left = over ? 100 : Math.min(100, Math.max(0, 100 - Math.round(x.used)));
      const say = over ? `${name}, ${label}: started over at ${clock(x.resets)}` : `${name}, ${label}: ${left}% left${x.resets ? `, starts over ${longReset(x.resets, now)}` : ''}`;
      return `<span class="lim" data-level="${left <= 10 ? 'low' : left <= 25 ? 'warn' : 'ok'}" title="${say}"><span class="sr-only">${say}</span><span class="limbar" aria-hidden="true"><i style="height:${left}%"></i></span><b aria-hidden="true">${left}%</b><span aria-hidden="true">${short}</span><em aria-hidden="true">${over ? '' : shortReset(x.resets, now)}</em></span>`;
    }).join('');
    return `<span class="limgroup" data-who="${id}"><span class="limwho">${name}</span>${bars}</span>`;
  });
  return groups.length ? `<span class="limhead">${busy ? 'Checking…' : 'Usage left'}</span>${groups.join('')}` : '';
}

export function install(app) {
  const { state, $ } = app;
  const limits = {};
  let looked = 0, looking = false, wasBusy = false;
  const card = $('#limits');

  function draw() {
    const html = limitsHtml(limits, { busy: looking });
    card.hidden = !html;
    if (card.innerHTML !== html) card.innerHTML = html;
    const at = Math.min(...Object.values(limits).map((l) => l.at));
    card.title = html ? `As of ${clock(at)}. Press to check again.` : '';
  }

  /** Look now. A figure that can't be read this time keeps the last one for an hour, then goes. */
  async function look() {
    const c = state.checks;
    if (looking || !c || !state.sys || !state.desktop?.childProcess?.spawn) return;
    looking = true; looked = Date.now(); draw();
    const ask = {
      claude: c.claude?.ok && tellsUsage(c.claude.version) ? () => askClaude(state.sys, c.claude.path) : null,
      codex: c.codex?.ok ? () => askCodex((...a) => state.desktop.childProcess.spawn(...a)) : null,
    };
    await Promise.all(WHO.map(async ([id]) => {
      const l = ask[id] ? await ask[id]().catch(() => null) : null;
      if (l) limits[id] = { ...l, at: Date.now() };
      else if (!ask[id] || Date.now() - (limits[id]?.at ?? 0) > 60 * MINUTE) delete limits[id];
      draw();
    }));
    looking = false; draw();
  }

  /** Every so often: sooner while a job runs, and at once when one has ended. */
  function tick() {
    const busy = !!state.ctl?.busy, ended = wasBusy && !busy;
    wasBusy = busy;
    if (document.hidden) return;
    draw();
    const over = Object.values(limits).some((l) => [l.five, l.week].some((w) => w?.resets > l.at && w.resets < Date.now() - MINUTE));
    if (ended || (over && Date.now() - looked > 2 * MINUTE) || Date.now() - looked > (busy ? 5 : 10) * MINUTE) look();
  }
  card.addEventListener('click', () => look());
  addEventListener('focus', () => { if (looked && Date.now() - looked > 10 * MINUTE) look(); });
  setInterval(tick, MINUTE / 2);
  app.lookAtLimits = look;
}
