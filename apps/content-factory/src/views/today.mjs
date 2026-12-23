/* The Today screen: what is waiting on Matt, and what the next two teaching days still need
 * (today/today.mjs works it out). install(app) puts todayView, todayAct and today's data on `app`. */
import { APP } from '../core/name.mjs';
import { courseList } from '../core/workwork.mjs';
import { nextDays, toMake, comingUp, waitingOn, fileToOpen, notMade } from '../today/today.mjs';
import { lessonTitle } from '../planner/plannerview.mjs';
import { lessonNote } from '../planner/planner.mjs';
import { statusInfo } from '../review/unitmap.mjs';
import { typeLabel } from '../create/pick.mjs';
import { planJob, buildTicket, buildPrompt } from '../create/job.mjs';
import { unitForms, templateLabel } from '../create/wholeunit.mjs';
import { templateFor } from '../content/templates.mjs';

export function install(app) {
  const { $, esc, icon, keep, renderMain, state, toast } = app;
  const go = (tab) => app.show(tab);
  const longDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const shortDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  let made = []; // what the page's Make buttons stand for, by position

  /** Everything the page shows, as it stands now. */
  function today() {
    const data = app.mapData(), P = state.planner, st = P.ready && !P.unavailable ? P.session?.state : null;
    const jobs = (state.ctl?.jobs ?? []).filter((j) => !app.jobHidden(j)).map((j) => {
      const t = app.jobTitle(j.ticket), d = state.reviews?.[j.ticket.jobId];
      return { id: j.ticket.jobId, name: `${t.title} · ${t.where}`, key: d?.sentBackAs ? 'sent-back' : state.ctl.statusOf(j).key, decided: !!d };
    });
    const iso = app.todayIso(), plan = st?.year ? { year: st.year, lessons: st.lessons, today: iso, data } : null;
    const days = plan ? nextDays(plan) : [];
    return { iso, days, waiting: waitingOn(jobs, state.asking, state.inboxCount), year: st?.year ?? null, soon: plan && days.length ? comingUp({ ...plan, after: days.at(-1).date }) : [] };
  }

  const WAIT = { asking: ['Answer it', 'warn'], stuck: ['See what happened', 'warn'], review: ['Review it', 'review'], inbox: ['Sort them', 'inbox'] };
  function waitingHtml(list) {
    if (!list.length) return '';
    return `<section class="td-wait"><h2 class="sub">Waiting on you</h2><ul class="td-list">${list.map((w) => `<li class="${w.kind}">${icon(WAIT[w.kind][1], { size: 18 })}
      <span><b>${esc(w.name)}</b><span class="muted">${esc(w.say)}</span></span>
      <button type="button" class="btn press${w.kind === 'asking' ? ' primary' : ''}" data-act="td-job" data-kind="${w.kind}" data-id="${esc(w.id)}">${WAIT[w.kind][0]}</button></li>`).join('')}</ul></section>`;
  }

  /** One lesson: what it needs, and the files that are already there to open or print. */
  function lessonHtml({ lesson, needs, docs, bare }, courses) {
    const s = lesson.section, sec = s?.code ? courses.find((c) => c.slug === s.course)?.units.find((u) => u.number === s.unit)?.sections.find((x) => x.code === s.code) : null;
    const title = lessonTitle(lesson, courses), where = s?.code ? `${s.code}${sec ? ` ${sec.title}` : ''}` : '';
    const btns = (r, name) => {
      const open = fileToOpen(r), key = fileToOpen(r, 'key');
      return `<span class="td-doc">${open ? `<button type="button" class="btn sm press" data-act="td-open" data-res="${esc(r.resourceId)}" title="${esc(r.title)}">${esc(name)}</button>` : ''}${key ? `<button type="button" class="btn sm press" data-act="td-open" data-res="${esc(r.resourceId)}" data-role="key" title="${esc(`${r.title}: the key`)}">Key</button>` : ''}</span>`;
    };
    // A need that is filed has its file to open right there; anything else filed for the section comes after.
    const used = new Set();
    const need = needs.map((x) => {
      const mine = x.have ? docs.filter((r) => x.types.includes(r.type) && !used.has(r.resourceId)) : [];
      mine.forEach((r) => used.add(r.resourceId));
      const st = x.have ? (mine.length ? mine.map((r) => btns(r, mine.length > 1 || r.type !== x.types[0] ? `Open ${typeLabel(r.type).toLowerCase()}` : 'Open')).join('') : '<span class="muted">ready</span>') : `<span class="muted">${x.key === 'not-started' ? 'not made yet' : esc(statusInfo(x.key).label.toLowerCase())}</span>${x.key === 'attention' ? `<button type="button" class="btn sm press" data-act="td-job" data-kind="stuck" data-id="${esc(x.jobId)}">See what happened</button>` : ''}`;
      return `<li class="${x.have ? 'have' : x.key === 'not-started' ? 'miss' : 'way'}"><i class="dotn"></i><span>${esc(x.label)}</span>${st}</li>`;
    }).join('');
    const files = docs.filter((r) => !used.has(r.resourceId)).map((r) => btns(r, typeLabel(r.type))).join('');
    return `<div class="td-lesson"><button type="button" class="linklike td-title" data-act="pl-day" data-date="${esc(lesson.date ?? '')}" title="Open this day in the Planner">${esc(title)}</button>
      ${where && !title.startsWith(s.code) ? `<p class="muted">${esc(where)}</p>` : ''}
      ${need ? `<ul class="td-need">${need}</ul>` : bare ? `<p class="muted">Nothing is saved for ${esc(s.code)} yet.</p>` : ''}
      ${files ? `<div class="td-files"><span class="muted">${need ? 'Also saved:' : `Saved for ${esc(s.code)}:`}</span>${files}</div>` : ''}</div>`;
  }

  function dayHtml(d, courses) {
    const make = toMake([d]), at = made.push(make) - 1;
    const name = d.isToday ? 'Today' : d.isTomorrow ? 'Tomorrow' : 'Next teaching day';
    return `<section class="fenix-day"><div class="gal-head"><h2 class="sub">${name}<span class="muted"> · ${esc(longDay(d.date))}</span></h2>
        ${make.length ? `<button type="button" class="btn primary press" data-act="td-make-all" data-at="${at}" ${state.generating || !state.ctl ? 'disabled' : ''}>${icon('pulse', { size: 16 })}${make.length === 1 ? `Make the missing ${esc(make[0].label.toLowerCase())}` : `Make the ${make.length} missing documents`}</button>` : ''}</div>
      <div class="td-day">${d.rows.map((r) => `<div class="card td-class" data-course="${esc(r.cls.course)}"><h3><i class="cdot"></i>${esc(r.cls.name)}</h3>
        ${r.lessons.length ? r.lessons.map((l) => lessonHtml(l, courses)).join('') : `<p class="muted">Nothing planned.</p><button type="button" class="btn press" data-act="td-plan" data-class="${esc(r.cls.id)}" data-date="${esc(d.date)}">Plan it</button>`}</div>`).join('')}</div></section>`;
  }

  /** The page's first line: the answer, before any detail. */
  function headline(t) {
    if (!t.year) return t.waiting.length ? `${n(t.waiting.length, 'thing is', 'things are')} waiting on you.` : 'Nothing is waiting on you.';
    const miss = toMake(t.days).length, way = new Set(t.days.flatMap((d) => d.rows.flatMap((r) => r.lessons.flatMap((l) => l.needs.filter((x) => !x.have && !['not-started', 'attention'].includes(x.key)).map((x) => x.jobId))))).size;
    const empty = t.days.reduce((a, d) => a + d.rows.filter((r) => !r.lessons.length).length, 0);
    const bits = [t.waiting.length && `${n(t.waiting.length, 'thing is', 'things are')} waiting on you`, miss && `${n(miss, 'document is', 'documents are')} still to make`, way && `${n(way, 'document is', 'documents are')} on the way`, empty && `${n(empty, 'class has', 'classes have')} nothing planned`].filter(Boolean);
    if (!bits.length) return t.days.length ? 'You are ready for the next two teaching days.' : 'No teaching days are left this year.';
    return `${bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits.at(-1)}` : bits[0]}.`;
  }

  function todayView() {
    const P = state.planner;
    if (!P.ready) app.openPlanner();
    made = [];
    const t = today(), courses = state.pack ? courseList(state.pack) : [];
    if (P.ready) keep('hasPlan', !!t.year?.classes.length); // with a plan, the app opens here next time
    const plan = !P.ready ? '<p class="loading">Opening your plans…</p>'
      : P.unavailable ? `<div class="notice">${icon('info')}<span>${esc(P.unavailable)}</span></div>`
      : !t.year ? `<div class="card td-start"><p><strong>Add your school year to see each day here.</strong> Once your classes and lessons are in the Planner, this page shows what tomorrow needs and makes what's missing.</p><button type="button" class="btn primary press" data-act="pl-open-tab">Open the Planner</button></div>`
      : t.days.map((d) => dayHtml(d, courses)).join('') || '<p class="muted">No teaching days are left this year.</p>';
    const soonAt = made.push(t.soon) - 1;
    const secTitle = (x) => courses.find((c) => c.slug === x.course)?.units.find((u) => u.number === x.unit)?.sections.find((s) => s.code === x.code)?.title ?? '';
    const soon = t.soon.length ? `<section><h2 class="sub">Still to make in the next two weeks</h2><ul class="td-list">${t.soon.map((x, i) => `<li data-course="${esc(x.course)}"><i class="cdot"></i><span><b>${esc(x.label)} for ${esc(x.code)}</b><span class="muted">${esc(secTitle(x))} · needed ${esc(shortDay(x.date))}</span></span>
      <button type="button" class="btn press" data-act="td-make" data-at="${soonAt}" data-i="${i}">Make it</button></li>`).join('')}</ul></section>` : '';
    return `<div class="today"><h1 class="page-title">Today</h1><p class="lede">${esc(P.ready ? headline(t) : longDay(t.iso))}</p>${waitingHtml(t.waiting)}<div class="fenix-days">${plan}</div>${soon}</div>`;
  }

  /** Put these documents in the queue, one job each, named and built exactly as Create does it. */
  async function makeAll(list) {
    const outbox = state.checks?.outbox?.dir ?? '', sep = state.sys?.sep ?? '/';
    const failed = [];
    let done = 0;
    for (const x of list) try {
      const course = courseList(state.pack).find((c) => c.slug === x.course), unit = course?.units.find((u) => u.number === x.unit);
      if (!unit?.sections.some((s) => s.code === x.code)) throw new Error(`${x.code} isn't in WorkWork's ${x.course} units any more. Fix the lesson in the Planner.`);
      const f = state.gallery?.families?.find((g) => g.id === x.family), family = { id: x.family, name: f?.name ?? templateLabel(x.family), folder: f?.folder ?? x.family };
      const ok = await app.runGenerate(({ pulled, jobId, createdAt }) => {
        const plan = planJob({ pack: state.pack, course, unit, codes: [x.code], split: 'each', familyId: x.family, forms: unitForms(x.family), libreoffice: !!state.checks?.libreoffice?.ok });
        if (plan.problems.length) throw new Error(plan.problems.join(' '));
        const earlier = app.earlierFor({ course, unit, codes: [x.code], type: templateFor(x.family).type });
        const typed = app.notesFor(course, unit).sections?.[x.code]?.trim();
        return {
          ticket: buildTicket({ plan, pack: state.pack, course, unit, familyId: x.family, jobId, createdAt, pulled, device: state.device }),
          prompt: buildPrompt({ earlier, sep, family, course, unit, plan, notes: { overall: '', sections: { [x.code]: typed || lessonNote(x.lesson) } }, jobFolder: `${outbox}${sep}<job-id>` }),
          copies: app.earlierCopiesFor(earlier),
        };
      }, () => { if (state.tab === 'today') renderMain(); }, 'td-make-all');
      if (!ok) return; // WorkWork moved on: the message says to check and press again
      done += 1;
    } catch (e) { // one that can't be made doesn't hold up the rest
      failed.push({ label: x.label, code: x.code, why: String(e?.message ?? e) });
    }
    if (failed.length) throw new Error(notMade(failed, done));
    if (done > 1) toast(`${done} documents are in the queue.`, { tone: 'ok' });
  }

  /** The Today screen's buttons. Returns true when it handled the press. */
  async function todayAct(act, b) {
    if (!act?.startsWith('td-')) return false;
    if (act === 'td-job') {
      if (b.dataset.kind === 'inbox') { go('inbox'); return; }
      if (b.dataset.kind === 'review') { state.reviewJob = b.dataset.id; keep('reviewJob', b.dataset.id); go('review'); }
      else { state.viewJob = b.dataset.id; keep('viewJob', b.dataset.id); go('queue'); }
    } else if (act === 'td-plan') {
      state.planner.view = 'day'; state.planner.date = b.dataset.date;
      go('planner'); await app.plannerAct('pl-add', b);
    } else if (act === 'td-open') {
      const r = app.mapData().library.find((x) => x.resourceId === b.dataset.res), f = fileToOpen(r, b.dataset.role);
      if (!f || !state.library?.libraryRoot) throw new Error("File Butler's library index doesn't say where that file is. Open File Butler, then try again.");
      const path = state.sys.join(state.library.libraryRoot, ...String(f.path).split(/[\\/]/));
      if (!await state.sys.exists(path)) throw new Error(`${path.split(/[\\/]/).pop()} isn't where it was. Look for it under Files, or in Google Drive's bin.`);
      await state.sys.open(path);
    } else if (act === 'td-make') {
      const x = made[b.dataset.at]?.[b.dataset.i];
      if (x) app.createFor(x, x.lesson);
    } else if (act === 'td-make-all') {
      const list = made[b.dataset.at] ?? [];
      if (!state.ctl) await app.whenStarted();
      if (!state.ctl) throw new Error(APP + " isn't set up on this computer yet.");
      await makeAll(list);
    }
    return true;
  }

  Object.assign(app, { todayView, todayAct });
}
