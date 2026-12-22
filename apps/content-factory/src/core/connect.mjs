/* Connect File Butler (playbook C10, steps 1-4): is File Butler installed, new enough, watching the
 * outbox Content Factory writes to, and running from a Teaching profile? Each step says what it found
 * and what to do. Everything is read from the files File Butler already writes (its data folder and
 * library-index.json in the outbox); nothing is written, and File Butler's database is never touched.
 *
 * What a step can know: File Butler writes library-index.json into the outbox it watches, from a
 * Teaching profile only, and rewrites it whenever the library changes. So a present index proves
 * File Butler has watched this outbox from a Teaching profile, not that it is open this minute, and
 * the wording says exactly that. Step 5 (SHULL Science found) and step 6 (a test job) need File
 * Butler changes and come later (0.7.2). */

/** The first File Butler that answers a File request (A5). */
export const MIN_FILE_BUTLER = '0.7.1';

import { LIBRARY_INDEX, parseLibraryIndex } from '../create/pick.mjs';

/** "0.7.1" -> [0, 7, 1]; null if it isn't one. */
export function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** -1, 0 or 1; null if either isn't a version. */
export function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

export async function readIndex(sys, outboxDir) {
  if (!outboxDir) return { state: 'no-outbox' };
  const file = sys.join(outboxDir, LIBRARY_INDEX);
  try {
    if (!(await sys.exists(file))) return { state: 'none' };
    const j = parseLibraryIndex(await sys.readText(file));
    if (!j.libraryRoot || typeof j.libraryRoot !== 'string') throw new Error('Missing library root');
    return { state: 'ok', version: j.fileButler?.version ?? null, writtenAt: j.writtenAt ?? null, rulesSource: j.fileButler?.rulesSource ?? null, root: j.libraryRoot ?? null };
  } catch {
    return { state: 'unreadable' };
  }
}

/**
 * The steps, in order. `checks` is setup's result (fileButler, outbox).
 * @returns {{connected: boolean, headline: string, steps: {id: string, label: string, state: 'ok'|'bad'|'wait', detail: string, fix?: string}[], index: object}}
 */
export async function checkConnection(sys, checks) {
  const fb = checks?.fileButler, outbox = checks?.outbox;
  const index = await readIndex(sys, outbox?.ok ? outbox.dir : null);
  const steps = [];
  const add = (id, label, state, detail, fix) => steps.push({ id, label, state, detail, ...(fix ? { fix } : {}) });

  // 1. Installed.
  if (fb?.ok) add('installed', 'File Butler is on this computer', 'ok', 'Its data folder is here.');
  else add('installed', 'File Butler is on this computer', 'bad', fb?.problem ?? "File Butler hasn't been found.", fb?.fix ?? 'Install File Butler and open it once with your Teaching profile.');

  // 2. New enough. Its version comes from the index, so without one it can't be told yet.
  const cmp = index.state === 'ok' ? compareVersions(index.version, MIN_FILE_BUTLER) : null;
  if (cmp !== null && cmp >= 0) add('version', `File Butler is ${MIN_FILE_BUTLER} or newer`, 'ok', `Version ${index.version}.`);
  else if (cmp !== null) add('version', `File Butler is ${MIN_FILE_BUTLER} or newer`, 'bad', `This File Butler is ${index.version}. The File button needs ${MIN_FILE_BUTLER}.`, 'Open File Butler and let it update (Settings → Updates), then open it once more.');
  else if (index.state === 'ok') add('version', `File Butler is ${MIN_FILE_BUTLER} or newer`, 'wait', "File Butler's index doesn't say which version wrote it.", 'Open File Butler once, so it writes the index again.');
  else add('version', `File Butler is ${MIN_FILE_BUTLER} or newer`, 'wait', "Not known yet: File Butler tells us its version in the index it writes into the outbox.");

  // 3. The same outbox.
  if (!outbox?.ok) add('outbox', 'File Butler has indexed this outbox', 'bad', outbox?.problem ?? "The outbox isn't made yet.", 'Make the outbox in the list above. File Butler adopts it the next time it starts.');
  else if (index.state === 'ok') add('outbox', 'File Butler has indexed this outbox', 'ok', `Index in ${outbox.dir}. Library: ${index.root}.`);
  else if (index.state === 'unreadable') add('outbox', 'File Butler has indexed this outbox', 'bad', "File Butler's index is in the outbox but couldn't be read.", 'Open File Butler so it writes the index again.');
  else add('outbox', 'File Butler has indexed this outbox', 'wait', "File Butler hasn't written its index in this outbox yet.", fb?.ok ? 'Open Library once with your Teaching library. If File Butler uses another folder, a button here puts that right.' : undefined);

  // 4. A Teaching profile. Only a Teaching profile watches the outbox, and only a Teaching profile writes the index.
  if (index.state === 'ok') add('profile', 'It has run from a Teaching profile', 'ok', index.rulesSource === 'built-in' ? "Yes. It is using its built-in rules, not your WorkWork clone's. Open File Butler with the clone available to change that." : 'Yes.');
  else add('profile', 'It has run from a Teaching profile', 'wait', 'Only a Teaching profile watches the outbox. Nothing here shows one has yet.', 'In File Butler, switch to your Teaching profile and leave it open for a moment.');

  const connected = steps.every((s) => s.state === 'ok');
  const bad = steps.find((s) => s.state === 'bad');
  const wait = steps.find((s) => s.state === 'wait');
  const headline = connected ? 'Connected' : bad ? `Needs attention: ${bad.detail}` : `Waiting: ${wait.detail}`;
  return { connected, headline, steps, index };
}

/** The status bar's words for it. */
export function statusLine(conn) {
  if (!conn) return { tone: '', text: 'File Butler: not checked' };
  if (conn.connected) return { tone: 'ok', text: 'File Butler: connected' };
  const bad = conn.steps.find((s) => s.state === 'bad');
  if (bad) return { tone: 'warn', text: `File Butler: ${bad.id === 'installed' ? 'not installed' : bad.id === 'version' ? 'needs updating' : 'not connected'}` };
  return { tone: '', text: "File Butler hasn't looked at this folder yet" };
}
