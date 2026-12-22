/* Files tab: File Butler's own screens, inside this window (docs/architecture/ONE_APP_PLAN.md, stage 1). They are a
 * page of their own (files/, built from apps/file-butler) in a frame that stays put while the rest of this page is
 * redrawn, and everything they ask goes through src/files/engine.mjs to the File Butler running on this computer.
 * Part of the page: main.mjs calls install(app). */
import { makeEngine } from '../files/engine.mjs';
import { findFileButler } from '../core/setup.mjs';

const PAGE = 'files/index.html';

export function install(app) {
  const { $, esc, icon, state } = app;
  let engine = null, frame = null, line = null, was = 'off';
  /** Temp folders this window made for dropped files. Nothing else is ever cleared away. */
  const kept = new Set();

  function theEngine() {
    if (engine) return engine;
    engine = makeEngine({
      sys: state.sys,
      spawn: (program, args) => state.desktop.childProcess.spawn(program, args),
      dataDir: async () => (await findFileButler(state.sys)).dir ?? null,
    });
    engine.onEvent((event, payload) => line?.postMessage({ event, payload }));
    engine.onStatus((s) => {
      // The screens start afresh with a File Butler that came back: what they show may have changed meanwhile.
      if (s.state === 'ready' && frame && was !== 'ready') { line = null; frame.src = PAGE; }
      if (s.state !== 'ready') filesTold({ waiting: 0 });
      was = s.state;
      draw();
      app.renderStatus();
    });
    return engine;
  }

  /** Files dropped on the screens: the browser gives their contents, never where they are, and File Butler imports from a folder. */
  async function keepDropped({ files }) {
    const { sys, desktop } = state;
    const folder = sys.join(await desktop.os.tmpdir(), `shull-dropped-${crypto.randomUUID()}`);
    kept.add(folder);
    try {
      const top = new Set();
      for (const { path, file } of files) {
        const parts = path.split('/');
        if (parts.some((p) => !p || p === '.' || p === '..' || /[\\/:]/.test(p))) throw new Error(`"${path}" can't be copied from here.`);
        await sys.mkdir(sys.join(folder, ...parts.slice(0, -1)));
        await sys.writeBytes(sys.join(folder, ...parts), new Uint8Array(await file.arrayBuffer()));
        top.add(parts[0]);
      }
      return { folder, paths: [...top].map((n) => sys.join(folder, n)) };
    } catch (e) {
      await forgetDropped({ folder });
      throw e;
    }
  }
  async function forgetDropped({ folder }) {
    if (!kept.delete(folder)) return;
    await state.desktop.fs.rm(folder, { recursive: true, force: true });
  }
  const OWN = { keep_dropped: keepDropped, forget_dropped: forgetDropped };

  async function answer(to, { id, cmd, args }) {
    try {
      const ok = OWN[cmd] ? await OWN[cmd](args) : await theEngine().ask(cmd, args, (progress) => to.postMessage({ id, progress }));
      to.postMessage({ id, ok });
    } catch (e) {
      to.postMessage({ id, err: e?.message ?? e });
    }
  }

  const theme = () => document.documentElement.dataset.theme;
  addEventListener('message', (e) => {
    if (!frame || e.source !== frame.contentWindow || e.data !== 'shull-files:ready') return;
    const { port1, port2 } = new MessageChannel();
    line = port1;
    port1.onmessage = ({ data }) => {
      if (line !== port1) return; // screens that were replaced
      if (data.tell === 'status') filesTold(data.payload);
      else if (data.tell === 'job') openJob(data.payload);
      else if (data.cmd) answer(port1, data);
    };
    frame.contentWindow.postMessage('shull-files:line', '*', [port2]);
    port1.postMessage({ event: 'window:theme', payload: theme() });
  });
  new MutationObserver(() => line?.postMessage({ event: 'window:theme', payload: theme() })).observe(document.documentElement, { attributeFilter: ['data-theme'] });

  /** What the screens say about themselves: how many files wait for a decision, on the tab. */
  function filesTold({ waiting }) {
    if (state.filesWaiting === waiting) return;
    state.filesWaiting = waiting;
    app.renderTabs();
  }

  /** File Butler couldn't file a job: show it where it can be sent back or made again. */
  function openJob(id) {
    state.reviewJob = id;
    app.keep('reviewJob', id);
    $('.tab[data-tab="review"]').click();
  }

  function draw() {
    const box = $('#files'), s = theEngine().status(), up = s.state === 'ready';
    if (up && !frame) {
      frame = Object.assign(document.createElement('iframe'), { name: 'shull-files', title: 'Files', src: PAGE });
      box.append(frame);
    }
    if (frame) frame.hidden = !up;
    let note = $('#files-note');
    if (up) { note?.remove(); return; }
    if (!note) { note = Object.assign(document.createElement('div'), { id: 'files-note', className: 'files-note' }); note.setAttribute('role', 'status'); box.append(note); }
    const busy = s.state === 'starting' || s.state === 'updating' || s.state === 'off';
    note.innerHTML = `<div class="card gate">${busy ? '' : `<span class="files-ico">${icon('folder', { size: 28, duo: true })}</span>`}<h2>${esc(s.title)}</h2>
      ${s.text ? `<p>${esc(s.text)}</p>` : ''}${s.state === 'failed' && s.detail ? `<p class="det mono">${esc(s.detail)}</p>` : ''}
      ${busy ? '' : `<button type="button" class="btn primary press" data-act="files-open">${icon('refresh')}${s.state === 'closed' ? 'Start File Butler' : 'Try again'}</button>`}</div>`;
  }

  /** Show or hide the tab. It isn't drawn into #main, so the frame keeps its place in the library. */
  function showFiles(on) {
    $('#files').hidden = !on;
    $('#body').hidden = on;
    if (!on) return;
    draw();
    const s = theEngine().status().state;
    if (s === 'off') theEngine().open();
  }

  /** A click that belongs to this tab. */
  function filesAct(act) {
    if (act !== 'files-open') return false;
    theEngine().open();
    return true;
  }

  /** For the status bar, once this window has a line to File Butler: that says more than the files it leaves behind. */
  function filesStatus() {
    const s = engine?.status();
    if (s?.state === 'ready') return { tone: 'ok', text: `File Butler ${s.version}: running` };
    return s?.state === 'closed' ? { tone: 'warn', text: 'File Butler: closed' } : null;
  }

  Object.assign(app, { showFiles, filesAct, filesStatus });
}
