import test from 'node:test';
import assert from 'node:assert/strict';
import { jobNews, askingIn, plainText, trayTip } from '../src/run/alerts.mjs';

const job = (id, key, name = 'Practice Set (Chemistry 6.4)') => ({ id, key, name });

test('the first look says nothing, and only a change is news', () => {
  const a = jobNews(null, [job('1', 'needs-review'), job('2', 'failed')]);
  assert.deepEqual(a.news, []);
  assert.deepEqual(jobNews(a.seen, [job('1', 'needs-review'), job('2', 'failed')]).news, []);
});

test('a job that becomes ready, fails or stops is said once, and the last one says the queue is empty', () => {
  const start = jobNews(null, [job('1', 'generating'), job('2', 'queued')]);
  const one = jobNews(start.seen, [job('1', 'needs-review'), job('2', 'generating')], { left: 1 });
  assert.deepEqual(one.news.map((n) => n.body), ['Practice Set (Chemistry 6.4) is ready to review.']);
  const two = jobNews(one.seen, [job('1', 'needs-review'), job('2', 'failed', 'Lab (Physics 1.2)')], { left: 0 });
  assert.equal(two.news.length, 1);
  assert.equal(two.news[0].tone, 'bad');
  assert.match(two.news[0].body, /^Lab \(Physics 1\.2\) stopped with an error.*Nothing else is waiting in the queue\.$/);
});

test('steps in between, a filed job and a job made on another PC are not news', () => {
  const start = jobNews(null, [job('1', 'needs-review')]);
  assert.deepEqual(jobNews(start.seen, [job('1', 'filing')]).news, []);
  assert.deepEqual(jobNews(start.seen, [job('1', 'filed')]).news, []);
  assert.deepEqual(jobNews(start.seen, [job('1', 'needs-review'), job('9', 'needs-review')]).news, []);
});

const dialog = (q, after = '') => `\u001b[2J\u001b[1;1H\u001b[1mBash command\u001b[0m\r\n│ python build.py │\r\n\u001b[36m${q}\u001b[0m\r\n\u001b[34m❯\u001b[1C1.\u001b[1CYes\u001b[0m\r\n  2. Yes, and don't ask again for python commands\r\n  3. No, and tell Claude what to do differently (esc)\r\n${after}`;

test('a question in the terminal is found, in Claude Code and in Codex', () => {
  assert.equal(askingIn(dialog('Do you want to proceed?')), 'Do you want to proceed?');
  assert.equal(askingIn(dialog('Do\u001b[1Cyou\u001b[1Cwant to create P1.2 Practice Set.docx?')), 'Do you want to create P1.2 Practice Set.docx?');
  assert.equal(askingIn('Would you like to run the following command?\n\n$ git status\n\n› 1. Yes, proceed (y)\n  2. No (esc)\n'), 'Would you like to run the following command?');
  assert.equal(askingIn('❯ 1. Yes\n  2. No\n'), 'It needs a yes or no.');
});

test('an answered question, plain work and an empty terminal are not questions', () => {
  assert.equal(askingIn(dialog('Do you want to proceed?', `${'Building the practice set. '.repeat(40)}\n`)), '');
  assert.equal(askingIn('1. Yes, water is polar.\nSaved 2 files.\n'), '');
  assert.equal(askingIn(''), '');
  assert.equal(askingIn(null), '');
});

test('window titles and colours are left out of the text', () => {
  assert.equal(plainText('\u001b]0;claude\u0007\u001b[31mred\u001b[0m'), 'red');
});

test('the tray line fits and says the most useful thing first', () => {
  assert.equal(trayTip({}), 'Nothing running');
  assert.equal(trayTip({ running: 'Practice Set (Chemistry 6.4)', waiting: 2, review: 1 }), 'Making Practice Set (Chemistry 6.4) · 2 in line · 1 to review');
  assert.match(trayTip({ running: 'x', asking: true }), /^Waiting for your answer/);
  assert.ok(trayTip({ running: 'x'.repeat(200) }).length <= 100);
});
