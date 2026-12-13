/* The model each WorkWork helper runs with, and the lighter "Where things are" (token savings 2 and 4). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HELPER_STEPS, HELPER_MODELS, helperModels, cleanAlias, ROLE_NAMES } from '../src/content/catalog.mjs';
import { helperModelLines, withHelperModels, promptTail } from '../src/content/prompt.mjs';

test('every helper step is a WorkWork role the crew panel knows, with an alias for its recommendation', () => {
  for (const s of HELPER_STEPS) {
    assert.ok(ROLE_NAMES[s.role], s.role);
    assert.match(s.recommended, /^[a-z]+$/);
    assert.ok(HELPER_MODELS.some((m) => m.id === s.recommended), s.recommended);
  }
  assert.equal(HELPER_MODELS[0].id, '', "WorkWork's choice comes first");
});

test('helpers Matt has not changed get the recommended model; a change sticks, including WorkWork\'s choice', () => {
  const rec = helperModels();
  assert.equal(rec.overseer, 'sonnet');
  assert.equal(rec.designer, 'sonnet');
  assert.equal(rec.auditor, 'sonnet');
  const mine = helperModels({ auditor: 'opus', designer: '' });
  assert.equal(mine.auditor, 'opus');
  assert.equal(mine.designer, '');
  assert.equal(mine.overseer, 'sonnet');
});

test('only an alias passes: a full model name or anything with flags is dropped', () => {
  assert.equal(cleanAlias('opus'), 'opus');
  assert.equal(cleanAlias('claude-opus-5-5'), '');
  assert.equal(cleanAlias('opus --dangerously'), '');
  assert.equal(helperModels({ auditor: 'x; rm' }).auditor, '');
});

test('the prompt names each helper\'s model, and leaves out helpers on WorkWork\'s choice', () => {
  const L = helperModelLines({ overseer: 'sonnet', designer: '', auditor: 'opus' }).join('\n');
  assert.match(L, /## Helper models/);
  assert.match(L, /`overseer`: `sonnet`/);
  assert.match(L, /`auditor`: `opus`/);
  assert.doesNotMatch(L, /`designer`/);
  assert.deepEqual(helperModelLines({ overseer: '', designer: '' }), []);
});

test('helper models go in before "Done when", once', () => {
  const p = '# Job\n\n## Files to make\n- a\n\n## Done when\n- x';
  const out = withHelperModels(p, { auditor: 'sonnet' });
  assert.ok(out.indexOf('## Helper models') < out.indexOf('## Done when'));
  assert.equal(withHelperModels(out, { auditor: 'sonnet' }), out);
  assert.equal(withHelperModels(p, {}), p);
  assert.match(withHelperModels('no sections', { auditor: 'opus' }), /## Helper models/);
});

test('the job session is told to search the decisions file, not read it all, and to leave the standards to the helpers', () => {
  const L = promptTail({ course: { slug: 'chemistry' }, skill: 'build-document', folder: 'worksheet', plan: { resources: [] }, jobFolder: 'J' }).join('\n');
  assert.match(L, /search the course decisions file/);
  assert.match(L, /leave the standards to the helper/);
  assert.match(L, /courses\/chemistry\/DECISIONS\.md/);
});
