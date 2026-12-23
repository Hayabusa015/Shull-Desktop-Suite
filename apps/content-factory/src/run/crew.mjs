/* Who is working on a job: the Claude Code session's own log files, read from disk. Content Factory starts each
 * run with a known session id, so it can find the session's transcript under ~/.claude/projects/<folder>/ and
 * the helper agents it starts (Designer, Auditor…) under <session>/subagents/. These are Claude Code's files,
 * not a published format: anything missing or unreadable is skipped, and the panel simply shows less. */

import { ROLE_NAMES } from '../content/catalog.mjs';
export const roleName = (type) => ROLE_NAMES[type] ?? String(type || 'Helper').replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** How quiet an agent can be, in ms, and still count as working (a long tool call writes nothing meanwhile). */
export const QUIET_MS = 120000;

const base = (p) => String(p ?? '').split(/[\\/]/).pop();

/** A plain-words line for what a tool call is doing. */
export function actionLine(tool) {
  const i = tool?.input ?? {};
  switch (tool?.name) {
    case 'Write': return `Writing ${base(i.file_path)}`;
    case 'Edit': case 'MultiEdit': return `Editing ${base(i.file_path)}`;
    case 'Read': return `Reading ${base(i.file_path)}`;
    case 'Bash': case 'PowerShell': return i.description ? String(i.description) : 'Running a command';
    case 'Grep': case 'Glob': return 'Searching the files';
    case 'Agent': case 'Task': return `Handing work to the ${roleName(i.subagent_type)}`;
    case 'Skill': return `Using the ${i.skill ?? ''} skill`.replace('  ', ' ');
    case 'TaskCreate': case 'TaskUpdate': case 'TodoWrite': return 'Updating its task list';
    case 'WebSearch': case 'WebFetch': return 'Checking a source online';
    case undefined: case null: return '';
    default: return String(tool.name).replace(/^mcp__[^_]+__/, '').replace(/_/g, ' ');
  }
}

/**
 * One transcript (.jsonl text) as plain facts: when it started and last wrote, the tokens it used (each API
 * reply counted once, though Claude Code writes a line per content block), the exact model that answered last,
 * and what it is doing now.
 */
export function readTranscript(text) {
  const out = { start: null, last: null, written: 0, context: 0, action: '', turns: 0, model: '', answered: null };
  const seen = new Set();
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; } // a line still being written
    const t = Date.parse(e.timestamp);
    if (!Number.isNaN(t)) { out.start ??= t; out.last = t; }
    const m = e.message;
    if (e.type !== 'assistant' || !m || typeof m !== 'object') continue;
    if (/^claude-/.test(m.model)) { out.model = m.model; out.answered = t; } // Claude Code's own notes to itself say <synthetic>
    const id = m.id ?? e.requestId ?? e.uuid;
    const u = m.usage;
    if (u && !seen.has(id)) {
      seen.add(id);
      out.turns += 1;
      out.written += u.output_tokens ?? 0;
      out.context = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    }
    const blocks = Array.isArray(m.content) ? m.content : [];
    const tool = [...blocks].reverse().find((b) => b?.type === 'tool_use');
    if (tool) out.action = actionLine(tool);
    else if (blocks.some((b) => b?.type === 'text' && String(b.text ?? '').trim())) out.action = 'Writing its report';
  }
  return out;
}

/** The exact model a run is on, from its session's log; '' until one has answered. The log of a resumed session starts
 * with what was said in its earlier runs, perhaps on another model. */
export const modelSince = (log, startedAt) => (log?.answered >= Date.parse(startedAt) ? log.model : '');

/** The folder under ~/.claude/projects that holds this session, found by its transcript's name. */
export async function findSessionDir(sys, sessionId, home = sys.home) {
  if (!sessionId) return null;
  const projects = sys.join(home, '.claude', 'projects');
  let names = [];
  try { names = await sys.readdir(projects); } catch { return null; }
  for (const n of names) {
    const dir = sys.join(projects, n);
    if (await sys.exists(sys.join(dir, `${sessionId}.jsonl`)).catch(() => false)) return dir;
  }
  return null;
}

/**
 * How the Overseer's card ends once a run is over, from the job (runner.mjs's job folder reading): a run that
 * Claude Code finished shows Done; one that was cancelled or failed, or that has no finished marker (cut off by
 * a closed window, or put back in line) shows Stopped. Read from the run's own outcome, not the filing status,
 * so a cancelled run stays Stopped after File Butler files what it made.
 */
export const endedState = (job) => (job?.finished && !['cancelled', 'failed'].includes(job.finished.outcome) ? 'done' : 'stopped');

/**
 * The crew as it should show now. While the run goes on, as read. Once it has ended, nobody is still working:
 * a card read while the run was going (and kept since) is closed off: the Overseer always as `ended` (so it
 * follows the job if that changes later), a helper that never said it finished as Stopped, each with its last log time as its end. Pure, so a stale read never shows.
 */
export function settleCrew(list, { running, ended = 'done' } = {}) {
  if (running || !Array.isArray(list)) return list;
  return list.map((a) => {
    const end = a.end ?? a.last ?? null;
    if (a.id === 'main') return { ...a, state: ended, end };
    if (a.state !== 'working' && a.state !== 'waiting') return end === a.end ? a : { ...a, end };
    return { ...a, state: 'stopped', end };
  });
}

/**
 * The crew of a run: the main session (it starts at the Overseer) and every helper agent it started, each with
 * its role, task, times, tokens and state. `running` says whether the run is still going; `now` is the clock;
 * `ended` is how the Overseer shows once the run is over (endedState).
 */
export async function readCrew(sys, dir, sessionId, { running = true, now = Date.now(), ended = 'done' } = {}) {
  const state = (finished, last) => (finished ? 'done' : !running ? 'stopped' : last && now - last > QUIET_MS ? 'waiting' : 'working');
  const main = readTranscript(await sys.readText(sys.join(dir, `${sessionId}.jsonl`)).catch(() => ''));
  const crew = [{ id: 'main', role: 'Overseer', type: 'overseer', task: 'Runs the job and hands work out', ...main, end: running ? null : main.last, state: running ? state(false, main.last) : ended }];
  const sub = sys.join(dir, sessionId, 'subagents');
  let names = [];
  try { names = await sys.readdir(sub); } catch { names = []; }
  for (const n of names.filter((x) => /\.meta\.json$/.test(x)).sort()) {
    const id = n.replace(/\.meta\.json$/, '');
    let meta = {};
    try { meta = JSON.parse(await sys.readText(sys.join(sub, n))); } catch { continue; }
    const tr = readTranscript(await sys.readText(sys.join(sub, `${id}.jsonl`)).catch(() => ''));
    if (!tr.start) continue;
    const finished = meta.finished === true;
    crew.push({ id, role: roleName(meta.agentType), type: meta.agentType ?? 'helper', task: meta.description ?? '', ...tr, end: finished || !running ? tr.last : null, state: state(finished, tr.last) });
  }
  return [crew[0], ...crew.slice(1).sort((a, b) => a.start - b.start)];
}

/** 12k, 1.4M: a token count short enough for a card. */
export const shortCount = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

/** 4m 05s, 1h 12m: a duration for a card. */
export function shortTime(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
