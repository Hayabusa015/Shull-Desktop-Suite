/* Matt's standing notes: a correction he wrote once in Review and chose to have on every new document of that type.
 * Kept in this computer's settings. Nothing is ever added by itself: only his press of the button adds one, and the
 * Rules tab lists them all with a way to remove each. They go into the prompt of new documents, never revisions.
 * WorkWork stays the authority: a note that disagrees with it is reported, not obeyed. */

export const MAX_TEXT = 600;
const HEAD = "## Matt's standing notes";

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);

export const standingNotes = (settings) => (Array.isArray(settings?.standingNotes) ? settings.standingNotes : [])
  .filter((n) => n && typeof n.id === 'string' && typeof n.type === 'string' && clean(n.text));

/** The settings patch that adds a note for a type in one course (`course` null: every course). The same note twice is one note. */
export function addStanding(settings, { type, course = null, text, id = crypto.randomUUID(), now = new Date() }) {
  const t = clean(text);
  if (!t) throw new Error('Write the note in the box first.');
  if (!type) throw new Error("This job doesn't say what type of document it is.");
  const list = standingNotes(settings);
  if (list.some((n) => n.type === type && (n.course === null || n.course === course) && clean(n.text).toLowerCase() === t.toLowerCase())) return { standingNotes: list };
  return { standingNotes: [...list, { id, type, course, text: t, at: now.toISOString() }] };
}

export const removeStanding = (settings, id) => ({ standingNotes: standingNotes(settings).filter((n) => n.id !== id) });

/** Use a note in every course, not only the one it was written in. */
export const scopeStanding = (settings, id) => ({ standingNotes: standingNotes(settings).map((n) => (n.id === id ? { ...n, course: null } : n)) });

export const standingFor = (settings, { type, course }) => standingNotes(settings).filter((n) => n.type === type && (n.course === null || n.course === course)).map((n) => clean(n.text));

/** Put the notes into a finished prompt, before "## Done when" (or at the end). A prompt that has them already is left alone. */
export function withStanding(prompt, notes = []) {
  if (!notes.length || prompt.includes(`\n${HEAD}\n`)) return prompt;
  const add = ['', HEAD, 'Matt asked for these on every new document of this type. Follow each one that applies. If one disagrees with a WorkWork standard or a course decision, follow WorkWork and say so in your report.', ...notes.map((n) => `- ${n}`)].join('\n');
  const at = prompt.indexOf('\n\n## Done when');
  return at < 0 ? `${prompt}\n${add}` : `${prompt.slice(0, at)}\n${add}${prompt.slice(at)}`;
}
