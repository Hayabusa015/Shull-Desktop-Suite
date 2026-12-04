# Shull File Butler 0.7.1

Includes everything in 0.7.0. This release lets you file from Content Factory.

## New
- **File from Content Factory.** Press **File** (or **Try again**) in Content Factory's Review tab and File Butler files the job, exactly as its own File button does: your library, then SHULL Science, both checked. Content Factory's receipt and Filed badge update by themselves.
- **Works if File Butler was closed.** A File pressed while File Butler wasn't running is done when it next starts.
- **Says why when it can't.** A job whose ticket changed, whose files don't match, or that is already filed is not filed. The reason shows in Content Factory.

## Safety
- Each press is acted on once. Pressing File twice never files twice.
- Nothing is filed unless the job is Ready (or needs Try again) and its ticket is the one Content Factory asked about.
- Same rules as 0.7.0: nothing in SHULL Science is ever deleted, moved, renamed or replaced, and the request file is left where it is.
- No AI is used for filing.

## Needs
- Content Factory with the Review tab (C6). Earlier versions of File Butler ignore Content Factory's File button; use File Butler's own File button there.
