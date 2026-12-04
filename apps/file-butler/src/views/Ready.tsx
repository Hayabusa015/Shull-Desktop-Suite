import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GenerationJob, JobLine } from '@shull/shared-types';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { Check, CircleAlert, Clock, Package } from '../lib/icons';
import { api, onIngest, subscribe } from '../api';
import { whenIso } from '../lib/format';
import { glide, soft } from '../lib/motion';
import { uploadText } from '../components/FiledBadge';

const COURSE: Record<string, string> = { chemistry: 'Chemistry', physics: 'Physics', geology: 'Geology' };
const needsAttention = (j: GenerationJob) => ['partly-filed', 'failed', 'mismatch', 'rejected'].includes(j.state);
const title = (j: GenerationJob) => {
  const secs = [...new Set(j.lines.flatMap((l) => l.sections))].sort();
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

function Card({ job, onFile }: { job: GenerationJob; onFile: (id: string) => Promise<void> }) {
  const [state, setState] = useState<'idle' | 'lifting' | 'done'>('idle');
  const bad = needsAttention(job);
  const err = job.lines.find((l) => l.error)?.error ?? job.problems[0];
  // A mismatched or rejected job can't be filed: Content Factory has to make it again.
  const fileable = job.state === 'ready' || job.state === 'filing' || job.state === 'partly-filed' || job.state === 'failed';
  const press = async () => {
    if (state !== 'idle') return;
    setState('lifting');
    try { await onFile(job.jobId); setState('done'); await new Promise((r) => setTimeout(r, 700)); }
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
        {fileable && <button type="button" className="btn primary press async ready-file" data-state={state === 'lifting' ? 'busy' : state} disabled={state !== 'idle'} onClick={press} aria-label={`${bad ? 'Try again' : 'File'} ${title(job)}`}>
          <span className="async-label">{bad ? 'Try again' : 'File'}</span>
          <span className="async-spin" aria-hidden />
          <svg className="async-check" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </button>}
      </div>
      <div className="ready-groups">
        {groups(job).map((g, i) => <div key={i} className="ready-group">{g.map((l) => <Pill key={l.line} l={l} />)}</div>)}
      </div>
      {bad && <div className="notice"><CircleAlert size={16} aria-hidden /><span>{err?.message ?? 'Not everything was filed.'}{!fileable && ' Make it again in Content Factory.'}</span></div>}
    </motion.li>
  );
}

export function Ready({ notify, onCount }: { notify: (m: string) => void; onCount: (n: number) => void }) {
  const [jobs, setJobs] = useState<GenerationJob[] | null>(null);
  const load = useCallback(() => api.jobsList().then((j) => { setJobs(j); onCount(j.filter((x) => x.state === 'ready').length); }).catch(() => setJobs([])), [onCount]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => subscribe(onIngest((e) => { if (e.kind === 'job') load(); })), [load]);

  const file = async (id: string) => {
    const r = await api.jobsFile(id);
    await load();
    if (r.state === 'filed') notify('Filed on this PC and copied into SHULL Science.');
    else notify(r.state === 'partly-filed' ? 'Filed on this PC; some copies need Try again.' : "Couldn't file this one. See the card for why.");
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
      <LayoutGroup>
        <section aria-label="Ready to file">
          <ul className="inbox-list" data-testid="ready-list">
            <AnimatePresence initial={false} mode="popLayout">{ready.map((j) => <Card key={j.jobId} job={j} onFile={file} />)}</AnimatePresence>
          </ul>
          {jobs && ready.length === 0 && attention.length === 0 && (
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
                        <div className="ready-sub">{sub(j)}{j.lines[0]?.filedAt && ` · filed ${whenIso(j.lines[0].filedAt)}`} · {uploadText('in-drive-folder')}</div>
                      </div>
                    </div>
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
