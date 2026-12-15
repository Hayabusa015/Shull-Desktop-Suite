# Shull File Butler 0.8.6

## A sync problem with one file no longer stops every revision

Before Content Factory starts a revision, it asks File Butler for a fresh home-and-school check. Until now File Butler only said how many problems it found, so any problem anywhere in the library (for example "0.3 Lab.pdf: Same name, different file. Both copies kept.") stopped revising every document with "Check Storage & sync in File Butler before revising. Some files need attention."

File Butler now also sends each problem's line. Content Factory stops a revision only when a problem is with the document being revised, or with the whole library, and then names that problem. Problems with other files still show in Settings → Storage & sync, as before.

## Updating

Install this update on both PCs: open Settings → Updates & help and choose Update now. Content Factory needs no other step. Until File Butler is updated, Content Factory behaves as before.
