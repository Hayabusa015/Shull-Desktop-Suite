/* Layout regressions use the published page and an in-memory desktop. No real files or commands. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { go } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const map = JSON.parse(readFileSync(join(here, '../publish.json'), 'utf8')).files;
const pack = JSON.parse(readFileSync(join(root, 'packages/rule-pack/rule-pack.json'), 'utf8'));
const ticket = JSON.parse(readFileSync(join(root, 'packages/generation-schema/examples/ticket-new.json'), 'utf8'));
const require = createRequire(import.meta.url);
let server, browser, url;
before(async () => {
  server = createServer((req, res) => {
    const path = new URL(req.url, 'http://local').pathname.slice(1) || 'index.html';
    const file = map.find((f) => f.as === path);
    if (!file) return res.writeHead(404).end();
    res.setHeader('content-type', ({ js: 'text/javascript', webp: 'image/webp', png: 'image/png', mp3: 'audio/mpeg', css: 'text/css', mjs: 'text/javascript', html: 'text/html', svg: 'image/svg+xml' })[path.split('.').pop()] || 'text/plain');
    res.end(readFileSync(join(root, file.path)));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${server.address().port}`;
  browser = await require('playwright').chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections(); await new Promise((ok) => server.close(ok)); });

async function open({ limits = null, scale = 1 } = {}) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, colorScheme: 'dark', reducedMotion: 'reduce', deviceScaleFactor: scale });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Isolate curriculum loading only: use the committed rule pack, without fetching or altering WorkWork.
  await page.route('**/src/core/workwork.mjs', async (route) => {
    const original = readFileSync(join(here, '../src/core/workwork.mjs'), 'utf8').replace('export async function loadCourses(', 'async function unusedLoadCourses(');
    await route.fulfill({ contentType: 'text/javascript', body: `${original}\nexport async function loadCourses() { return { ...${JSON.stringify(pack)}, origin: {dir:'/preview/WorkWork', localChanges:false}, naming: { documentName: () => 'Preview document.docx' } }; }` });
  });
  await page.addInitScript({ content: readFileSync(join(here, 'fakedb.mjs'), 'utf8').replace('export function fakeDb', 'function fakeDb') + `
    const db = fakeDb();
    const files = new Map([['/preview/.config/shull-content-factory/settings.json', JSON.stringify({setupDone:true, workwork:'/preview/WorkWork', outbox:'/preview/outbox'})]]);
    const ticket = ${JSON.stringify(ticket)};
    const jobDir = '/preview/outbox/' + ticket.jobId;
    files.set(jobDir + '/job.json', JSON.stringify(ticket));
    files.set(jobDir + '/prompt.md', 'Preview only; no generation is started.');
    files.set('/preview/outbox/library-index.json', JSON.stringify({kind:'library-index', writtenAt:ticket.createdAt, libraryRoot:'/preview/library', resources:[{
      resourceId:'layout-resource', course:'physics', unit:1, scope:'section', sections:['1.2'], type:'Practice_Set',
      title:'Acceleration and motion: interpreting graphs and explaining changes in velocity',
      files:[{role:'student',format:'docx',revisionId:'layout-revision',path:'Physics/P1.2 Practice Set.docx'}]
    }]}));
    const desktop = {
      install:{state:async()=> 'installed'}, permissions:{state:async()=> 'granted'},
      os:{platform:async()=> 'linux',homedir:async()=> '/preview',hostname:async()=> 'Layout preview'},
      app:{dock:{setIcon:async()=>({written:true})}}, window:{setOptions:async()=>({applied:'now'})},
      fs:{exists:async p=>files.has(p)||p==='/preview/outbox'||p.startsWith('/preview/WorkWork'),
        readFile:async p=>{if(files.has(p))return files.get(p);throw Error('No preview file: '+p)},
        writeFile:async(p,t)=>files.set(p,t),rename:async(a,b)=>{files.set(b,files.get(a));files.delete(a)},
        readdir:async p=>p==='/preview/outbox'?[{name:ticket.jobId,isDirectory:true}]:[],mkdir:async()=>{}},
      childProcess:{exec:async c=>({code:0,stdout:c.includes('--version')?'3.2.1':c.includes('rev-parse')?'preview':'',stderr:''})},
      pty:{spawn:()=>{throw Error('Layout tests must not start a job');}},
      shell:{openPath:async()=>{},showItemInFolder:async()=>{}}
    };
    window.__limits = ${JSON.stringify(limits)};
    if (window.__limits) {
      const plain = desktop.childProcess.exec;
      window.__asked = [];
      desktop.childProcess.exec = async (c, o) => {
        if (c.includes('/usage')) { window.__asked.push('claude'); return {code:0,stderr:'',stdout:window.__limits.claude}; }
        return c === 'codex login status' ? {code:0,stdout:'Logged in using ChatGPT',stderr:''} : plain(c, o);
      };
      desktop.childProcess.spawn = (cmd) => {
        const hear = [], say = (m) => setTimeout(() => hear.forEach((f) => f(JSON.stringify(m) + '\\n')), 5);
        if (cmd === 'codex app-server') window.__asked.push('codex');
        return { pid: Promise.resolve(1), stdout: {on:(_, f) => hear.push(f)}, stderr: {on(){}}, on(){}, kill: async () => { window.__asked.push('ended'); },
          stdin: { end: async () => {}, write: async (l) => { const m = JSON.parse(l); if (cmd !== 'codex app-server') return; if (m.id === 1) say({id:1,result:{}}); if (m.id === 2) say({id:2,result:{rateLimits:window.__limits.codex}}); } } };
      };
    }
    window.claude={use:async n=>n==='desktop'?desktop:n==='db'?db.db:n==='user'?{id:async()=> 'layout-user'}:null};
  ` });
  await page.goto(url);
  await page.locator('.cchip').first().waitFor();
  return { page, errors };
}
async function capture(page, name) {
  if (!process.env.SHOT_DIR) return;
  mkdirSync(process.env.SHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(process.env.SHOT_DIR, `${name}.png`) });
}
async function fits(page, label) {
  // Resize handlers align the animated tab marker on the next rendered frame.
  await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))));
  const nav = await page.locator('#tabs').evaluate(el => ({width:el.clientWidth, scroll:el.scrollWidth}));
  assert.ok(nav.scroll <= nav.width + 1, `${label}: navigation clipped ${JSON.stringify(nav)}`);
  const overflow = await page.locator('#main').evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth }));
  assert.ok(overflow.scroll <= overflow.width + 1, `${label}: main overflows ${JSON.stringify(overflow)}`);
  const clipped = await page.locator('.btn, .khead, .xslide, .page-title, .check, .seg-pill').evaluateAll((els) => els.filter(el => el.getClientRects().length && (el.scrollWidth > el.clientWidth + 2 || el.matches("button") && el.scrollHeight > el.clientHeight + 2)).map(el => ({class: el.className, text: el.textContent.slice(0, 80)})));
  assert.deepEqual(clipped, [], `${label}: clipped controls`);
}

const NAMES = { create: 'New', map: 'Unit map', curriculum: 'Curriculum', queue: 'Queue', review: 'Review', library: 'Revise', rules: 'Courses and names', settings: 'General' };
test('desktop views reflow when resized, with readable controls and no page overflow', async () => {
  const { page, errors } = await open();
  try {
    for (const [width, height] of [[1360, 860], [1320, 860], [1040, 830], [1024, 800], [800, 700], [560, 800], [390, 800], [320, 800], [1360, 860]]) {
      await page.setViewportSize({ width, height });
      for (const tab of ['create', 'map', 'curriculum', 'queue', 'review', 'library', 'rules', 'settings']) {
        await go(page, tab);
        await capture(page, `${process.env.SHOT_PREFIX || "after"}-${tab}-${width}`);
        await fits(page, `${tab} ${width}`);
        assert.equal(await page.locator('#main').evaluate(el => el.scrollTop), 0, 'changing tabs starts at the heading');
        assert.equal(await page.getByRole('button', { name: NAMES[tab], exact: true }).count(), 1, 'the open screen keeps its name in the menu');
      }
    }
    await page.emulateMedia({colorScheme:'light'});
    await page.setViewportSize({width:560,height:500});
    await fits(page, 'light short window');
    await capture(page, 'light-short-window');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('exam sliders and planner remain usable at narrow widths and after resizing', async () => {
  const { page, errors } = await open();
  try {
    await page.getByRole('button', {name:'Midterm', exact:true}).click();
    await page.locator('.kcard').first().waitFor();
    for (const width of [1360, 1024, 560, 390, 320]) {
      await page.setViewportSize({width, height:800});
      await capture(page, `${process.env.SHOT_PREFIX || "after"}-exam-${width}`);
      await fits(page, `exam ${width}`);
      await page.locator('.kcard').first().scrollIntoViewIfNeeded();
      await capture(page, `exam-controls-${width}`);
      const range = page.locator('input[type="range"]').first();
      await range.focus();
      const value = await range.inputValue();
      await range.press('ArrowRight');
      assert.equal(Number(await range.inputValue()), Math.min(Number(value) + 1, Number(await range.getAttribute('max'))));
      const fill = await range.evaluate(el => el.style.getPropertyValue('--range-fill'));
      assert.ok(fill.endsWith('%'), 'slider fill follows keyboard changes');
    }
    await go(page, 'planner');
    const year = new Date().getFullYear();
    await page.getByLabel('First day').fill(`${year}-01-01`);
    await page.getByLabel('Last day').fill(`${year}-12-31`);
    await page.getByRole('button', {name:'Create the year',exact:true}).click();
    await page.locator('form[data-form="pl-class"]').getByLabel('Name').fill('Chemistry – Principles and Applications');
    await page.getByRole('button', {name:'Add class',exact:true}).click();
    await page.locator('table.week').waitFor();
    for (const width of [1360, 1024, 560, 390, 320]) {
      await page.setViewportSize({width,height:800});
      await capture(page, `${process.env.SHOT_PREFIX || "after"}-planner-${width}`);
      await fits(page, `planner ${width}`);
      const grid = await page.locator('table.week').boundingBox();
      assert.ok(grid.width >= 760, 'calendar days stay readable in their horizontal scroll area');
    }
    await page.emulateMedia({colorScheme:'light'});
    await page.setViewportSize({width:560,height:500});
    await fits(page, 'light short window');
    await capture(page, 'light-short-window');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('Queue paths wrap with fallback fonts in a narrow window', async () => {
  const { page, errors } = await open();
  try {
    await page.addStyleTag({ content: ':root { --font-body: Arial, sans-serif; --font-display: Arial, sans-serif; }' });
    await page.setViewportSize({ width: 320, height: 600 });
    await go(page, 'queue');
    // The job's row opens, and Run details in it says where its folder is.
    if (!await page.locator('.qrow.open').count()) await page.locator('.qitem').first().click();
    await page.locator('.qrow.open [data-act=watch-job]').click();
    await page.locator('.qrow.open #qfoot').waitFor();
    await fits(page, 'fallback Queue');
    const foot = await page.locator('#qfoot').evaluate(el => ({width:el.clientWidth, scroll:el.scrollWidth}));
    assert.ok(foot.scroll <= foot.width + 1, 'the job folder path wraps inside its panel');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test("the plans' limits show at the foot of the menu, and a press reads them again", async () => {
  const soon = new Date(Date.now() + 2 * 3600e3), later = new Date(Date.now() + 4 * 864e5);
  const said = (d) => `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()} at ${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${d.getHours() < 12 ? 'am' : 'pm'}`;
  const report = (five, week) => `Current session: ${five}% used · resets ${said(soon)} (UTC)\nCurrent week (all models): ${week}% used · resets ${said(later)} (UTC)\n`;
  const codex = { primary: { usedPercent: 81, windowDurationMins: 300, resetsAt: Math.round(soon / 1000) }, secondary: { usedPercent: 12, windowDurationMins: 10080, resetsAt: Math.round(later / 1000) } };
  const { page, errors } = await open({ limits: { claude: report(38, 93), codex }, scale: process.env.SHOT_DIR ? 2 : 1 });
  try {
    const card = page.locator('#limits');
    await page.waitForFunction(() => document.querySelectorAll('#limits .limwho').length === 2 && !document.querySelector('#limits').textContent.includes('Checking'));
    assert.deepEqual(await card.locator('.lim b').allTextContents(), ['62%', '7%', '19%', '88%']);
    assert.deepEqual(await card.locator('.lim').evaluateAll((l) => l.map((x) => x.dataset.level)), ['ok', 'low', 'warn', 'ok']);
    assert.match(await card.locator('.lim').first().getAttribute('title'), /^Claude, 5 hours: 62% left, starts over /);
    const tall = await card.locator('.limbar').evaluateAll((l) => l.map((x) => Math.round((100 * x.firstElementChild.getBoundingClientRect().height) / x.clientHeight)));
    [62, 7, 19, 88].forEach((want, i) => assert.ok(Math.abs(tall[i] - want) <= 1, `bar ${i}: ${tall[i]}%, not ${want}%`));
    await capture(page, 'limits');
    for (const width of [1360, 1000]) for (const height of [860, 640]) {
      await page.setViewportSize({ width, height });
      const cut = await card.locator('.lim').evaluateAll((l) => l.filter((x) => [...x.children].some((c) => !c.matches('.sr-only') && c.offsetWidth > x.clientWidth)).map((x) => x.textContent));
      assert.deepEqual(cut, [], `${width}x${height}: cut off`);
      const [a, b] = [await card.boundingBox(), await page.locator('#status').boundingBox()];
      assert.ok(a.y + a.height <= b.y, 'above the status, not over it');
      assert.ok(b.y + b.height <= height, `${width}x${height}: the status is off the bottom (${Math.round(b.y + b.height)})`);
      await capture(page, `limits-${width}x${height}`);
    }
    await page.evaluate((r) => { window.__limits.claude = r; }, report(0, 94));
    await card.click();
    await page.waitForFunction(() => document.querySelector('#limits .lim b').textContent === '100%');
    assert.ok(await card.locator('.lim').first().evaluate((x) => x.querySelector('b').offsetWidth <= x.clientWidth), 'a full bar\'s 100% fits the narrow menu');
    // Codex stops answering: its last figures stay for now, and nothing is made up.
    await page.evaluate(() => { window.__limits.codex = null; });
    await page.waitForFunction(() => !document.querySelector('#limits').textContent.includes('Checking'));
    await card.click();
    await page.waitForFunction(() => window.__asked.filter((x) => x === 'ended').length === 3 && !document.querySelector('#limits').textContent.includes('Checking'));
    assert.equal(await card.locator('.lim b').nth(2).textContent(), '19%');
    await page.setViewportSize({ width: 560, height: 800 });
    assert.equal(await card.isVisible(), false, 'not in the narrow bar');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('the template maker reflows with every kind of piece on the page, and its drawn pages hold their pieces', async () => {
  const { page, errors } = await open();
  try {
    await go(page, 'create');
    await page.getByRole('button', { name: 'Make a template' }).click();
    await page.locator('[data-act=tm-course][data-c=chemistry]').click();
    await fits(page, 'start');
    await page.getByRole('button', { name: 'Start blank' }).click();
    // Every piece it offers, once.
    for (const k of await page.locator('[data-act=tm-add]').evaluateAll((els) => els.map((e) => e.dataset.k))) await page.locator(`[data-act=tm-add][data-k=${k}]`).click();
    for (const [width, height] of [[1360, 860], [1024, 800], [800, 700], [560, 800], [390, 800], [320, 800]]) {
      await page.setViewportSize({ width, height });
      await fits(page, `maker ${width}`);
      await capture(page, `maker-${width}`);
    }
    await page.setViewportSize({ width: 1360, height: 860 });
    // What is drawn takes the room the count gives it: nothing reaches the footer of its page.
    const past = await page.locator('#tm-paper .pp').evaluateAll((pages) => pages.map((p) => p.querySelector('.pp-body').getBoundingClientRect().bottom - p.querySelector('.pp-foot').getBoundingClientRect().top));
    assert.ok(past.length >= 2 && past.every((d) => d < 12), `past the footer by ${past}`);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
