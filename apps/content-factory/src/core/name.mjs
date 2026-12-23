/** The app's name, as people see it: written here, in index.html (which shows before any of this runs) and in what File
 *  Butler says about it. Not renamed: the outbox and settings folders on Matt's PCs, and "Content Factory job" in what
 *  the creators are told, which is WorkWork's term (SHULL-CHG-0149). */
export const APP = 'Fenix';

/**
 * What the parts are called on screen (Matt, 2026-12-23), what each one is, and the name it still has everywhere else.
 * Only what people read has the new names. Repositories, folders, programs, keys and code keep theirs, and so does what
 * the creators are told (a job whose notes use a new name says which is which: content/prompt.mjs, withNames) and what
 * goes into a WorkWork record. test/names.test.mjs watches for an old name coming back on screen.
 */
export const PARTS = [
  { name: 'Ember', real: 'WorkWork', does: 'Your rules, templates and curriculum: every document is made from them. Its folder is still called WorkWork.' },
  { name: 'Nest', real: 'File Butler', does: 'Names, saves and finds your files. Windows still lists it as Shull File Butler.' },
  { name: 'Plume', real: 'Design-Armoury', does: 'The design library behind how everything looks. On GitHub it is still called Design-Armoury.' },
];
