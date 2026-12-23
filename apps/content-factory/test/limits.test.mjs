// The plans' limits at the foot of the menu: what Claude Code prints, what Codex answers, and how it shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readClaude, readCodex, resetTime, tellsUsage, askClaude, askCodex } from '../src/run/limits.mjs';
import { limitsHtml, shortReset } from '../src/views/limits.mjs';

const NOW = new Date(2026, 7, 16, 14, 0).getTime(); // Aug 16, 2 pm
const REPORT = `You are currently using your subscription to power your Claude Code usage

Current session: 14% used · resets Aug 16 at 9:20pm (America/New_York)
Current week (all models): 29% used · resets Aug 20 at 8pm (America/New_York)
Current week (Fable): 61% used · resets Aug 20 at 8pm (America/New_York)
`;

test("Claude Code's report: the 5-hour window and the week of all models", () => {
  assert.deepEqual(readClaude(REPORT, NOW), {
    five: { used: 14, resets: new Date(2026, 7, 16, 21, 20).getTime() },
    week: { used: 29, resets: new Date(2026, 7, 20, 20, 0).getTime() },
  });
  assert.deepEqual(readClaude('Current session: 0% used\r\nCurrent week (all models): 100% used · resets 4am', NOW), {
    five: { used: 0, resets: null }, week: { used: 100, resets: new Date(2026, 7, 17, 4, 0).getTime() },
  });
  for (const none of ['', null, 'You are currently using your subscription to power your Claude Code usage', 'Total cost: $0.0000', 'Current week (Fable): 61% used · resets 8pm']) assert.equal(readClaude(none, NOW), null);
});

test('a reset time across the new year, at noon and midnight, and one that makes no sense', () => {
  const dec = new Date(2026, 11, 30, 9, 0).getTime();
  assert.equal(resetTime('Jan 2 at 12am', dec), new Date(2027, 0, 2, 0, 0).getTime());
  assert.equal(resetTime('Dec 30, 12:30pm', dec), new Date(2026, 11, 30, 12, 30).getTime());
  for (const bad of ['soon', 'Foo 3 at 4pm', '', undefined]) assert.equal(resetTime(bad, dec), null);
});

test("Codex's answer: windows told by their length, whichever comes first", () => {
  const five = { usedPercent: 42, windowDurationMins: 300, resetsAt: 1790000000 }, week = { usedPercent: 7, windowDurationMins: 10080, resetsAt: 1790500000 };
  const want = { five: { used: 42, resets: 1790000000000 }, week: { used: 7, resets: 1790500000000 } };
  assert.deepEqual(readCodex({ rateLimits: { primary: five, secondary: week } }), want);
  assert.deepEqual(readCodex({ rateLimits: { primary: week, secondary: five } }), want);
  assert.deepEqual(readCodex({ rateLimits: { primary: week, secondary: null } }), { week: want.week });
  assert.deepEqual(readCodex({ rateLimits: { primary: null }, rateLimitsByLimitId: { codex: { primary: five } } }), { five: want.five });
  for (const none of [undefined, {}, { rateLimits: null }, { rateLimits: { primary: { usedPercent: 5, windowDurationMins: null } } }]) assert.equal(readCodex(none), null);
});

test('Claude Code is asked only when it answers by itself, with its input closed', async () => {
  assert.deepEqual(['2.1.4', '2.1.118', '2.1.119', '2.2.0', '3.0.1', null].map(tellsUsage), [false, false, true, true, true, false]);
  const asked = [];
  const sys = (platform, r) => ({ platform, exec: async (cmd) => { asked.push(cmd); return r; } });
  assert.equal((await askClaude(sys('win32', { code: 0, stdout: REPORT }), 'C:\\Users\\A B\\claude.exe', () => NOW)).week.used, 29);
  assert.match(asked[0], /^"C:\\Users\\A B\\claude\.exe" -p \/usage .*< NUL$/);
  assert.equal(await askClaude(sys('linux', { code: 1, stdout: REPORT }), null), null, 'a failed ask says nothing');
  assert.match(asked[1], /^claude -p \/usage .*< \/dev\/null$/);
});

/** A stand-in for Codex's app-server, started for real; it is ended by the asker. */
const codex = (body) => {
  const started = [];
  const start = (cmd, args, opts) => {
    assert.equal(cmd, 'codex app-server'); assert.equal(opts.shell, true, "npm's codex is a .cmd on Windows");
    const c = spawn(process.execPath, ['-e', `const say=(m)=>console.log(JSON.stringify(m));require('readline').createInterface({input:process.stdin}).on('line',(l)=>{const m=JSON.parse(l);${body}})`]);
    started.push(new Promise((r) => c.on('close', r)));
    c.stdin.on('error', () => {});
    return { stdout: { on: (e, f) => c.stdout.on(e, (d) => f(String(d))) }, stderr: { on: (e, f) => c.stderr.on(e, f) }, on: (e, f) => c.on(e, f), stdin: { write: async (d) => c.stdin.write(d) }, kill: async () => c.kill() };
  };
  return { start, ended: () => Promise.all(started) };
};
test('Codex is asked over its app-server, which is ended after the answer, a refusal, a crash or no answer', async () => {
  const good = codex(`if(m.method==='initialize')say({id:1,result:{}});if(m.method==='account/rateLimits/read')say({method:'note',params:{}}),say({id:2,result:{rateLimits:{primary:{usedPercent:33,windowDurationMins:300,resetsAt:1790000000}}}})`);
  assert.equal((await askCodex(good.start)).five.used, 33);
  const out = codex(`if(m.id===1)say({id:1,result:{}});if(m.id===2)say({id:2,error:{code:-32600,message:'codex account authentication required'}})`);
  assert.equal(await askCodex(out.start), null);
  const crash = codex('process.exit(1)');
  assert.equal(await askCodex(crash.start), null);
  const silent = codex('');
  assert.equal(await askCodex(silent.start, { ms: 300 }), null);
  await Promise.all([good, out, crash, silent].map((c) => c.ended()));
});

test('the card: bars that drain as usage is used, for each program that answered, and nothing when nothing is known', () => {
  assert.equal(limitsHtml({}), '');
  const html = limitsHtml({ claude: { five: { used: 91.6, resets: NOW + 3600e3 }, week: { used: 78, resets: NOW + 3 * 864e5 } }, codex: { week: { used: 104, resets: null } } }, { now: NOW });
  assert.match(html, /data-level="low" title="Claude, 5 hours: 8% left, starts over 3:00/);
  assert.match(html, /style="height:8%"/, 'the bar holds what is left');
  assert.match(html, /data-level="warn" title="Claude, Week: 22% left, starts over Wednesday at/);
  assert.match(html, /Codex<\/span><span class="lim none" title="Codex, 5 hours: not known">/, 'a window a plan does not have is a dash');
  assert.match(html, /height:0%/, 'over the limit is empty, no less');
  assert.equal((limitsHtml({ codex: { week: { used: 5 } } }).match(/limwho/g) ?? []).length, 1);
  // A window whose time has passed has started over.
  assert.match(limitsHtml({ claude: { five: { used: 95, resets: NOW - 1000 } } }, { now: NOW }), /data-level="ok" title="Claude, 5 hours: started over/);
  assert.equal(shortReset(NOW + 7 * 3600e3, NOW), '9:00');
  assert.equal(shortReset(NOW + 3 * 864e5, NOW), new Date(NOW + 3 * 864e5).toLocaleDateString([], { weekday: 'short' }));
});
