/* How much of each plan's limits is used: the 5-hour window and the week, for Claude and for Codex.
 * Both are read from the programs themselves and cost no usage: Claude Code prints its own /usage report, and
 * Codex answers account/rateLimits/read. Anything that can't be read is left out, never guessed. */

/** "Aug 16 at 9:20pm" or "9:20pm" (this computer's time) as the next such moment, in ms, or null. */
export function resetTime(text, now = Date.now()) {
  const m = String(text ?? '').trim().match(/^(?:([A-Za-z]{3})[a-z]* (\d{1,2})(?:,? at|,)? )?(\d{1,2})(?::(\d{2}))? ?([ap])\.?m\.?$/i);
  if (!m) return null;
  const d = new Date(now), hour = (Number(m[3]) % 12) + (/p/i.test(m[5]) ? 12 : 0);
  if (!m[1]) {
    d.setHours(hour, Number(m[4] ?? 0), 0, 0);
    if (d.getTime() < now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  const month = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) / 3;
  if (!Number.isInteger(month) || month < 0) return null;
  const at = new Date(d.getFullYear(), month, Number(m[2]), hour, Number(m[4] ?? 0));
  if (at.getTime() < now - 864e5 * 30) at.setFullYear(at.getFullYear() + 1); // read in December, resets in January
  return at.getTime();
}

/** Claude Code's /usage report as {five, week}, each {used, resets} or missing; null when it names no limit. */
export function readClaude(report, now = Date.now()) {
  const out = {};
  for (const line of String(report ?? '').split(/\r?\n/)) {
    const m = line.match(/^\s*Current (session|week \(all models\)):?\s*(\d+(?:\.\d+)?)% used(?:.*?resets (.+?))?\s*(?:\([^)]*\))?\s*$/i);
    if (m) out[/^s/i.test(m[1]) ? 'five' : 'week'] = { used: Number(m[2]), resets: resetTime(m[3], now) };
  }
  return out.five || out.week ? out : null;
}

/** Codex's answer the same way. A window is told by its length, since a plan may have only one of them. */
export function readCodex(result) {
  const r = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits, out = {};
  for (const w of [r?.primary, r?.secondary]) {
    if (!w || !Number.isFinite(w.usedPercent) || !w.windowDurationMins) continue;
    const at = Number(w.resetsAt) || null;
    const which = w.windowDurationMins <= 360 ? 'five' : w.windowDurationMins >= 7200 && w.windowDurationMins <= 11520 ? 'week' : null;
    if (which) out[which] = { used: w.usedPercent, resets: at && (at > 1e12 ? at : at * 1000) };
  }
  return out.five || out.week ? out : null;
}

const quote = (p) => (/[\s"&()^]/.test(p) ? `"${p.replace(/"/g, '\\"')}"` : p);

/** Whether this Claude Code answers /usage by itself. An older one could take it for a question to the model. */
export function tellsUsage(version) {
  const [a, b, c] = String(version ?? '').split('.').map(Number);
  return a > 2 || (a === 2 && (b > 1 || (b === 1 && c >= 119)));
}

/** Ask Claude Code. No model is called, no session is kept, and no connector is started. */
export async function askClaude(sys, claude, now = Date.now) {
  const nothing = sys.platform === 'win32' ? 'NUL' : '/dev/null';
  const r = await sys.exec(`${quote(claude || 'claude')} -p /usage --strict-mcp-config --no-session-persistence --no-chrome < ${nothing}`, { timeout: 45000 });
  return r.code === 0 ? readClaude(r.stdout, now()) : null;
}

/** Ask Codex, over its app-server. `spawn` is the desktop API's; through the shell, since npm's codex is a .cmd on Windows. */
export function askCodex(spawn, { ms = 30000 } = {}) {
  return new Promise((done) => {
    const c = spawn('codex app-server', [], { shell: true });
    let rest = '', over = false;
    const end = (answer) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      Promise.resolve(c.kill()).catch(() => {});
      done(answer);
    };
    const timer = setTimeout(() => end(null), ms);
    const send = (m) => Promise.resolve(c.stdin.write(`${JSON.stringify(m)}\n`)).catch(() => end(null));
    c.stdout.on('data', (d) => {
      rest += d;
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const l of lines) {
        let m;
        try { m = JSON.parse(l); } catch { continue; }
        if (m.id === 1 && m.result) { send({ method: 'initialized' }); send({ id: 2, method: 'account/rateLimits/read' }); }
        else if (m.id === 1 || m.id === 2) end(readCodex(m.result));
      }
    });
    c.stderr.on('data', () => {});
    c.on('error', () => end(null));
    c.on('close', () => end(null));
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'fenix', title: 'Fenix', version: '1' } } });
  });
}
