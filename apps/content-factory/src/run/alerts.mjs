/* What Matt should hear about while not looking: a job that is ready to review, a job that needs an answer, and
 * a creator that stopped to ask a question in the terminal. No screen and no desktop API here: views/queue.mjs
 * calls these and shows what they return, as a Windows notification or a message in the window. */

/** What each status is worth saying. A status that isn't here is never announced (Filed is Matt's own press). */
const NEWS = {
  'needs-review': { tone: 'ok', say: 'is ready to review.' },
  failed: { tone: 'bad', say: 'stopped with an error. Open the Queue to resume it.' },
  mismatch: { tone: 'bad', say: "needs you: the files don't match what was asked for." },
  rejected: { tone: 'bad', say: 'needs you: File Butler refused it.' },
  'partly-filed': { tone: 'bad', say: 'needs you: only some of its files were filed.' },
  'filing-failed': { tone: 'bad', say: "needs you: it couldn't be filed." },
  'waiting-pictures': { tone: '', say: 'is waiting for your ChatGPT limit to reset.' },
};

/**
 * The jobs whose status just became worth saying.
 * @param {Map<string, string> | null} before job id to status key, from the last call; null on the first look, which says nothing
 * @param {{id: string, name: string, key: string}[]} jobs
 * @param {{left?: number}} [o] how many jobs are still running or in line
 * @returns {{seen: Map<string, string>, news: {id: string, key: string, tone: string, body: string}[]}}
 */
export function jobNews(before, jobs, { left = 0 } = {}) {
  const seen = new Map(jobs.map((j) => [j.id, j.key]));
  if (!before) return { seen, news: [] };
  const news = jobs.filter((j) => NEWS[j.key] && before.has(j.id) && before.get(j.id) !== j.key)
    .map((j) => ({ id: j.id, key: j.key, tone: NEWS[j.key].tone, body: `${j.name} ${NEWS[j.key].say}` }));
  if (news.length && !left) news[news.length - 1].body += ' Nothing else is waiting in the queue.';
  return { seen, news };
}

/** Terminal output as plain text. The cursor moves that stand for spaces become spaces. */
export const plainText = (s) => String(s ?? '')
  .replace(/\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)/g, '')
  .replace(/\u001b\[\d*C/g, ' ')
  .replace(/\u001b\[\d*(;\d*)?[Hf]/g, '\n')
  .replace(/\u001b\[[0-9;?<>=]*[ -/]*[@-~]/g, '')
  .replace(/\u001b[@-_]/g, '')
  .replace(/\r/g, '\n');

/** Both creators ask with a numbered list whose marked first answer is Yes ("❯ 1. Yes", "› 1. Yes, proceed"). */
const ASKS = /[❯›>]\s*1\.\s*Yes\b/g;
/** More text than the rest of the answers after the list means the question was answered and work went on. */
const AFTER = 700;

/**
 * The question the creator is stopped on, or '' when it isn't asking anything. Call it only once the terminal has
 * been quiet for a few seconds: while text is still arriving, nobody has been kept waiting yet.
 */
export function askingIn(output) {
  const text = plainText(String(output ?? '').slice(-12000));
  let last = null;
  for (const m of text.matchAll(ASKS)) last = m;
  if (!last || text.slice(last.index).replace(/\s+/g, ' ').length > AFTER) return '';
  const lines = text.slice(0, last.index).split('\n').map((l) => l.replace(/[│┃|╭╮╰╯─]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  return (lines.reverse().slice(0, 8).find((l) => l.endsWith('?')) ?? 'It needs a yes or no.').slice(0, 140);
}

/** The line on the tray icon (Windows shows it on hover, up to 100 characters). */
export function trayTip({ running = '', waiting = 0, review = 0, asking = false } = {}) {
  const parts = [
    asking ? 'Waiting for your answer' : running ? `Making ${running}` : 'Nothing running',
    waiting ? `${waiting} in line` : '',
    review ? `${review} to review` : '',
  ].filter(Boolean);
  return parts.join(' · ').slice(0, 100);
}
