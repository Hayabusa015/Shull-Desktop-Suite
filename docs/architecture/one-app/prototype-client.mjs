// Drive the scratch File Butler engine through `file-butler --bridge` (stdin/stdout, one JSON per line).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
export const BIN = new URL('../fb-proto', import.meta.url).pathname;
export function startEngine(home, args = []) {
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: `${home}/.local/share`, XDG_CONFIG_HOME: `${home}/.config`, XDG_CACHE_HOME: `${home}/.cache`, WEBKIT_DISABLE_COMPOSITING_MODE: '1', LIBGL_ALWAYS_SOFTWARE: '1' };
  const p = spawn('xvfb-run', ['-a', BIN, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let log = ''; p.stderr.on('data', (d) => { log += d; }); p.stdout.on('data', (d) => { log += d; });
  return { p, env, get log() { return log; }, stop: () => { try { process.kill(-p.pid, 'SIGTERM'); } catch {} } };
}
export async function connect(env, tries = 60) {
  for (let i = 0; i < tries; i++) {
    const c = spawn(BIN, ['--bridge'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    const wait = new Map(), events = []; let n = 0;
    createInterface({ input: c.stdout }).on('line', (l) => { const m = JSON.parse(l); if (m.event) { events.push(m); return; } const w = wait.get(m.id); wait.delete(m.id); if (!w) return; 'err' in m ? w[1](new Error(typeof m.err === 'string' ? m.err : JSON.stringify(m.err))) : w[0](m.ok); });
    const first = new Promise((a, b) => { wait.set(0, [a, b]); c.stdin.on('error', () => {}); c.stdin.write('{"id":0,"cmd":"app_info","args":{}}\n'); });
    const ok = await Promise.race([first.then(() => true, () => false), new Promise((r) => c.on('exit', () => r(false))), new Promise((r) => setTimeout(() => r(false), 4000))]);
    if (!ok) { c.kill(); await new Promise((r) => setTimeout(r, 300)); continue; }
    return { events, close: () => c.kill(), call: (cmd, args = {}) => new Promise((a, b) => { const id = ++n; wait.set(id, [a, b]); c.stdin.write(`${JSON.stringify({ id, cmd, args })}\n`); setTimeout(() => { if (wait.delete(id)) b(new Error(`no answer: ${cmd}`)); }, 15000); }) };
  }
  throw new Error('engine did not come up');
}
