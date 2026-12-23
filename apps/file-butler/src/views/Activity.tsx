import { useEffect, useState } from 'react';
import type { ActivityEvent, ProfileSummary } from '@shull/shared-types';
import { api } from '../api';
import { Loading } from '../components/Loading';
import { whenIso } from '../lib/format';

export function Activity({ profile }: { profile: ProfileSummary }) {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  useEffect(() => { api.activity(200).then(setEvents).catch(() => setEvents([])); }, [profile.id]);
  return (
    <div>
      <h1 className="page-title">Activity</h1>
      <p className="page-sub">Everything Nest did in the {profile.name} profile. Entries never contain document content.</p>
      {!events ? <Loading /> : events.length === 0 ? <div className="empty">No activity yet.</div> : (
        <ul className="events">
          {events.map((e) => (
            <li key={e.id}><time dateTime={e.at}>{whenIso(e.at)}</time><span>{e.summary}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}
