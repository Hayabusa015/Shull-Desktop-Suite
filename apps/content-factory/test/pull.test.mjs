/* Bringing WorkWork up to date, against real git repositories in a temporary folder. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execSync } from 'node:child_process';
import { pullWorkWork } from '../src/core/setup.mjs';
import { nodeSys } from './helpers.mjs';

const ID = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const sh = (cwd, cmd) => execSync(cmd, { cwd, env: { ...process.env, ...ID }, stdio: 'pipe' }).toString().trim();
const who = (cwd, name = 'Test') => { sh(cwd, `git config user.name "${name}"`); sh(cwd, 'git config user.email test@example.com'); };
const put = (cwd, file, text) => { mkdirSync(dirname(join(cwd, file)), { recursive: true }); writeFileSync(join(cwd, file), text); };
const commit = (cwd, file, text, msg) => { put(cwd, file, text); sh(cwd, `git add "${file}"`); sh(cwd, `git commit -q -m "${msg}"`); };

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
  assert.match(r.problem, /change the same lines.*Nothing was changed\. Press “Update Ember”/);
  assert.deepEqual([r.inTheWay, r.clash], [['a.txt'], undefined]);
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
  assert.deepEqual(r.inTheWay, ['a.txt', 'new.txt']);
  assert.doesNotMatch(r.problem, /Updating/);
  assert.equal(sh(pc, 'git rev-parse HEAD'), before);
  assert.equal(readFileSync(join(pc, 'a.txt'), 'utf8'), 'changed here\n');
  assert.equal(readFileSync(join(pc, 'new.txt'), 'utf8'), 'made here\n');
});

/** No room on the disk for GitHub's version. */
const full = (real) => ({ ...real, exec: (cmd, o) => (/ (merge --ff-only|rebase --autostash) /.test(cmd) ? Promise.resolve({ code: 1, stdout: '', stderr: 'error: unable to write file b.txt: No space left on device' }) : real.exec(cmd, o)) });
const read = (dir, file) => readFileSync(join(dir, file), 'utf8');
const beside = (pc) => join(dirname(pc), 'Ember - kept files');

test('files that are already what GitHub has make way by themselves, and nothing else is touched', async () => {
  const { other, pc } = setup(); who(pc);
  put(pc, 'a.txt', 'theirs\n'); put(pc, 'out/C Unit 6 - Naming [v2].txt', 'hub file\n'); put(pc, 'staged.txt', 'hub staged\n'); sh(pc, 'git add staged.txt');
  put(pc, 'out/mine.txt', 'only here\n'); put(pc, 'out/C Unit 6 - Naming v.txt', 'only here too\n');
  commit(other, 'a.txt', 'theirs\n', 'hub edit'); commit(other, 'out/C Unit 6 - Naming [v2].txt', 'hub file\n', 'hub file'); commit(other, 'staged.txt', 'hub staged\n', 'hub staged');
  commit(other, 'b.txt', 'two\n', 'more'); sh(other, 'git push -q origin main');
  const r = await pullWorkWork(sys(), pc);
  assert.equal(r.ok, true, r.problem);
  assert.equal(r.kept, undefined);
  assert.equal(r.commit, sh(other, 'git rev-parse HEAD'));
  assert.equal(read(pc, 'b.txt'), 'two\n');
  assert.equal(sh(pc, 'git -c core.quotePath=false status --porcelain -uall'), '?? "out/C Unit 6 - Naming v.txt"\n?? out/mine.txt');
  assert.equal(existsSync(beside(pc)), false);
});

test('at a word, files that were changed here are kept beside the folder and GitHub\'s come in', async () => {
  const { other, pc } = setup(); who(pc);
  commit(other, 'gone.txt', 'old\n', 'to go'); commit(other, 'c.txt', 'c\n', 'c'); sh(other, 'git push -q origin main'); sh(pc, 'git pull -q');
  put(pc, 'a.txt', 'changed here\n'); put(pc, 'gone.txt', 'changed here too\n'); put(pc, 'staged.txt', 'staged here\n'); sh(pc, 'git add staged.txt');
  put(pc, 'templates/worksheet/specs/phys u01.json', '{"mine":true}\n'); put(pc, 'same.txt', 'same\n');
  put(pc, 'loose.txt', 'not in the way\n'); put(pc, 'c.txt', 'changed, but not on GitHub\n');
  commit(other, 'a.txt', 'theirs\n', 'hub edit'); commit(other, 'staged.txt', 'hub staged\n', 'hub staged'); commit(other, 'same.txt', 'same\n', 'same');
  commit(other, 'templates/worksheet/specs/phys u01.json', '{"hub":true}\n', 'hub spec'); sh(other, 'git rm -q gone.txt'); sh(other, 'git commit -q -m "gone"'); sh(other, 'git push -q origin main');
  const mine = ['a.txt', 'gone.txt', 'staged.txt', 'templates/worksheet/specs/phys u01.json'];

  const asked = await pullWorkWork(sys(), pc);
  assert.equal(asked.ok, false);
  assert.deepEqual(asked.inTheWay, mine);
  assert.equal(existsSync(beside(pc)), false);
  assert.deepEqual(mine.map((f) => read(pc, f)), ['changed here\n', 'changed here too\n', 'staged here\n', '{"mine":true}\n']);

  const r = await pullWorkWork(sys(), pc, { keep: true });
  assert.equal(r.ok, true, r.problem);
  assert.equal(r.commit, sh(other, 'git rev-parse HEAD'));
  assert.equal(sh(pc, 'git rev-parse HEAD'), r.commit);
  // Here is what GitHub has, and what was only here and not in the way.
  assert.deepEqual(['a.txt', 'staged.txt', 'same.txt', mine[3]].map((f) => read(pc, f)), ['theirs\n', 'hub staged\n', 'same\n', '{"hub":true}\n']);
  assert.equal(existsSync(join(pc, 'gone.txt')), false);
  assert.equal(sh(pc, 'git status --porcelain -uall'), 'M c.txt\n?? loose.txt');
  // And beside it what was changed here, under the same names.
  assert.deepEqual(r.kept.files, mine);
  assert.equal(dirname(r.kept.folder), beside(pc));
  assert.match(r.kept.folder, /\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d$/);
  assert.deepEqual(mine.map((f) => read(r.kept.folder, f)), ['changed here\n', 'changed here too\n', 'staged here\n', '{"mine":true}\n']);
  assert.deepEqual(readdirSync(r.kept.folder).sort(), ['a.txt', 'gone.txt', 'staged.txt', 'templates']);
});

test('the same goes for a computer with commits of its own', async () => {
  const { other, pc } = setup(); who(pc);
  commit(pc, 'spec.json', '{}\n', 'job spec');
  put(pc, 'a.txt', 'changed here\n'); put(pc, 'new.txt', 'made here\n'); put(pc, 'loose.txt', 'not in the way\n');
  commit(other, 'a.txt', 'theirs\n', 'hub edit'); commit(other, 'new.txt', 'hub file\n', 'hub file'); sh(other, 'git push -q origin main');
  const asked = await pullWorkWork(sys(), pc);
  assert.deepEqual([asked.ok, asked.inTheWay], [false, ['a.txt', 'new.txt']]);
  const r = await pullWorkWork(sys(), pc, { keep: true });
  assert.equal(r.ok, true, r.problem);
  assert.equal(sh(pc, 'git log -1 --format=%s'), 'job spec');
  assert.equal(sh(pc, 'git status -sb'), '## main...origin/main [ahead 1]\n?? loose.txt');
  assert.deepEqual([read(pc, 'a.txt'), read(pc, 'new.txt'), read(pc, 'spec.json')], ['theirs\n', 'hub file\n', '{}\n']);
  assert.deepEqual([read(r.kept.folder, 'a.txt'), read(r.kept.folder, 'new.txt')], ['changed here\n', 'made here\n']);
});

test('one changed file alone: the update, and an update that can\'t be done after all', async () => {
  for (const no of [false, true]) {
    const { other, pc } = setup(); who(pc);
    commit(other, 'c.txt', 'c\n', 'c'); sh(other, 'git push -q origin main'); sh(pc, 'git pull -q');
    put(pc, 'c.txt', 'changed here\n'); put(pc, 'staged.txt', 'staged here\n'); sh(pc, 'git add staged.txt');
    commit(other, 'a.txt', 'theirs\n', 'hub edit'); commit(other, 'c.txt', 'theirs\n', 'hub c'); sh(other, 'git push -q origin main');
    const r = await pullWorkWork(no ? full(sys()) : sys(), pc, { keep: true });
    assert.equal(r.ok, !no, r.problem);
    assert.equal(sh(pc, 'git status --porcelain'), no ? 'M c.txt\nA  staged.txt' : 'A  staged.txt');
    assert.equal(sh(pc, 'git branch --show-current'), 'main');
    assert.equal(read(pc, 'c.txt'), no ? 'changed here\n' : 'theirs\n');
  }
});

test('names with signs in them: just that file is touched, and one a command line could trip over is left to git', async () => {
  const { other, pc } = setup(); who(pc);
  const mine = 'out/Naming [v2] – Übung.txt', near = 'out/Naming 2 – Übung.txt';
  commit(other, mine, 'one\n', 'one'); commit(other, near, 'one\n', 'near'); sh(other, 'git push -q origin main'); sh(pc, 'git pull -q');
  put(pc, mine, 'changed here\n'); put(pc, near, 'changed here, and not in the way\n');
  commit(other, mine, 'theirs\n', 'hub'); sh(other, 'git push -q origin main');
  const r = await pullWorkWork(sys(), pc, { keep: true });
  assert.equal(r.ok, true, r.problem);
  assert.deepEqual(r.kept.files, [mine]);
  assert.deepEqual([read(r.kept.folder, mine), read(pc, mine), read(pc, near)], ['changed here\n', 'theirs\n', 'changed here, and not in the way\n']);

  const odd = 'a $(git tag tripped).txt';
  put(pc, odd, 'made here\n'); put(other, odd, 'hub\n'); sh(other, 'git add -A'); sh(other, 'git commit -q -m odd'); sh(other, 'git push -q origin main');
  const left = await pullWorkWork(sys(), pc, { keep: true });
  assert.deepEqual([left.ok, left.inTheWay], [false, undefined]);
  assert.ok(left.why.includes(`a file that was changed or added on this computer: ${odd}. Nothing was changed.`), left.why);
  assert.equal(read(pc, odd), 'made here\n');
  assert.equal(sh(pc, 'git tag'), '');
});

test('at a word, commits that can\'t be combined with GitHub\'s make way too, and nothing in them is lost', async () => {
  const { other, pc } = setup(); who(pc);
  commit(other, 'c.txt', 'c\n', 'c'); commit(other, 'd.txt', 'd\n', 'd'); commit(other, 'gone.txt', 'g\n', 'g'); sh(other, 'git push -q origin main'); sh(pc, 'git pull -q');
  sh(pc, 'git rm -q gone.txt'); sh(pc, 'git commit -q -m "deleted here"');
  commit(pc, 'a.txt', 'mine\n', 'pc edit'); commit(pc, 'spec.json', '{}\n', 'job spec'); commit(pc, 'both.json', '{"mine":true}\n', 'the same new file');
  put(pc, 'c.txt', 'changed here\n'); put(pc, 'd.txt', 'not in the way\n');
  commit(other, 'a.txt', 'theirs\n', 'hub edit'); commit(other, 'both.json', '{"hub":true}\n', 'hub file'); commit(other, 'c.txt', 'theirs\n', 'hub c');
  commit(other, 'gone.txt', 'theirs\n', 'hub changed what was deleted here'); sh(other, 'git push -q origin main');
  const before = [sh(pc, 'git rev-parse HEAD'), sh(pc, 'git status --porcelain')], left = () => (existsSync(beside(pc)) ? readdirSync(beside(pc), { recursive: true, withFileTypes: true }).filter((d) => d.isFile()) : []);

  // It can't be done after all: a copy that fails once the commits have been undone.
  let copies = 0; const real = sys();
  const no = await pullWorkWork({ ...real, copy: (a, b) => (++copies > 2 ? Promise.reject(new Error('ENOSPC')) : real.copy(a, b)) }, pc, { keep: true });
  assert.deepEqual([no.ok, sh(pc, 'git rev-parse HEAD'), sh(pc, 'git status --porcelain')], [false, ...before]);
  assert.deepEqual([read(pc, 'a.txt'), read(pc, 'both.json'), read(pc, 'c.txt'), existsSync(join(pc, 'gone.txt')), left()], ['mine\n', '{"mine":true}\n', 'changed here\n', false, []]);

  const r = await pullWorkWork(sys(), pc, { keep: true });
  assert.equal(r.ok, true, r.problem);
  assert.equal(sh(pc, 'git rev-parse HEAD'), sh(other, 'git rev-parse HEAD'));
  assert.deepEqual([read(pc, 'a.txt'), read(pc, 'both.json'), read(pc, 'c.txt'), read(pc, 'd.txt'), read(pc, 'spec.json')], ['theirs\n', '{"hub":true}\n', 'theirs\n', 'not in the way\n', '{}\n']);
  assert.equal(read(pc, 'gone.txt'), 'theirs\n', 'GitHub has a newer one, and there was nothing here to keep');
  assert.equal(sh(pc, 'git status --porcelain'), 'M d.txt\n?? spec.json');
  assert.deepEqual(r.kept.files, ['a.txt', 'both.json', 'c.txt']);
  assert.deepEqual(r.kept.files.map((f) => read(r.kept.folder, f)), ['mine\n', '{"mine":true}\n', 'changed here\n']);
  assert.equal(left().length, 3, 'one copy of each');
});

test('when the update can\'t be done after all, everything is as it was', async () => {
  const { other, pc } = setup(); who(pc);
  commit(other, 'c.txt', 'c\n', 'c'); sh(other, 'git push -q origin main'); sh(pc, 'git pull -q');
  commit(pc, 'a.txt', 'mine\n', 'pc edit');
  put(pc, 'c.txt', 'changed here\n'); put(pc, 'new.txt', 'made here\n'); put(pc, 'same.txt', 'same\n');
  commit(other, 'a.txt', 'theirs\n', 'hub edit'); commit(other, 'c.txt', 'theirs\n', 'hub c'); commit(other, 'new.txt', 'hub file\n', 'hub file'); commit(other, 'same.txt', 'same\n', 'same'); sh(other, 'git push -q origin main');
  const before = [sh(pc, 'git rev-parse HEAD'), sh(pc, 'git status --porcelain -uall')];
  const r = await pullWorkWork(full(sys()), pc, { keep: true });
  assert.equal(r.ok, false);
  assert.match(r.why, /No space left on device/);
  assert.equal(r.kept, undefined);
  assert.deepEqual([sh(pc, 'git rev-parse HEAD'), sh(pc, 'git status --porcelain -uall')], before);
  assert.deepEqual(['c.txt', 'new.txt', 'same.txt'].map((f) => read(pc, f)), ['changed here\n', 'made here\n', 'same\n']);
});

test('a file that can\'t be copied stays, and so does everything else', async () => {
  const { other, pc } = setup(); who(pc);
  put(pc, 'a.txt', 'changed here\n'); put(pc, 'new.txt', 'made here\n');
  commit(other, 'a.txt', 'theirs\n', 'hub edit'); commit(other, 'new.txt', 'hub file\n', 'hub file'); sh(other, 'git push -q origin main');
  const before = [sh(pc, 'git rev-parse HEAD'), sh(pc, 'git status --porcelain')];
  for (const copy of [() => Promise.reject(new Error('EBUSY: resource busy or locked')), async (a, b) => writeFileSync(b, 'half of it')]) {
    const r = await pullWorkWork({ ...sys(), copy }, pc, { keep: true });
    assert.equal(r.ok, false);
    assert.match(r.why, /couldn't be copied: .*\. Nothing was changed\.$/);
    assert.deepEqual([sh(pc, 'git rev-parse HEAD'), sh(pc, 'git status --porcelain')], before);
    assert.deepEqual([read(pc, 'a.txt'), read(pc, 'new.txt')], ['changed here\n', 'made here\n']);
  }
  assert.deepEqual(readdirSync(beside(pc), { recursive: true, withFileTypes: true }).filter((d) => d.isFile()), [], 'no copy that looks whole and isn\'t');
});

test('a file that is open in another program stops the update, and everything is as it was', async () => {
  const { other, pc } = setup(); who(pc);
  commit(other, 'c.txt', 'c\n', 'c'); sh(other, 'git push -q origin main'); sh(pc, 'git pull -q');
  put(pc, 'a.txt', 'changed here\n'); put(pc, 'c.txt', 'theirs\n'); put(pc, 'new.txt', 'made here\n'); put(pc, 'same.txt', 'same\n');
  for (const [f, t] of [['a.txt', 'theirs\n'], ['c.txt', 'theirs\n'], ['new.txt', 'hub file\n'], ['same.txt', 'same\n']]) commit(other, f, t, `hub ${f}`);
  sh(other, 'git push -q origin main');
  const all = ['a.txt', 'c.txt', 'new.txt', 'same.txt'], now = () => [sh(pc, 'git rev-parse HEAD'), sh(pc, 'git status --porcelain'), ...all.map((f) => read(pc, f))];
  const before = now(), real = sys();
  // One git has a version of: git can't replace it. One it doesn't: it can't be taken away.
  const open = [
    { ...real, exec: (cmd, o) => (/checkout HEAD/.test(cmd) ? Promise.resolve({ code: 1, stdout: '', stderr: "error: unable to unlink old 'a.txt': Invalid argument" }) : real.exec(cmd, o)) },
    { ...real, remove: (p) => (p === join(pc, 'same.txt') ? Promise.reject(new Error('EBUSY: resource busy or locked')) : real.remove(p)) },
  ];
  for (const s of open) {
    const r = await pullWorkWork(s, pc, { keep: true });
    assert.equal(r.ok, false);
    assert.match(r.why, /may be open in another program\. Nothing was changed\.$/);
    assert.deepEqual(now(), before);
  }
  // One that can't be put back either is said to be in the other folder.
  let copies = 0;
  const r = await pullWorkWork({ ...open[1], copy: (a, b) => (++copies > 2 ? Promise.reject(new Error('ENOSPC')) : real.copy(a, b)) }, pc, { keep: true });
  const where = r.why.match(/What was changed on this computer is in (.*)\.$/)?.[1];
  assert.equal(read(where, 'a.txt'), 'changed here\n'); assert.equal(read(where, 'new.txt'), 'made here\n');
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
