# ADR-0028: One window with a side menu, near-black with one orange accent

Status: accepted (2026-12-22, in File Butler 0.9.0). A new name and look are coming from Matt's work with Codex. Supersedes the Laboratory Graphite palette of ADR-0026.

## Why
With File Butler's screens inside Content Factory's window, 17 tabs became one row that no longer fitted. Matt asked for
a calmer layout, less that repeats, and sent a picture of a near-black dashboard with one orange accent: "I like this
darker background. The colors etc. It feels more professional than mine."

## Decision
1. **Six places in a side menu**: Today, Plan, Make, Review, Files, Settings. The open place shows its own screens under
   it. On a phone there are three, along the top.
2. **One search** (Ctrl+K) over screens, units, sections, jobs, files and the words inside documents.
3. **One status line**, in plain words. It says one thing is wrong and opens the screen that puts it right, or says that
   all is well. File Butler's own title bar and status bar don't show inside the window.
4. **Colour**: near-black window, panels one and two steps lighter, grey for hover and what is selected. Orange is only
   for the main button and for work in progress. Course colours still come from WorkWork and mean the course, nothing else.
   Green, amber and red mean ok, look at this, and wrong, always with a sign or a word.
5. **Type**: Geist for text, Geist Mono for codes, paths and small labels. Both are part of the app, so nothing is fetched
   from Google Fonts.
6. The colour values are in `packages/design-system/suite-tokens.json` and nowhere else. The light theme stays.

This is the look of the app on a screen. It changes nothing about printed documents, which follow WorkWork's `brand/`.

## Consequences
- `laboratory-graphite.css` is now `suite-look.css`.
- File Butler's own window gets the same colours and keeps its row of tabs until that window is retired.
- The app is called **Fenix** and its logo is Matt's phoenix, `packages/design-system/logo.png` (Matt, 2026-12-22):
  in the window, on its icons and on File Butler's Windows icons.
- Its parts have names of their own on screen (Matt, 2026-12-23): **Ember** for WorkWork, **Nest** for File Butler and
  **Plume** for Design-Armoury. Only what a person reads changed: repositories, folders, keys, the installed program
  (`file-butler.exe`, "Shull File Butler" in Windows) and everything the creators are told keep their names, so nothing
  that looks for them breaks. Settings explains the three; `apps/content-factory/src/core/name.mjs` lists them.
