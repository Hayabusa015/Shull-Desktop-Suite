# ADR-0004: Resource identity, variants and revision ordering

**Status:** Accepted · 2026-11-26. Implemented in Phase 3 (File Butler 0.3.0); interpretations recorded in ADR-0016.

## Model
- **Resource**: a stable ULID. One teaching document, such as "Physics 1.3 Lab".
- **Variant**: an identity dimension inside a resource. `{ isKey, version (A/B/C), differentiation ("Modified", "Extended"...), format role (source/export) }`. Keys, versions and modified assessments are **distinct variants and never revisions of each other** (acceptance tests 5 and 6). A docx source and its PDF export are two *formats* of one variant (acceptance test 7).
- **Resource file**: the one visible current file per (variant, format).
- **Revision**: an immutable content snapshot (hash) of a resource file, with `parent_revision_id`.
- **Relationship**: typed edges between resources (`supports-image`, `answer-key-of`, `exported-from`, `differentiated-from`).

## Matching ladder (first decisive match wins; anything ambiguous goes to review)
1. Exact SHA-256 already known: **duplicate**. No new revision.
2. Embedded `ButlerResourceId` + variant: **revision** of that resource file.
3. Same path lineage: the user saved over a Butler-managed file in place. **Revision.**
4. Conservative candidate: same course + code + type + version + isKey + differentiation + format, **and** docProps title/creator agree. **Proposed revision.** It auto-applies only if exactly one candidate exists and the rule's confidence ≥ the threshold. Otherwise review.
5. Anything else: **new resource** (or review if a near-match exists). Similar filenames alone never merge (acceptance test 13).

## Which revision is newest
Filesystem mtime isn't trusted on its own. Order by:
1. **Lineage:** if the incoming revision's parent (by embedded `ButlerRevision` property, or by the manifest) is the current head, it's a fast-forward and wins.
2. If both descend from a common parent (a fork, e.g. home and work): compare docProps `modified` and the Butler-recorded device clock. Clock skew against the backup service's server time is tracked per device, and a revision whose timestamp is ahead of the observed server time is suspect.
3. Copies (`Zone.Identifier` present, mtime < ctime, or identical hash to an older archived revision) never count as "newer" by timestamp.
4. If the newest can't be established beyond the skew margin, keep **both** (the loser becomes a sibling file marked `conflict`) and request review.

The losing revision is always written to the version store **before** the current file is replaced (acceptance test 12).

## Version store
`<profile root>\.butler\versions\<resource-id>\<revision-id>.<ext>` is hidden from the library views. It keeps the current version plus **5** previous per resource file. The 6th and older go to the Recycle Bin (recoverable), never to permanent deletion. Pinned revisions don't count toward the 5.
