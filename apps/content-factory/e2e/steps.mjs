/* What a person does in the window, for the end-to-end tests: make a document, review it, save it. */
import { go, at } from '../test/helpers.mjs';
import { until } from './pc.mjs';

/** On New: choose, press Generate. Gives the new job's id. */
export async function make(pc, page, { course, unit, sections = [], template, forms = [] }) {
  await go(page, 'create');
  await page.locator(`.cchip[data-c="${course}"]`).click();
  await page.locator(`.ucard[data-c="${course}"][data-u="${unit}"]`).click();
  for (const s of await page.locator('.sec[aria-pressed=true]').evaluateAll((l) => l.map((x) => x.dataset.code))) if (!sections.includes(s)) await page.locator(`.sec[data-code="${s}"]`).click();
  for (const s of sections) if ((await page.locator(`.sec[data-code="${s}"]`).getAttribute('aria-pressed')) !== 'true') await page.locator(`.sec[data-code="${s}"]`).click();
  const card = page.locator('.tcard', { hasText: template });
  if (!(await card.evaluate((c) => c.classList.contains('chosen')))) await card.getByRole('button', { name: 'Choose' }).click();
  for (const f of forms) await page.locator(`[data-form=${f}]`).check();
  const before = new Set(pc.jobs());
  await page.locator('.pickbar [data-act=generate]').click();
  return until('a new job folder', () => pc.jobs().find((j) => !before.has(j)));
}

/** File Butler has looked at the finished files and says they can be saved. */
export const readyToSave = (pc, id, ms = 60000) => until(`job ${id} is ready to save`, () => { const r = pc.json(id, 'receipt.json'); if (r?.state === 'blocked') throw new Error(JSON.stringify(r)); return r?.state === 'ready' && r; }, ms);

/** Open a job in Review. */
export async function review(page, id) {
  await go(page, 'review');
  await at(page, 'review');
  await page.locator(`[data-act="view-review"][data-id="${id}"]`).click();
  await page.locator(`[data-act="view-review"][data-id="${id}"][aria-current=true]`).waitFor();
}

/** Approve and save, and wait until it is in SHULL Science. */
export async function save(pc, page, id, { ms = 60000 } = {}) {
  await page.locator(`[data-act="approve-save"][data-id="${id}"]`).click();
  await until(`job ${id} is saved`, () => pc.json(id, 'receipt.json')?.state === 'filed', ms);
  await page.locator('.filecard.filed').waitFor();
  return pc.json(id, 'receipt.json');
}
