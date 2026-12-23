/* The whole window with File Butler connected to it, which the other window tests don't have: what File Butler says
 * about itself and what it lists as saved are both there. A stand-in answers for
 * File Butler (fixtures/fake-butler.mjs); e2e/ has the pieces for the same with the real program. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PC, servePage, launchBrowser } from '../e2e/pc.mjs';
import { go, workworkDir } from './helpers.mjs';

const ww = workworkDir();
let site, browser;
before(async () => { site = await servePage(); browser = await launchBrowser(); });
after(async () => { await browser?.close(); site?.close(); });

const doc = (n, title) => ({
  resourceId: `01M8VMHBR0W5BJ7QTCDTF1WCM${n}`, title, course: 'physics', scope: 'section', unit: 1, sections: ['1.2'], type: 'Practice_Set',
  files: [{ role: 'student', version: '', topic: 'acceleration', format: 'pdf', path: `Physics/Unit 01/${title}.pdf`, revisionId: '01M8VMPVH0WT67G4QRED9CZZGC', sha256: null }],
});

test('Revise lists what is saved while File Butler is connected, and something saved meanwhile comes on by itself', { skip: ww ? false : 'no WorkWork checkout' }, async () => {
  const pc = new PC({ name: 'pc', base: mkdtempSync(join(tmpdir(), 'cf-together-')), url: site.url, browser });
  const list = (resources) => writeFileSync(join(pc.outbox, 'library-index.json'), JSON.stringify({ schema: 'shull.generation/1', kind: 'library-index', writtenAt: '2026-12-22T12:00:00Z', libraryRoot: pc.science, resources }));
  for (const d of [pc.outbox, pc.data]) mkdirSync(d, { recursive: true });
  writeFileSync(join(pc.settings, 'settings.json'), JSON.stringify({ workwork: ww, outbox: pc.outbox, claude: fileURLToPath(new URL('fixtures/fake-claude.mjs', import.meta.url)), setupDone: true }));
  writeFileSync(join(pc.data, 'bridge.json'), JSON.stringify({ protocol: 1, version: '0.9.0', program: fileURLToPath(new URL('fixtures/fake-butler.mjs', import.meta.url)), startedAt: 'one' }));
  list([doc('9', 'P1.2 Practice Set - Acceleration')]);
  try {
    const { page, errors } = await pc.openWindow({ exec: (l) => (/^git .*(fetch origin|merge --ff-only|rebase)/.test(l) ? { stdout: 'Already up to date.' } : null) }); // this computer's own WorkWork is left as it is
    // File Butler has said where the library is: that must not take the place of what is in it.
    await page.locator('#status', { hasText: 'Everything is in Google Drive' }).waitFor();
    await go(page, 'library');
    await page.locator('.libitem').first().waitFor();
    assert.equal(await page.locator('.libitem').count(), 1);
    list([doc('9', 'P1.2 Practice Set - Acceleration'), doc('A', 'P1.2 Practice Set - Speeding Up')]);
    await page.locator('.libitem', { hasText: 'Speeding Up' }).waitFor({ timeout: 9000 });

    // Search everything: what the page knows itself, then File Butler's answers.
    const find = async (text) => { await page.keyboard.press('Control+k'); await page.locator('#find-q').fill(text); };
    const row = (text) => page.locator('#find-list [role=option]', { hasText: text });
    await find('accel');
    await row('P1.2 Practice Set - Acceleration.pdf').waitFor();
    assert.deepEqual(await page.locator('#find-list .side-label').allInnerTexts().then((all) => all.map((x) => x.toLowerCase())), ['units and sections', 'files', 'inside documents']);
    assert.equal(await row('2.2 Quiz.docx').locator('.fsnip').innerHTML(), 'the <mark>acceleration</mark> of a &lt;cart&gt;');
    assert.equal(await page.locator('#find-note').innerText(), '2 documents are still being read.');
    assert.equal(await row('1.2').first().getAttribute('aria-selected'), 'true');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
    await page.locator('.tcard').first().waitFor(); // a section: a new document for it
    await find('phys u2'); await row('Physics Unit 2').click();
    await page.locator('h2', { hasText: 'Physics · Unit 2' }).waitFor(); // a unit: its page on the unit map
    await find('queue'); await page.keyboard.press('Enter');
    await page.locator('h1', { hasText: 'Queue' }).waitFor();
    assert.deepEqual(errors.filter((e) => !/not in the stand-in/.test(e)), []);
    await page.close();
  } finally {
    for (const c of pc.kids) c.kill('SIGKILL');
  }
});

// `state` is one bag for the whole page. On 22 December 2026 views/files.mjs kept which library is open under the name
// main.mjs used for what is saved in it, and Revise stayed empty.
test("what the page keeps about File Butler is set in views/files.mjs only", () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url)), set = /(?<![\w.])state\.(\w+)\s*(?:=(?![=>])|\?\?=|\|\|=)/g;
  const names = (f) => new Set([...readFileSync(join(src, f), 'utf8').matchAll(set)].map((m) => m[1]));
  const mine = names('views/files.mjs');
  assert.ok(mine.has('home') && mine.has('openLibrary'));
  for (const f of readdirSync(src, { recursive: true }).map((x) => x.replaceAll('\\', '/')).filter((x) => x.endsWith('.mjs') && x !== 'views/files.mjs')) {
    assert.deepEqual([...names(f)].filter((n) => mine.has(n)), [], `${f} sets a name that views/files.mjs keeps for itself`);
  }
});
