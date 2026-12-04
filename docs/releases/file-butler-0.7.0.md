# Shull File Butler 0.7.0

Includes everything in 0.6.4. This release lets File Butler take documents from Content Factory and put them in the right places for you.

## New
- **Ready tab.** Documents Content Factory has finished show up under **Ready to file** (Teaching profile only), with a count on the tab. Each card says what the document is, which course and unit, and lists its student copies and keys.
- **File button.** Press **File** and File Butler:
  - puts the document in your library (new document, companion, variant, or a new version of an existing one),
  - copies it into **SHULL Science** through Google Drive for Desktop, in WorkWork's own folder layout,
  - checks both copies byte for byte.

  The card lifts, a check is drawn, and the card moves to **Filed recently**.
- **Try again.** If Drive for Desktop wasn't running or a copy failed, the card moves to **Needs attention** and says why. Your library copy is kept. **Try again** finishes the rest, with no duplicates.
- **Filed badge.** Select a filed document and the details panel shows "On PC ✓ · SHULL Science ✓", when, and where Drive stands. File Butler can only see that the file is in the Drive folder, so it says "In your Drive folder · Drive for Desktop uploads it", and "Uploaded" only if a receipt says so.
- **Live curriculum.** Names and unit numbers come from your WorkWork clone, so File Butler follows the same naming as Content Factory. Settings › Rules shows where the rules come from.
- **Settings › Content Factory.** Choose the outbox folder and the SHULL Science folder. File Butler finds SHULL Science in Drive for Desktop by itself.
- **History** says "Content Factory job …, WorkWork commit …" for documents that came this way.

## Safety
- File Butler **never deletes, moves, renames or trashes anything in SHULL Science**, and never replaces a file it didn't put there. A name taken by someone else's file is reported, not overwritten.
- A new version of a document is written into File Butler's own earlier copy, so it is the same Drive file with its history.
- Nothing is moved out of the job folder. Copies only.
- A power cut half way leaves an honest receipt, and Try again finishes it.
- No AI is used for filing. It's rules and checksums.

## Needs
- Google Drive for Desktop running, to copy into SHULL Science. Without it, documents are still filed on this PC.
- Your WorkWork clone, for live names (File Butler falls back to its built-in rules and says so).
