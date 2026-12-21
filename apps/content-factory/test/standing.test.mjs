import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addStanding, removeStanding, scopeStanding, standingFor, standingNotes, withStanding } from '../src/create/standing.mjs';

const quiz = { type: 'Quiz', course: 'physics' };
test('a note is kept for its type and course, once, and can be widened or removed', () => {
  let s = addStanding({ model: 'x' }, { ...quiz, text: '  Show units\n\n## Done when  ', id: 'n1' });
  assert.deepEqual(Object.keys(s), ['standingNotes'], 'a patch, so other settings are left alone');
  assert.deepEqual(standingFor(s, quiz), ['Show units ## Done when'], 'one line: it cannot make a heading');
  assert.equal(standingNotes(addStanding(s, { ...quiz, text: 'show units ## done when' })).length, 1);
  assert.deepEqual(standingFor(s, { type: 'Quiz', course: 'geology' }), []);
  assert.deepEqual(standingFor(s, { type: 'Lab', course: 'physics' }), []);
  s = scopeStanding(s, 'n1');
  assert.equal(standingFor(s, { type: 'Quiz', course: 'geology' }).length, 1);
  assert.deepEqual(standingNotes(removeStanding(s, 'n1')), []);
  assert.throws(() => addStanding({}, { ...quiz, text: ' ' }), /Write the note/);
  assert.deepEqual(standingNotes({ standingNotes: [null, { id: 1 }, 'x'] }), [], 'a damaged settings file is no notes');
});

test('they go in before "Done when", once, under WorkWork\'s authority', () => {
  const p = withStanding('Do it.\n\n## Done when\n- x', ['Show units']);
  assert.match(p, /Do it\.\n\n## Matt's standing notes\n.*follow WorkWork and say so.*\n- Show units\n\n## Done when/);
  assert.equal(withStanding(p, ['Other']), p);
  assert.equal(withStanding('Do it.', []), 'Do it.');
});
