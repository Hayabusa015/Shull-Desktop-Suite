import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GenerationJob, JobLine } from '@shull/shared-types';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { Check, CircleAlert, Clock, Package } from '../lib/icons';
import { api, onIngest, subscribe, where, type FilingCounts } from '../api';
import { tell } from '../link';
import { whenIso } from '../lib/format';
import { glide, soft } from '../lib/motion';

const COURSE: Record<string, string> = { chemistry: 'Chemistry', physics: 'Physics', geology: 'Geology' };
const needsAttention = (j: GenerationJob) => ['partly-filed', 'failed', 'mismatch', 'rejected'].includes(j.state);
const title = (j: GenerationJob) => {
  const secs = [...new Set(j.lines.flatMap((l) => l.sections))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return `${j.docType ?? 'Document'}${secs.length ? ` ${secs.join(', ')}` : ''}`;
};
const sub = (j: GenerationJob) => [j.course && COURSE[j.course], j.unit != null && `Unit ${j.unit}`].filter(Boolean).join(' · ');

/** Outputs grouped by the resource they belong to (a student copy and its key are one document). */
function groups(j: GenerationJob): JobLine[][] {
  const by = new Map<string, JobLine[]>();
  for (const l of j.lines) by.set(l.resourceLine, [...(by.get(l.resourceLine) ?? []), l]);
  return [...by.values()];
}
const lineName = (l: JobLine) => `${l.role === 'key' ? 'Key' : 'Student'}${l.version ? ` ${l.version}` : ''}${l.differentiation ? ` · ${l.differentiation}` : ''}`;

function Pill({ l }: { l: JobLine }) {
  const state = l.status === 'filed' ? 'ok' : l.status === 'failed' ? 'bad' : '';
  return (
    <span className={`pill ${state}`} title={l.error?.message ?? l.expectedName}>
      {l.status === 'filed' && <Check size={12} strokeWidth={3.2} />}
      {l.status === 'failed' && <CircleAlert size={12} />}
      {lineName(l)} <span className="fmt">{l.format}</span>
    </span>
  );
}

function CopyRoute({job, counts, busy = false}: {job: GenerationJob; counts?: FilingCounts; busy?: boolean}) {
  const lines = job.lines.filter(l => l.status !== 'missing' || l.pcVerified);
  const [total, pc, drive] = counts ?? [lines.length, lines.filter(l => l.pcVerified).length, lines.filter(l => l.shullScienceVerified).length];
  if (!total) return null;
  const issue = !busy && needsAttention(job);
  const stop = (label: string, n: number, active: boolean) => {
    const step = n === total ? 'done' : issue ? 'issue' : busy && active ? 'active' : 'waiting';
    return <div className="copy-stop" data-step={step}>
      <div className="copy-caption">{label}<b>{n} / {total}</b></div>
      <div className="copy-track" role="progressbar" aria-label={label + ' verified copies'} aria-valuenow={n} aria-valuemin={0} aria-valuemax={total}>
        <i style={{width: (100 * n / total) + '%'}} />
      </div>
    </div>;
  };
  return <div className="copy-route" role="group" aria-label="Filing progress">
    {stop('On PC', pc, pc === drive)}
    {stop('SHULL Science', drive, pc > drive)}
    <span className="copy-note" role="status">{busy ? pc === total && drive === total ? 'Finishing receipt…' : 'Filing and checking copies…' :
      issue ? 'Verified copies are kept. Retry the remaining files.' :
      pc === total && drive === total ? 'Both folders verified. Check cloud upload in Drive for Desktop.' : 'Last receipt incomplete. Resume if filing stopped.'}</span>
  </div>;
}

type FileJob = (id: string, report: (counts: FilingCounts) => void) => Promise<boolean>;
function Card({ job, onFile }: { job: GenerationJob; onFile: FileJob }) {
  const [counts, setCounts] = useState<FilingCounts>();
  const [state, setState] = useState<'idle' | 'lifting' | 'done'>('idle');
  const bad = needsAttention(job);
  const err = job.lines.find((l) => l.error)?.error ?? job.problems[0];
  // A mismatched or rejected job can't be filed: Content Factory has to make it again.
  const fileable = job.state === 'ready' || job.state === 'filing' || job.state === 'partly-filed' || job.state === 'failed';
  // An interrupted filing can be resumed. The engine guards against a second writer.
  const busy = state === 'lifting';
  const resume = job.state === 'filing';
  const press = async () => {
    if (state !== 'idle' || busy) return;
    setCounts(undefined);
    setState('lifting');
    try { if (!await onFile(job.jobId, setCounts)) return; setState('done'); await new Promise((r) => setTimeout(r, 700)); }
    catch (x) { window.dispatchEvent(new CustomEvent('app-error', { detail: x instanceof Error ? x.message : String(x) })); }
    finally { setState('idle'); }
  };
  return (
    <motion.li layout="position" layoutId={`job-${job.jobId}`} transition={glide} className={`ready-card${state === 'lifting' ? ' lift' : ''}${bad ? ' attention' : ''}`}
      data-job={job.jobId} data-state={state} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 80, transition: { duration: 0.28 } }}>
      <div className="ready-head">
        <div style={{ minWidth: 0 }}>
          <div className="ready-title">{title(job)}</div>
          <div className="ready-sub">{sub(job)}{job.finishedAt && ` · made ${whenIso(job.finishedAt)}`}</div>
        </div>
        {fileable && <button type="button" className="btn primary press async ready-file" data-state={busy ? 'busy' : state} aria-busy={busy} disabled={busy || state !== 'idle'} onClick={press} aria-label={`${bad ? 'Try again' : resume ? 'Resume' : 'File'} ${title(job)}`}>
          <span className="async-label">{bad ? 'Try again' : resume ? 'Resume' : 'File'}</span>
          <span className="async-spin" aria-hidden />
          <svg className="async-check" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </button>}
      </div>
      <div className="ready-groups">
        {groups(job).map((g, i) => <div key={i} className="ready-group">{g.map((l) => <Pill key={l.line} l={l} />)}</div>)}
      </div>
      {fileable && (busy || bad || resume || state === 'done') && <CopyRoute job={job} counts={counts} busy={busy} />}
      {bad && !busy && <div className="notice"><CircleAlert size={16} aria-hidden /><span>{err?.message ?? 'Not everything was filed.'}{!fileable && ' Make it again in Content Factory.'}</span>
        {!fileable && where === 'joined' && <button type="button" className="btn press" onClick={() => tell('job', job.jobId)}>Open the job</button>}</div>}
    </motion.li>
  );
}

export function Ready({ notify, onCount }: { notify: (m: string) => void; onCount: (n: number) => void }) {
  const [jobs, setJobs] = useState<GenerationJob[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const latestLoad = useRef(0);
  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    try {
      const next = await api.jobsList();
      if (request !== latestLoad.current) return;
      setJobs(next);
      setLoadFailed(false);
      onCount(next.filter((job) => job.state === 'ready').length);
    } catch {
      if (request === latestLoad.current) setLoadFailed(true);
    }
  }, [onCount]);
  useEffect(() => {
    void load();
    return () => { latestLoad.current += 1; };
  }, [load]);
  useEffect(() => subscribe(onIngest((e) => { if (e.kind === 'job') load(); })), [load]);

  const file: FileJob = async (id, report) => {
    const r = await api.jobsFile(id, report).finally(load);
    if (r.state === 'filed') notify('Filed on this PC and copied into SHULL Science.');
    else notify(r.state === 'partly-filed' ? 'Filed on this PC; some copies need Try again.' : "Couldn't file this one. See the card for why.");
    return r.state === 'filed';
  };

  const { ready, attention, waiting, filed } = useMemo(() => ({
    ready: (jobs ?? []).filter((j) => j.state === 'ready' || j.state === 'filing'),
    attention: (jobs ?? []).filter(needsAttention),
    waiting: (jobs ?? []).filter((j) => j.state === 'waiting').length,
    filed: (jobs ?? []).filter((j) => j.state === 'filed').slice(0, 6),
  }), [jobs]);

  return (
    <div className="ready-page">
      <h1 className="page-title">Ready to file</h1>
      {loadFailed && (
        <div className="notice" role="alert">
          <CircleAlert size={16} aria-hidden />
          {jobs ? 'Could not refresh the list. Showing the last available jobs.' : 'Could not load jobs.'}
          <button type="button" className="btn" onClick={() => void load()}>Retry</button>
        </div>
      )}
      <LayoutGroup>
        <section aria-label="Ready to file">
          <ul className="inbox-list" data-testid="ready-list">
            <AnimatePresence initial={false} mode="popLayout">{ready.map((j) => <Card key={j.jobId} job={j} onFile={file} />)}</AnimatePresence>
          </ul>
          {!loadFailed && jobs && ready.length === 0 && attention.length === 0 && (
            <div className="empty"><Package size={34} weight="duotone" /><strong>Nothing waiting to be filed</strong><span>Documents Content Factory finishes show up here.</span></div>
          )}
        </section>
        {attention.length > 0 && (
          <section aria-label="Needs attention">
            <h2 className="section">Needs attention</h2>
            <ul className="inbox-list" data-testid="attention-list"><AnimatePresence initial={false}>{attention.map((j) => <Card key={j.jobId} job={j} onFile={file} />)}</AnimatePresence></ul>
          </section>
        )}
        {waiting > 0 && <p className="route-note" style={{ marginTop: 16 }}><Clock size={13} /> {waiting} document{waiting === 1 ? ' is' : 's are'} still being made.</p>}
        {filed.length > 0 && (
          <section aria-label="Filed recently">
            <h2 className="section">Filed recently</h2>
            <ul className="inbox-list" data-testid="filed-list">
              <AnimatePresence initial={false}>
                {filed.map((j) => (
                  <motion.li key={j.jobId} layout="position" layoutId={`job-${j.jobId}`} transition={soft} className="ready-card filed" data-job={j.jobId} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    <div className="ready-head">
                      <div style={{ minWidth: 0 }}>
                        <div className="ready-title"><Check size={15} strokeWidth={3.2} className="ok-ic" /> {title(j)}</div>
                        <div className="ready-sub">{sub(j)}{j.lines[0]?.filedAt && ` · filed ${whenIso(j.lines[0].filedAt)}`}</div>
                      </div>
                    </div>
                    <CopyRoute job={j} />
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          </section>
        )}
      </LayoutGroup>
    </div>
  );
}
