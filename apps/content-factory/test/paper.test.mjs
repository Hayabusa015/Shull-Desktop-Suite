/* The drawn sheet (create/paper.mjs): safe with any words, every piece drawn, a card shows only its first page. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paper } from '../src/create/paper.mjs';
import { KINDS, cleanBlock, cleanBlocks } from '../src/create/pageplan.mjs';

const all = (course) => ({ course, blocks: cleanBlocks(Object.keys(KINDS).map((kind) => cleanBlock({ id: kind, kind, n: KINDS[kind].n }, course)).filter(Boolean), course) });
test('every kind of piece is drawn, in every course, with a button only in the maker', () => {
  for (const course of ['physics', 'chemistry', 'geology']) {
    const t = all(course), html = paper(t, { press: 'tm-open', sel: t.blocks[0].id }), card = paper(t, { only: 1 });
    for (const b of t.blocks) assert.ok(html.includes(`data-id="${b.id}"`), `${course} ${b.kind}`);
    assert.doesNotMatch(html, /undefined|NaN|\[object/);
    assert.equal(html.match(/class="pp-g sel"/g)?.length >= 1, true);
    assert.equal(card.match(/class="pp"/g).length, 1);
    assert.doesNotMatch(card, /<button/);
  }
});
test('the words are shown as words, with small figures set low and high', () => {
  const html = paper(all('physics'), { head: { code: '1.2', unit: 1, title: 'R_x and v_{iy} in m/s^2 <img src=x onerror=alert(1)>' } });
  assert.match(html, /R<sub>x<\/sub> and v<sub>iy<\/sub> in m\/s<sup>2<\/sup> &lt;img/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /U01 \/ S1\.2/);
});
