#!/usr/bin/env node
/* A stand-in for `file-butler --bridge` in tests: a File Butler that is running, with SHULL Science in Google Drive as
 * its library and nothing waiting. What it isn't asked in the tests, it doesn't know. */
import { createInterface } from 'node:readline';
const HOME = { oneHome: true, open: true, folder: '/My Drive/SHULL Science', documents: 1, missingFolders: [], waiting: [], uploading: [], uploaded: 1 };
const ANSWERS = {
  hello: { protocol: 1, version: '0.9.0', commands: [] },
  home_status: HOME,
  list_profiles: [{ id: 'p', name: 'Teaching', kind: 'teaching', rootPath: HOME.folder, inDrive: true, ownPath: '/own', active: true }],
  library_search: [
    { path: 'Physics/Unit 01/P1.2 Practice Set - Acceleration.pdf', name: 'P1.2 Practice Set - Acceleration.pdf', isFolder: false, inText: false, snippet: null },
    { path: 'Physics/Unit 02/2.2 Quiz.docx', name: '2.2 Quiz.docx', isFolder: false, inText: true, snippet: 'the «acceleration» of a <cart>' },
  ],
  library_find: [],
  search_unread: 2,
};
createInterface({ input: process.stdin }).on('line', (l) => {
  const { id, cmd } = JSON.parse(l);
  process.stdout.write(`${JSON.stringify(cmd in ANSWERS ? { id, ok: ANSWERS[cmd] } : { id, err: `${cmd}: not in the stand-in` })}\n`);
}).on('close', () => process.exit(0));
