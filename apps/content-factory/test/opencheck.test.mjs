/* What the check says when the window opens (src/views/opencheck.mjs). The dialog itself is in filestab.test.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emberLine, headline, lines, settled } from '../src/views/opencheck.mjs';

const ready = { state: 'ready' };
const home = (x = {}) => ({ oneHome: true, open: true, folder: 'G:/SHULL Science', documents: 424, uploading: [], uploaded: 3, waiting: [], missingFolders: [], ...x });
const states = (l) => l.map((x) => x.state).join(' ');

test('all is well: every line has its tick, and nothing keeps the check open', () => {
  const l = lines(ready, home());
  assert.equal(states(l), 'ok ok ok');
  assert.ok(settled(l, false));
});

test('it never says a document reached Google when that could not be told', () => {
  assert.ok(!lines(ready, home({ uploaded: 0 })).some((l) => /reached Google/.test(l.text)));
});

test('documents on their way up are waited for, and no longer than the time allowed', () => {
  const l = lines(ready, home({ uploading: ['Chemistry/Unit 07/C7.1 Practice Set.docx'] }));
  assert.equal(l[1].state, 'wait');
  assert.deepEqual(l[1].names, ['C7.1 Practice Set.docx']);
  assert.equal(settled(l, false), false);
  assert.equal(settled(l, true), true, 'no one has to do anything: the status line goes on saying it');
});

test('Google Drive closed: says so first, with what waits, and claims nothing else', () => {
  const l = lines(ready, home({ open: false, uploaded: 0, waiting: ['P4.2 Quiz.docx'] }));
  assert.equal(states(l), 'bad bad');
  assert.match(l[0].text, /isn’t open/);
  assert.match(l[1].text, /1 document waiting to be saved/);
  assert.equal(settled(l, true), false);
});

test('missing unit folders can be made, and a PC that has not moved yet is shown the way', () => {
  const l = lines(ready, home({ missingFolders: ['Chemistry/Unit 09', 'Physics/Unit 05'] }));
  assert.match(l.at(-1).text, /^2 unit or section folders not made yet/);
  assert.equal(l.at(-1).act[0], 'check-folders');
  assert.equal(settled(l, true), false);
  const two = lines(ready, home({ oneHome: false }));
  assert.equal(states(two), 'todo');
  assert.equal(two[0].act[0], 'check-home');
});

test('a PC without a library is shown the way to set it up, and a personal library back to the teaching one', () => {
  const error = 'No profile is open. Create one in Settings.';
  const none = lines(ready, null, { error, library: 'none' }), own = lines(ready, null, { error, library: 'personal' });
  assert.deepEqual([states(none), none[0].act[0]], ['todo', 'check-setup']);
  assert.deepEqual([states(own), own[0].act[0]], ['todo', 'check-teaching']);
  assert.ok(![none, own].flat().some((l) => l.more.includes('profile')), 'nothing about profiles');
});

test('File Butler slow or gone: waits, then says it has not answered', () => {
  assert.equal(states(lines({ state: 'starting' }, null)), 'wait');
  assert.equal(states(lines({ state: 'starting' }, null, { late: true })), 'bad');
  assert.equal(states(lines(ready, null)), 'wait');
  assert.equal(states(lines(ready, null, { late: true })), 'bad');
  const l = lines({ state: 'closed', title: 'Nest is closed', text: '' }, null);
  assert.deepEqual(l[0].act, ['files-open', 'Start Nest']);
  assert.deepEqual(lines({ state: 'old', title: 'Nest needs an update', text: '' }, null)[0].act, ['files-open', 'Try again'], 'it runs already');
  assert.match(lines(ready, null, { error: 'SHULL Science holds teaching documents.' })[0].more, /teaching/);
});

test('WorkWork and Fenix itself have a line of their own, and only a real problem keeps the check open', () => {
  const with_ = (...also) => lines(ready, home(), { also });
  assert.equal(with_(null, undefined, false).length, 3);
  const busy = with_({ state: 'wait', text: 'Checking Ember…' });
  assert.deepEqual([settled(busy, false), settled(busy, true)], [false, true], 'a slow connection holds no one up');
  assert.ok(settled(with_({ state: 'ok', text: 'Ember is up to date' }), false));
  assert.ok(settled(with_({ state: 'note', text: 'GitHub didn’t answer' }), false));
  assert.equal(settled(with_({ state: 'bad', text: 'Ember couldn’t be brought up to date' }), true), false);
});

test('what came of bringing Ember up to date: files of this PC in its way need a hand, and are named', () => {
  const say = (r) => { const l = emberLine({ ok: false, ...r }, 'aaa'); return [l.state, l.act?.[0]]; };
  assert.deepEqual(say({ ok: true, commit: 'aaa' }), ['ok', undefined]);
  assert.match(emberLine({ ok: true, commit: 'bbb' }, 'aaa').text, /was brought up to date/);
  assert.deepEqual(say({ busy: true }), ['note', undefined]);
  assert.deepEqual(say({ offline: true, why: 'no' }), ['note', undefined]);
  assert.deepEqual(say({ why: 'fatal' }), ['bad', undefined]);
  const way = emberLine({ ok: false, inTheWay: ['templates/a/b.json'], why: '' }, 'aaa');
  assert.deepEqual([way.state, way.act[0], way.names], ['todo', 'ember-keep', ['b.json']]);
  assert.match(way.more, /^A file was changed here, and GitHub has a newer one\./);
  const kept = emberLine({ ok: true, commit: 'bbb', kept: { folder: 'C:\\K\\2026', files: ['a'] } }, 'aaa');
  assert.deepEqual([kept.state, kept.act[0], kept.folder], ['note', 'ember-kept', 'C:\\K\\2026']);
  assert.ok(kept.more.endsWith('C:\\K\\2026'));
});

test('while Fenix updates itself the check waits, however long it takes', () => {
  const l = lines({ state: 'updating', title: 'Fenix is updating…', text: 'Nothing to press.' }, null, { late: true });
  assert.equal(states(l), 'wait');
  assert.equal(l[0].act, undefined);
});

test('one sentence over the lines: what needs a hand first, then what is busy', () => {
  const say = (files, h, how) => headline(lines(files, h, how));
  assert.deepEqual(say(ready, home()), { tone: 'ok', text: 'Everything is in sync' });
  assert.deepEqual(say(ready, home(), { also: [{ state: 'note', text: 'GitHub didn’t answer' }] }), { tone: 'ok', text: 'Your documents are in sync' });
  assert.deepEqual(say(ready, home({ uploading: ['a.docx'] })), { tone: 'busy', text: 'New documents are on their way' });
  assert.equal(say(ready, null).tone, 'busy');
  assert.deepEqual(say(ready, home({ open: false }), { also: [{ state: 'wait', text: 'Checking Ember…' }] }), { tone: 'look', text: 'One thing needs a look' });
  assert.equal(say(ready, home({ open: false, waiting: ['a.docx'] })).text, '2 things need a look');
});
