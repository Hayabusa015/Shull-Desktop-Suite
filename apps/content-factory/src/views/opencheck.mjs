/* The check when this window opens (ADR-0029): is Google Drive open on this computer, is anything still waiting to
 * be saved, has every new document reached Google, does every unit have its folders. It starts File Butler, which
 * answers. WorkWork is brought up to date behind it, and Fenix itself when a new version is out. When all is well it
 * closes by itself; what needs a hand stays, with the button that sorts it out. It can be skipped at any moment. Part of the page: main.mjs calls install(app). */

/** Longest it waits for an answer, or for documents still on their way to Google. */
export const LIMIT = 15_000;
const AGAIN = 1500, SEEN = 1100, READ = 3500;

const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const names = (list) => list.slice(0, 4).map((p) => p.split('/').pop()).concat(list.length > 4 ? [`and ${list.length - 4} more`] : []);

/** What the check says, a line each. `state`: ok, note (worth knowing, needs no one), wait (still busy), bad, or todo
 * (with `act`, the button for it). `also`: lines about WorkWork and Fenix itself, or nothing.
 * `late`: the time is up, so whatever hasn't answered by now is said to be so. `library`: 'none' when this PC has no
 * library yet, 'personal' when that one is open. */
export function lines(files, home, { also = [], ...how } = {}) {
  return [...fileLines(files, home, how), ...also.filter(Boolean)];
}
function fileLines(files, home, { late = false, error = '', library = null }) {
  if (files.state === 'updating') return [{ state: 'wait', text: files.title, more: files.text }];
  if (files.state !== 'ready') {
    const busy = ['off', 'starting'].includes(files.state) && !late;
    return [busy ? { state: 'wait', text: 'Starting File Butler…' } : { state: 'bad', text: files.state === 'starting' ? 'File Butler hasn’t answered yet' : files.title, more: files.text, act: ['files-open', ['off', 'closed'].includes(files.state) ? 'Start File Butler' : 'Try again'] }];
  }
  if (library === 'none') return [{ state: 'todo', text: 'Files aren’t set up on this PC yet', more: 'Choose SHULL Science in Google Drive once, and every document you have is on this PC too.', act: ['check-setup', 'Set it up'] }];
  if (library === 'personal') return [{ state: 'todo', text: 'Your personal library is open', more: 'SHULL Science is checked when your teaching library is open.', act: ['check-teaching', 'Open my teaching library'] }];
  if (error) return [{ state: 'bad', text: 'Google Drive couldn’t be checked', more: error }];
  if (!home) return [{ state: late ? 'bad' : 'wait', text: late ? 'File Butler hasn’t answered yet' : 'Looking at Google Drive…' }];
  if (!home.oneHome) return [{ state: 'todo', text: 'Your documents are still in two places', more: 'On this PC, and in SHULL Science in Google Drive. Bring them together once, and every PC opens the same folder.', act: ['check-home', 'Show me'] }];
  const out = [home.open
    ? { state: 'ok', text: 'Google Drive is open' }
    : { state: 'bad', text: 'Google Drive isn’t open on this PC', more: 'Open Google Drive. What you save until then is kept, and goes in by itself.' }];
  if (home.waiting.length) out.push({ state: home.open && !late ? 'wait' : 'bad', text: `${many(home.waiting.length, 'document')} waiting to be saved`, names: names(home.waiting) });
  if (!home.open) return out;
  if (home.uploading.length) out.push({ state: 'wait', text: `${many(home.uploading.length, 'new document')} going up to Google`, names: names(home.uploading) });
  else if (home.uploaded) out.push({ state: 'ok', text: 'Every new document has reached Google' });
  out.push(home.missingFolders.length
    ? { state: 'todo', text: `${many(home.missingFolders.length, 'unit or section folder')} not made yet`, names: names(home.missingFolders), act: ['check-folders', 'Make them'] }
    : { state: 'ok', text: 'Every unit and section has its folder' });
  return out;
}
/** Nothing left for a person to do: documents still going up need no one, once the time is up. */
export const settled = (list, late) => list.every((l) => l.state === 'ok' || l.state === 'note' || (late && l.state === 'wait'));

export function install(app) {
  const { $, esc, icon, state } = app;
  const box = $('#opencheck');
  let error = '', begun = 0, drawn = '';
  const late = () => Date.now() - begun >= LIMIT;
  const now = () => lines(app.filesEngine().status(), state.home, { late: late(), error, library: state.openLibrary, also: [app.filesEngine().status().state === 'ready' && state.updated, state.work] });
  const MARK = { note: () => icon('info', { size: 16 }), ok: () => icon('check', { size: 15 }), wait: () => '<i class="dotwait"></i>', bad: () => icon('warn', { size: 17 }), todo: () => icon('folder', { size: 17 }) };

  function draw() {
    if (!box.open) return;
    const list = now(), done = settled(list, false), noted = list.some((l) => l.state === 'note'), stuck = list.some((l) => l.state === 'bad' || l.state === 'todo');
    const html = `<h2>${done ? (noted ? 'Your files are in place' : 'Everything is in place') : stuck ? 'This needs a look' : 'Checking your files'}</h2>
      <ul aria-live="polite">${list.map((l) => `<li data-state="${l.state}"><span class="cmark">${MARK[l.state]()}</span><div><strong>${esc(l.text)}</strong>${l.more ? `<p>${esc(l.more)}</p>` : ''}${l.names ? `<p>${l.names.map(esc).join('<br>')}</p>` : ''}
        ${l.act ? `<button type="button" class="btn primary press" data-act="${l.act[0]}">${esc(l.act[1])}</button>` : ''}</div></li>`).join('')}</ul>
      <button type="button" class="btn press" data-act="check-close">${stuck || done ? 'Continue' : 'Skip'}</button>`;
    if (html === drawn) return;
    drawn = html;
    box.innerHTML = html;
  }

  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Ask until all is well or the check is closed. */
  async function watch() {
    while (box.open) {
      if (app.filesEngine().status().state === 'ready') error = await app.checkHome();
      draw();
      if (settled(now(), late())) { await pause(now().some((l) => l.state === 'note') ? READ : SEEN); box.close(); return; }
      await pause(late() ? AGAIN * 2 : AGAIN);
    }
  }

  /** When the window opens: start File Butler and check. Nothing shows on a computer without it; This computer says that. */
  async function openCheck() {
    if (!state.sys || !state.desktop?.childProcess?.spawn) return;
    const files = app.filesEngine(), usable = await files.here();
    // One that is too old or too new for this window says so here, and the check goes on once that is put right.
    if (!usable) { await files.open(); if (files.status().state === 'missing') return; }
    if (box.open) return;
    begun = Date.now(); error = ''; drawn = '';
    // Connect immediately. Only the native dialog must wait for the wings to land or be skipped.
    const stop = files.onStatus((s) => { if (s.state === 'starting') begun = Date.now(); draw(); });
    try {
      const show = Promise.resolve(window.fenixOpeningDone).then(() => {
        if (!document.querySelector('dialog[open]')) box.showModal();
        draw();
      });
      await Promise.all([show, usable && files.open()]);
      await watch();
    } finally { stop(); }
  }

  async function checkAct(act) {
    if (act === 'check-close') box.close();
    else if (act === 'check-home') { box.close(); app.show('onehome'); }
    else if (act === 'check-setup') { box.close(); app.show('files'); }
    else if (act === 'check-teaching') {
      try { await app.openTeaching(); error = ''; } catch (e) { error = String(e?.message ?? e); }
      draw();
    }
    else if (act === 'check-folders') {
      try { await app.askFiles('home_make_folders'); await app.checkHome(); } catch (e) { error = String(e?.message ?? e); }
      draw();
    } else return false;
    return true;
  }
  box.addEventListener('click', (e) => { if (e.target === box) box.close(); });
  Object.assign(app, { openCheck, checkAct, drawCheck: draw });
}
