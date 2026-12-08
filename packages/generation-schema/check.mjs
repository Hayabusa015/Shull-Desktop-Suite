/* shull.generation/1 checks that JSON Schema can't express (ADR-0022).
 *
 * Pure functions, no dependencies, so the same file runs in Content Factory's page, in Node tests and
 * (later) beside File Butler's Rust port of them. The schema is checked first; these run on a ticket
 * that already passed it. Each problem is plain words, shown as is.
 */

/** Problems with a schema-valid ticket. An empty list means it's sound. */
export function checkTicket(t) {
  const problems = [];
  const lines = new Set();
  const names = new Map();
  const say = (code, message, line) => problems.push(line ? { code, line, message } : { code, message });

  if (t.type === 'Reference' && t.resources.some((r) => r.scope !== 'course' && t.unit === undefined)) {
    say('schema', 'A unit or section Reference needs a unit.');
  }
  const exam = t.exam;
  if (exam) {
    if (t.unit !== undefined) say('schema', 'A midterm or final exam belongs to no single unit, so its ticket has no unit.');
    if (!['Study_Guide', 'Test'].includes(t.type)) say('unknown-type', `Only a study guide or a test has a midterm or final form, not a ${t.type.replace(/_/g, ' ')}.`);
    const x = exam.test;
    if (x && t.type !== 'Test') say('schema', 'Only an exam test has test options.');
    if (x?.format === 'multiple-choice' && (x.versions !== 1 || x.count < 10)) say('schema', 'A multiple-choice exam test is version A only, with 10 to 100 questions (SHULL-CHG-0171).');
    if (x?.format === 'written' && x.count > 20) say('schema', 'A written exam test has 1 to 20 problems (SHULL-CHG-0171).');
    if (x) {
      const outs = t.resources.flatMap((r) => r.outputs);
      const written = outs.filter((o) => o.differentiation === 'Written');
      if (x.format === 'written' ? written.length !== outs.length : written.length) say('schema', `A ${x.format} exam test's files are ${x.format === 'written' ? 'all' : 'never'} marked Written.`);
      const letters = new Set(outs.map((o) => o.version).filter(Boolean));
      if (letters.size !== x.versions) say('schema', `The test asks for ${x.versions} version${x.versions === 1 ? '' : 's'} but its files have ${letters.size}.`);
    }
  }
  for (const r of t.resources) {
    if (lines.has(r.line)) say('schema', `Resource line ${r.line} appears twice.`, r.line);
    lines.add(r.line);
    if (r.scope === 'course' && t.type !== 'Reference') {
      say('unknown-type', `Only a Reference can be course-level, not a ${t.type.replace(/_/g, ' ')}.`, r.line);
    }
    if (r.scope === 'unit' && r.sections.length === 1) {
      say('schema', 'A document for one section is section-level, not unit-level (NAMING.md §2).', r.line);
    }
    if ((r.scope === 'midterm' || r.scope === 'final') !== !!exam || (exam && r.scope !== exam.scope)) {
      say('schema', exam ? `Every document in a ${exam.scope} job is ${exam.scope}-level.` : 'Only an exam ticket has midterm or final documents.', r.line);
    }
    for (const code of r.sections) {
      const u = Number(code.split('.')[0]);
      if (exam ? !exam.units.includes(u) : u !== t.unit) {
        say('unknown-section', exam ? `Section ${code} isn't in the units this exam covers.` : `Section ${code} isn't in Unit ${t.unit}.`, r.line);
      }
    }
    const variants = new Set();
    for (const o of r.outputs) {
      if (!o.line.startsWith(`${r.line}.`)) say('schema', `Output ${o.line} is listed under ${r.line}.`, o.line);
      if (lines.has(o.line)) say('schema', `Output line ${o.line} appears twice.`, o.line);
      lines.add(o.line);
      const lower = o.expectedName.toLowerCase(); // Windows and Drive names ignore case
      if (names.has(lower)) say('duplicate-output', `Two outputs expect the same file, "${o.expectedName}".`, o.line);
      names.set(lower, o.line);
      const v = [o.role, o.version ?? '', o.differentiation ?? '', o.format].join('|');
      if (variants.has(v)) say('duplicate-output', `${o.line} repeats another output's role, version and format.`, o.line);
      variants.add(v);
      if (o.format === 'pdf' && r.scope === 'course' && o.role === 'key') {
        say('schema', 'A course-level Reference has no key (NAMING.md §2).', o.line);
      }
    }
    if (r.intent === 'variant' && !r.outputs.every((o) => o.version || o.differentiation)) {
      say('schema', 'A variant job adds a version or a differentiated form; each output needs one.', r.line);
    }
  }
  return problems;
}

/** Problems with a receipt read against its ticket. */
export function checkReceipt(receipt, ticket, ticketSha256) {
  const problems = [];
  if (receipt.jobId !== ticket.jobId) problems.push({ code: 'schema', message: 'The receipt is for a different job.' });
  if (ticketSha256 && receipt.ticketSha256 !== ticketSha256) {
    problems.push({ code: 'ticket-changed', message: 'The receipt was written for a different copy of the ticket.' });
  }
  const known = new Set(ticket.resources.flatMap((r) => r.outputs.map((o) => o.line)));
  for (const o of receipt.outputs) {
    if (!known.has(o.line)) problems.push({ code: 'schema', line: o.line, message: `The receipt lists ${o.line}, which isn't on the ticket.` });
  }
  return problems;
}
