/* A Claude Code session's log files in the layout Claude Code writes them (~/.claude/projects/<folder>/
 * <session>.jsonl, and <session>/subagents/agent-<id>.jsonl + .meta.json), for the crew panel's tests.
 * An agent's `after` is ms from the session start; its `last` is ms from its own start. The session's own `last` is
 * one more answer of its, ms from its start. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const line = (o) => JSON.stringify(o);
/** An assistant reply written as two lines (one per content block), as Claude Code writes it. */
const reply = (at, id, usage, blocks, model) => blocks.map((b) => line({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { id, role: 'assistant', model, usage, content: [b] } }));
const use = (input, cached, out) => ({ input_tokens: input, cache_read_input_tokens: cached, cache_creation_input_tokens: 0, output_tokens: out });

export function writeSession(home, sessionId, { start = Date.now() - 600000, folder = '-work-WorkWork', agents = [], model = 'claude-opus-9-2', last = 0 } = {}) {
  const dir = join(home, '.claude', 'projects', folder);
  mkdirSync(join(dir, sessionId, 'subagents'), { recursive: true });
  const main = [
    line({ type: 'user', timestamp: new Date(start).toISOString(), message: { role: 'user', content: 'Read the job prompt' } }),
    ...reply(start + 5000, 'm1', use(10, 20000, 400), [{ type: 'text', text: 'Starting.' }, { type: 'tool_use', name: 'Read', input: { file_path: 'C:\\ww\\courses\\physics\\DECISIONS.md' } }], model),
    ...reply(start + 60000, 'm2', use(5, 31000, 900), [{ type: 'tool_use', name: 'Agent', input: { subagent_type: 'designer', description: 'Build the practice set' } }], model),
    // Claude Code's own note, such as one about a limit: no model wrote it.
    line({ type: 'assistant', timestamp: new Date(start + 60000).toISOString(), message: { id: 'note', role: 'assistant', model: '<synthetic>', content: [] } }),
    ...(last ? reply(start + last, 'm3', use(5, 31000, 0), [{ type: 'text', text: 'Waiting for the helpers.' }], model) : []),
  ];
  writeFileSync(join(dir, `${sessionId}.jsonl`), `${main.join('\n')}\n`);
  for (const a of agents) {
    const t0 = start + (a.after ?? 60000);
    const lines = [line({ type: 'user', timestamp: new Date(t0).toISOString(), message: { role: 'user', content: a.description } }),
      ...reply(t0 + 10000, `${a.id}-1`, use(3, 15000, 2000), [{ type: 'tool_use', name: 'Bash', input: { command: 'python3 x.py', description: a.doing ?? 'Building the files' } }], 'claude-sonnet-9-2'),
      ...reply(t0 + (a.last ?? 20000), `${a.id}-2`, use(3, 42000, 3500), [{ type: 'tool_use', name: a.tool ?? 'Write', input: { file_path: '/out/P1.2 Practice Set - Acceleration.docx' } }], 'claude-sonnet-9-2')];
    writeFileSync(join(dir, sessionId, 'subagents', `agent-${a.id}.jsonl`), `${lines.join('\n')}\n`);
    writeFileSync(join(dir, sessionId, 'subagents', `agent-${a.id}.meta.json`), JSON.stringify({ agentType: a.type, description: a.description, finished: !!a.finished }));
  }
  return dir;
}
