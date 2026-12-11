/* The parts every shull.generation/1 ticket shares (schema in packages/generation-schema, checked by
 * check.mjs): who made it, the WorkWork commit, and each expected file's line. New jobs, exams and
 * revisions each add their own fields between these. ADR-0022 §4. */

export const CF_VERSION = '0.1.0';

/** The ticket's opening fields, in the order every ticket writes them (the ticket is fingerprinted as text). */
export function ticketHead({ jobId, createdAt, device, pack, pulled, version = CF_VERSION }) {
  return {
    schema: 'shull.generation/1', kind: 'ticket', jobId, createdAt,
    createdBy: { app: 'content-factory', version, device },
    workwork: { commit: pack.commit, pulled, dirty: !!pack.origin?.localChanges },
  };
}

/** A planned output as the ticket records it: only the fields the schema has, empty ones left out. */
export const ticketOutput = ({ line, role, version, differentiation, format, expectedName, required }) => ({
  line, role, ...(version ? { version } : {}), ...(differentiation ? { differentiation } : {}), format, expectedName, ...(required === false ? { required: false } : {}),
});

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** A ULID: 10 characters of time then 16 of randomness. `random(n)` returns n random bytes. */
export function newJobId(now = Date.now(), random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let t = now, time = '';
  for (let i = 0; i < 10; i++) { time = CROCKFORD[t % 32] + time; t = Math.floor(t / 32); }
  return time + Array.from(random(16), (b) => CROCKFORD[b % 32]).join('');
}
