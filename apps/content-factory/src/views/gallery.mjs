/* The template gallery: WorkWork's own rendered previews (playbook C2).
 * Part of the page: main.mjs calls install(app) where this code used to stand, so it runs in the same order as
 * before. `app` holds the page's shared state and helpers, and the functions every part of the page offers. */
import { choosePreview, hasKeys, previewImage } from '../create/gallery.mjs';
import { loader, fillButton } from '../core/ui.mjs';

export function install(app) {
  const { $, currentUnit, esc, icon, renderMain, state } = app;

  /* ---------- the template gallery (playbook C2): WorkWork's own rendered previews ---------- */
  function galleryView(course) {
    const g = state.gallery;
    if (!g) return `<h2 class="sub">Ember's templates</h2>${loader("Loading Ember's template previews…")}`;
    if (g.problem) return `<h2 class="sub">Ember's templates</h2><div class="notice">${icon('warn')}<span>${esc(g.problem)}</span></div>`;
    const keys = hasKeys(g.families);
    const cards = g.families.map((f, i) => {
      const pick = choosePreview(f, course.slug, state.variant);
      const first = pick?.item.images[0];
      const src = first && state.images.get(first);
      const chosen = state.template === f.id && !app.ownTemplate(course);
      const notes = [pick?.otherCourse ? `Example shown is from ${esc(pick.item.course[0].toUpperCase() + pick.item.course.slice(1))}.` : '',
        state.variant === 'key' && pick?.noKey ? 'No key preview for this one.' : ''].filter(Boolean).join(' ');
      return `<li class="tcard${chosen ? ' chosen' : ''}${f.built ? '' : ' unbuilt'}" style="--i:${i}">
        <button class="tprev" data-act="pages" data-fam="${esc(f.id)}" aria-label="See every page of the ${esc(f.name)} preview">
          ${src ? `<img src="${src}" alt="Page 1 of the ${esc(f.name)} preview" />` : '<span class="tload skel block" aria-label="Loading preview"></span>'}
          <span class="tpages">${icon('grid', { size: 14 })}${pick?.item.images.length ?? 0} of ${pick?.item.total ?? '?'} pages</span>
        </button>
        <div class="tbody">
          <h3>${esc(f.name)}</h3>
          <p>${esc(f.blurb)}</p>
          ${notes ? `<p class="tnote">${notes}</p>` : ''}
          <div class="trow">
            <span class="pill ${f.built ? 'ok' : 'wait'}">${f.built ? 'Ember builds this' : `Not built yet (${esc(f.status ?? 'unknown')})`}</span>
            ${fillButton(chosen ? icon('check', { size: 16 }) + 'Chosen' : 'Choose', `data-act="pick" data-fam="${esc(f.id)}" aria-pressed="${chosen}"`)}
          </div>
        </div></li>`;
    }).join('');
    const none = g.unpreviewed.map((u) => `<li class="tcard none"><div class="tbody"><h3>${esc(u.name)}</h3><p>Ember has a ${esc(u.folder)} folder but no rendered preview of it yet, so it can't be picked here.</p><span class="pill wait">No preview yet</span></div></li>`).join('');
    return `<div class="gal-head"><h2 class="sub">Ember's templates</h2>
      ${keys ? `<div class="seg" role="group" aria-label="Which pages to preview">${['student', 'key'].map((v) => `<button data-act="variant" data-v="${v}" aria-pressed="${state.variant === v}">${v === 'student' ? 'Student' : 'Key'}</button>`).join('')}</div>` : ''}</div>
      <p class="lede">Real pages from Ember's templates, tinted for ${esc(course.name)}. Click a preview to see every page.</p>
      <ul class="tgrid">${cards}${none}</ul>`;
  }

  async function loadPreviews() {
    const g = state.gallery, dir = state.checks?.workwork?.dir;
    if (!g?.families || !dir) return;
    const { course } = currentUnit();
    const need = g.families.map((f) => choosePreview(f, course.slug, state.variant)?.item.images[0]).filter((n) => n && !state.images.has(n));
    if (!need.length) return;
    for (const n of need) state.images.set(n, await previewImage(state.sys, dir, n).catch(() => ''));
    if (state.tab === 'create' && state.mode === 'ready') renderMain();
  }

  async function showPages(famId) {
    const f = state.gallery.families.find((x) => x.id === famId);
    const { course } = currentUnit();
    const pick = choosePreview(f, course.slug, state.variant);
    if (!pick) return;
    state.pages = { name: f.name, images: pick.item.images, title: pick.item.title };
    renderModal();
    const dir = state.checks.workwork.dir;
    for (const n of pick.item.images) {
      if (!state.images.has(n)) state.images.set(n, await previewImage(state.sys, dir, n).catch(() => ''));
      if (state.pages) renderModal();
    }
  }

  function renderModal() {
    let m = $('#modal');
    if (!state.pages) { m?.remove(); return; }
    if (!m) { m = document.createElement('div'); m.id = 'modal'; m.className = 'modal'; document.body.append(m); }
    const p = state.pages;
    m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(p.name)} preview">
      <div class="sheet-head"><div><strong>${esc(p.name)}</strong><span>${esc(p.title ?? '')}</span></div><button class="btn" data-act="close-pages">${icon('x', { size: 16 })}Close</button></div>
      <div class="sheet-pages">${p.images.map((n, i) => state.images.get(n) ? `<img src="${state.images.get(n)}" alt="Page ${i + 1}" />` : '<div class="tload page skel block" aria-label="Loading page"></div>').join('')}</div></div>`;
    m.querySelector('[data-act=close-pages]').focus();
  }

  Object.assign(app, { galleryView, loadPreviews, renderModal, showPages });
}
