/* "Loading…", and what it can mean when that goes on: Google Drive that isn't answering yet, or a question from
 * Windows that came up behind another window. */
import { useEffect, useState } from 'react';

const LONG = 8000;

export function Loading({ className = 'route-note' }: { className?: string }) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLong(true), LONG);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className={className} role="status">
      Loading…
      {long && <div>This is taking longer than usual. Google Drive may still be starting, or Windows may be asking something behind this window.</div>}
    </div>
  );
}
