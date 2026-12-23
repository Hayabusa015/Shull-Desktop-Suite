/* Bringing WorkWork up to date, against real git repositories in a temporary folder. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { pullWorkWork } from '../src/core/setup.mjs';
import { nodeSys } from './helpers.mjs';

const ID = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const sh = (cwd, cmd) => execSync(cmd, { cwd, env: { ...process.env, ...ID }, stdio: 'pipe' }).toString().trim();
const who = (cwd, name = 'Test') => { sh(cwd, `git config user.name "${name}"`); sh(cwd, 'git config user.email test@example.com'); };
const commit = (cwd, file, text, msg) => { writeFileSync(join(cwd, file), text); sh(cwd, `git add ${file}`); sh(cwd, `git commit -q -m "${msg}"`); };

/** GitHub (a bare repo), another writer, and this PC's clone. */
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cf-pull-'));
  const hub = join(root, 'hub.git'), other = join(root, 'other'), pc = join(root, 'pc');
  sh(root, `git init -q --bare -b main ${hub}`);
  sh(root, `git clone -q ${hub} other`); who(other, 'Other');
  commit(other, 'a.txt', 'one\n', 'first'); sh(other, 'git push -q origin main');
  sh(root, `git clone -q ${hub} pc`);
  return { other, pc };
}
const sys = () => { process.env.GIT_CONFIG_GLOBAL = '/dev/null'; process.env.GIT_CONFIG_NOSYSTEM = '1'; return nodeSys({ home: tmpdir() }); };

test('a clone that is only behind is fast-forwarded', async () => {
  const { other, pc } = setup(); who(pc);
  commit(other, 'b.txt', 'two\n', 'second'); sh(other, 'git push -q origin main');
  const r = await pullWorkWork(sys(), pc);
  assert.equal(r.ok, true);
  assert.equal(sh(pc, 'git rev-parse HEAD'), sh(other, 'git rev-parse HEAD'));
  assert.equal(r.commit, sh(pc, 'git rev-parse HEAD'));
});

test('GitHub out of reach is told apart from a clone that needs a hand', async () => {
  const { pc } = setup(); who(pc);
  sh(pc, 'git remote set-url origin /nowhere/hub.git');
  const r = await pullWorkWork(sys(), pc);
  assert.deepEqual([r.ok, r.offline], [false, true]);
});

test("this PC's own commits are kept and put on top of GitHub's, loose files and all", async () => {
  const { other, pc } = setup(); who(pc);
  commit(pc, 'spec.json', '{}\n', 'job spec');
  writeFileSync(join(pc, 'loose.txt'), 'not committed\n');
  writeFileSync(join(pc, 'staged.txt'), 'staged\n'); sh(pc, 'git add staged.txt');
  commit(other, 'b.txt', 'two\n', 'second'); sh(other, 'git push -q origin main');
  const r = await pullWorkWork(sys(), pc);
  assert.equal(r.ok, true, r.problem);
  assert.match(r.detail, /1 local commit was kept/);
  assert.equal(sh(pc, 'git status -sb').split('\n')[0], '## main...origin/main [ahead 1]');
  assert.equal(sh(pc, 'git log -1 --format=%s'), 'job spec');
  assert.ok(existsSync(join(pc, 'b.txt')));
  assert.equal(readFileSync(join(pc, 'loose.txt'), 'utf8'), 'not committed\n');
  assert.match(sh(pc, 'git status --porcelain'), /A {2}staged\.txt/);
});

test('when both sides change the same lines nothing is changed and it says so', async () => {
  const { other, pc } = setup(); who(pc);
  commit(pc, 'a.txt', 'mine\n', 'pc edit');
  commit(other, 'a.txt', 'theirs\n', 'hub edit'); sh(other, 'git push -q origin main');
  const before = sh(pc, 'git rev-parse HEAD');
  const r = await pullWorkWork(sys(), pc);
  assert.equal(r.ok, false);
  assert.match(r.problem, /change the same lines.*Nothing was changed/);
  assert.equal(sh(pc, 'git rev-parse HEAD'), before);
  assert.equal(sh(pc, 'git status --porcelain'), '');
  assert.doesNotMatch(r.problem, /hint:/);
});

test("without a git name it doesn't start the replay, and says how to set one", async () => {
  const { other, pc } = setup();
  sh(pc, 'git config user.useConfigOnly true');
  process.env.GIT_COMMITTER_EMAIL = ''; process.env.EMAIL = '';
  // Commit locally under an explicit identity, then take it away.
  sh(pc, 'git -c user.name=X -c user.email=x@example.com commit -q --allow-empty -m "job spec"');
  commit(other, 'b.txt', 'two\n', 'second'); sh(other, 'git push -q origin main');
  const before = sh(pc, 'git rev-parse HEAD');
  const r = await pullWorkWork(sys(), pc);
  assert.equal(r.ok, false);
  assert.match(r.problem, /doesn't know your name/);
  assert.equal(sh(pc, 'git rev-parse HEAD'), before);
});

test('a rebase left unfinished in the folder is not touched', async () => {
  const { other, pc } = setup(); who(pc);
  commit(pc, 'a.txt', 'mine\n', 'pc edit');
  commit(other, 'a.txt', 'theirs\n', 'hub edit'); sh(other, 'git push -q origin main');
  sh(pc, 'git fetch -q');
  try { sh(pc, 'git rebase origin/main'); } catch { /* stops on the conflict, as left by hand */ }
  const r = await pullWorkWork(sys(), pc);
  assert.equal(r.ok, false);
  assert.match(r.problem, /left unfinished/);
});

test('files on this PC that stand in the way are named, and left as they are', async () => {
  const { other, pc } = setup(); who(pc);
  writeFileSync(join(pc, 'a.txt'), 'changed here\n');
  writeFileSync(join(pc, 'new.txt'), 'made here\n');
  commit(other, 'a.txt', 'theirs\n', 'hub edit'); commit(other, 'new.txt', 'hub file\n', 'hub file'); sh(other, 'git push -q origin main');
  const before = sh(pc, 'git rev-parse HEAD');
  const r = await pullWorkWork(sys(), pc);
  assert.equal(r.ok, false);
  assert.match(r.why, /2 files.*: a\.txt, new\.txt\. Nothing was changed\.$/);
  assert.doesNotMatch(r.problem, /Updating/);
  assert.equal(sh(pc, 'git rev-parse HEAD'), before);
  assert.equal(readFileSync(join(pc, 'a.txt'), 'utf8'), 'changed here\n');
  assert.equal(readFileSync(join(pc, 'new.txt'), 'utf8'), 'made here\n');
});

test('any other reason git gives is said instead of what it was about to do', async () => {
  const { other, pc } = setup(); who(pc);
  commit(other, 'b.txt', 'two\n', 'second'); sh(other, 'git push -q origin main');
  writeFileSync(join(pc, '.git', 'index.lock'), '');
  const r = await pullWorkWork(sys(), pc);
  assert.equal(r.ok, false);
  assert.match(r.why, /index\.lock/);
  assert.doesNotMatch(r.why, /^Updating/);
});
