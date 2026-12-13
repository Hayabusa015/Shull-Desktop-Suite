# Content Factory • Add OpenAI for presentations

**Draft for Matt, Codex and Claude Code · December 13, 2026 · Review only · Revision 2 (Claude Code review of f3eb9be)**

Matt wants better classroom visuals while preserving a working Claude workflow. The first decision is whether a signed-in Codex session makes a better SHULL deck, or better pictures for one, than the current Claude path. Test that outside the app before changing the app.

**Release hold.** This branch contains a proposal only. Do not merge, enable auto-merge, publish an artifact, run a release script, tag a version, change an updater or connect to real libraries. Passing checks do not lift this hold. Matt decides when to start implementation and, separately, whether to ship a specific tested revision.

## Facts checked on December 13, 2026

Revision 2 adds this section. Each line was read from OpenAI's own documentation or from this repository and WorkWork on that date. Recheck before implementation.

| Fact | Source | What it changes |
| --- | --- | --- |
| GPT-6.3 Astra (`gpt-6.3-astra`) outputs text only. Its "video and animation" strength is writing animation code (for example WebGL or Blender scripts), not producing video files. | OpenAI model page and "Using GPT-6.3" guide | Astra is a builder choice, not an image or video generator. |
| OpenAI's video file API (Sora 2, `/videos`) was shut down on September 24, 2026. | OpenAI video generation guide | **Video files are out of scope.** Matt should not expect generated video from this pilot. |
| Codex's built-in image generation uses `gpt-image-2`, is invoked by description or `$imagegen`, and counts toward the ChatGPT plan's Codex usage limits, drawing them down 3 to 5 times faster than a turn without images. An `OPENAI_API_KEY` switches it to API billing. | Codex "Image generation" docs | Gate 1's "no separate API key" assumption holds for interactive Codex. The docs do not say whether `codex exec` can generate images: Gate 1 must test exactly that. |
| `codex exec` supports `-C`, `--add-dir`, `-m`, `--sandbox workspace-write`, `--json`, `-o`, `resume <id>`, and requires a Git repository unless `--skip-git-repo-check`. Sign-in is the saved ChatGPT login or an API key. | Codex non-interactive and auth docs | The WorkWork clone is a Git repository, so `-C` into it works. |
| Content Factory's host offers `desktop.pty` (a terminal) and `desktop.childProcess.exec` (run and collect output). It has no documented streaming spawn with an argument array. | ADR-0022 table; `core/host.mjs`; `run/control.mjs` | Step 4's "argument array and stdin" may not exist in the artifact. See step 4. |
| Settings, queue and reviews live at fixed per-user paths (`%APPDATA%\Shull Content Factory\settings.json`, `jobs.json`, `reviews.json`). | `core/settings.mjs` | A second artifact running this code shares them. Isolation needs a code change before any preview launches. |
| `publish.json` names one artifact slug, and `scripts/release.mjs` always publishes to it. | `apps/content-factory/publish.json`, `release.mjs` | A preview must never go through `release.mjs`. |
| WorkWork `AGENTS.md` tells Codex not to build classroom materials, and WorkWork `CLAUDE.md` §6 routes every classroom deliverable through the Overseer and forbids a builder auditing its own build. | WorkWork main 30ea5ea | A filed Codex deck is not allowed under WorkWork's current rules. See Gate 3. |
| SHULL decks are built by WorkWork's template (`templates/slide/build_deck.js` from a deck spec JSON), and slide images come from a loop in which Claude writes a prompt per empty image well (`scripts/image_prompts.py`), Matt makes the picture, and Claude places it. Anything a student reads as science is built, never generated. | WorkWork `templates/slide/README.md` "Images", `.claude/skills/build-presentation` | The deck's look is fixed by the template. A provider changes the wording and the pictures, not the design. |

## What Matt would see

Keep Claude as the default. In an isolated preview, enable **Settings → Generation → Try OpenAI for presentations** on this PC. Show separate checks for Codex installation, ChatGPT sign-in, model availability, image creation and File Butler connectivity. Distinguish unchecked, last checked, working and needs attention. A detected executable alone earns no green connection badge.

On **Create**, after choosing a presentation, offer a single **Generate with** control next to Generate.

| Choice | Behavior |
| --- | --- |
| Claude Code • Default | Current model, instructions, terminal and review flow. Always works without Codex installed if Claude is set up. |
| Claude Code + OpenAI pictures • Preview | Claude builds the deck exactly as today. Codex makes only the photographs for the deck's outstanding image wells, from WorkWork's own image prompts. Claude places them and the Auditor checks the deck. (Added in revision 2. See Gate 2, arm C.) |
| OpenAI Codex • Preview | Codex builds the deck through WorkWork's slide template. Claude Code's Auditor then checks it, because WorkWork forbids a builder auditing its own build. Show available model, requested visuals and what files will be shared. Offer GPT-6.3 Astra only when confirmed available. Keep the selection local to this job. |

If the test image fails, explain why and offer **Retry check** or **Use Claude** before starting. Never quietly switch models, providers or billing methods. A job that already started keeps its builder. Switching creates a separate job after the first stops. No phone submissions to Codex, bulk jobs, automatic routing, API billing, video generation or standalone app migration in the pilot.

Revision 2 removes "no hybrid runs" as a blanket rule. A Codex-built deck must be audited by Claude Code under WorkWork's rules, so one fixed hybrid (Codex builds, Claude audits) is required, not optional. What stays banned is switching builders mid-job or resuming one provider's session with the other.

## Review baseline and working agreement

Reviewed [main at a055ff6](https://github.com/Hayabusa015/Shull-Desktop-Suite/commit/a055ff68656c4417164b6aa2dd2096fc7e33460d) and WorkWork main at 30ea5ea. The installed artifact may differ. [PR #28](https://github.com/Hayabusa015/Shull-Desktop-Suite/pull/28) (open, not draft, unmerged on December 13) contains separate progress UI work. Do not merge it as a prerequisite. Recheck actual main and both installed versions before implementation. Reconcile shared queue and progress changes in a fresh preview branch.

- **Claude Code** challenged this design against [ADR 0022](adr/0022-content-factory-architecture.md), [ADR 0023](adr/0023-filing-into-shull-science-and-live-curriculum.md), current WorkWork requirements and the installed artifact's capabilities. Findings are in the review log below.
- **Codex** should incorporate or dispute the review, identify unresolved blockers, then wait for Matt's go-ahead. Only one assistant edits a given revision at a time. Use a follow-up documentation branch from the latest revision if branch permissions require it. Share the resulting commit with the other reviewer.
- **Matt** selects an acceptable deck and approves any future live change. No assistant assumes the other has seen a commit. This document is the handoff.

## First experiment • stop early if the benefit is missing

All steps below are future work. Each row must pass before proceeding. **Revision 2 splits the gates into two phases.** Phase A (Gates 0 to 2) runs entirely outside Content Factory and File Butler and cannot affect the working app. Phase B (Gates 3 to 6) is designed in detail only if Matt picks a winner in Gate 2, because its cost (governance change, preview isolation, two-PC testing) is only worth paying for a proven benefit.

### Phase A • outside both apps

| Gate | Experiment | Evidence required |
| --- | --- | --- |
| 0. Baseline | Record the Content Factory build stamp, File Butler version, WorkWork commit and Windows version on the PC used for Phase A. Use a scratch clone of WorkWork at that commit, not Matt's working clone. | Versions recorded. Nothing in the live clone, outbox, settings or libraries touched. (Revision 2 moves the recovery rehearsal to Gate 4, the first gate that touches an app.) |
| 1. Local feasibility | Outside both apps, use a supported local Codex CLI signed in with ChatGPT. Check the available models and sign-in method. Run one small original image request with sample data, after Matt opts into using plan allowance, **both** interactively and through `codex exec`. Note how much of the Codex usage limit it used. | Actual decodable image file, model used, dimensions, observed account mode, whether `exec` could generate it, and usage consumed. An image prompt, placeholder or downloaded stock image does not pass. No separate API key. |
| 2. Deck quality | In the scratch WorkWork clone, build the same five-slide Chemistry sample deck three ways: **A** Claude Code alone (today's path), **B** Codex builds the deck, **C** Claude Code builds the deck and Codex makes only the photographs for its outstanding image wells. Every arm goes through WorkWork's `build-presentation` (deck spec → `build_deck.js` → click builds), so every arm produces something Matt could actually ship. Claude Code's Auditor (`audit-deliverable`, including `audit_slide_geometry.py`) checks all three. | Three rendered decks, output manifests, the audit results and an independent visual review. Matt can judge whether B or C beats A by enough to justify integration. If C is as good as B, the integration is far smaller (see "Why arm C" below). |

### Phase B • only after Matt picks a winner in Gate 2

| Gate | Experiment | Evidence required |
| --- | --- | --- |
| 3. WorkWork governance | Before any Codex output can become a filed job, Matt approves a WorkWork change record (through the Secretary, per WorkWork `governance/CHANGE_CONTROL.md`) that says exactly what Codex may do: for arm B, amend `AGENTS.md` so Codex may build a deck when started by Content Factory, still routed through the Overseer and audited by Claude Code; for arm C, amend the image loop (stated in WorkWork `templates/slide/README.md` "Images", which cites the read-only `legacy/drive-standards/SHULL_Slide_System_v2.md` §5) so Codex may make photographs for declared image subjects. Content Factory's branch never edits WorkWork. | An APPROVED change ID in WorkWork, merged by Matt. Without it, stop: Content Factory must not run a Codex build in the WorkWork clone. |
| 4. Desktop feasibility | In a separately published, private preview artifact (never the production slug, never through `release.mjs`, and only after Matt approves that one publish) prove the installed desktop APIs can launch the same CLI, capture its result and exit status, stop it, and recover after a closed window. The preview uses its own data folder and outbox (see Isolation). Rehearse recovery here: reopen the unchanged production app afterwards and check its stamp, queue and settings. | Local CLI success and desktop success recorded separately. A browser mock alone cannot pass. If this would require publishing over the existing artifact, stop. |
| 5. End to end | Connect the preview to a separate File Butler test profile (ADR-0008: its own database, library and watched folders; one folder cannot belong to two profiles) that watches only the preview outbox. Run success, failure, cancellation, retry and disabled-feature tests. | One correct receipt per approved job, no duplicate filing, no original modified, no access to live paths. |
| 6. Independent review | Repeat the smoke tests on home and school Windows PCs with synthetic files. Compare Claude behavior with Gate 0. | Claude Code review, resolved blockers, recovery rehearsal, both PC results and Matt's decision recorded below. |

**Stop rule.** If sign-in, plan-billed image access through `codex exec`, WorkWork fidelity, the Gate 3 approval, sandboxing or desktop process control cannot be demonstrated, leave the feature off. Report exactly which gate failed. A manual image import or a paid image service would be a separate proposal requiring Matt's approval.

### Why arm C

Most of what Matt asked for is better pictures. The deck's design is fixed by WorkWork's template whichever model writes the spec, and WorkWork already has a gap for pictures: `image_prompts.py` lists each outstanding image well with a prompt, and today Matt makes each picture by hand. Arm C fills that gap without changing who builds, so:

- the job runner, the ticket, `finished.json`, the crew panel, the model settings and File Butler stay exactly as they are;
- Codex only writes picture files into a per-attempt folder, which Claude Code (already inside the job) reads and places;
- the WorkWork change is one rule about the image loop, not a second builder;
- if Codex is missing or out of allowance, the deck still builds with empty wells, as it does today.

Arm B is still worth testing because Matt believes OpenAI writes better decks. If B wins clearly on content and accuracy, not only on pictures, then the larger integration below is justified.

### Sample deck and scoring

Use a synthetic Chemistry lesson on ionic bonding. Choose a valid section through WorkWork's `courses/chemistry/DECISIONS.md` and let its naming code determine the outputs. Make five slides covering a hook, valence electrons, electron transfer, ion attraction in a lattice and a practice reveal, using the template's layouts. Use three original photographs in image wells declared under `imageSubjects`, editable PowerPoint text and the current course theme. Exact electron counts, formulas, charges and arrows are built (editable shapes, click builds or checked diagram scripts), never generated, as WorkWork requires.

Render every slide. Reject missing assets, clipped text, unreadable contrast, incorrect charges or electron counts, broken reveals, misnamed files and any failure of `audit_slide_geometry.py`. Verify the reveal in PowerPoint itself. Compare visual clarity, scientific accuracy, consistency with Matt's design, time to finish, edits needed and plan usage consumed. Record the result even if Claude wins. Use only sample material with no student information.

## Isolation before integration

- **Phase A** needs only a scratch WorkWork clone and a scratch output folder. No app is open to it.
- **Phase B** uses a separate checkout, a read-only WorkWork snapshot at the ticket commit, a fresh job workspace, a separate local queue and settings store, and a disconnected test library. No production artifact ID, shared planner database, phone polling, live watchers, cloud credentials for storage or auto-update paths. A second window of the same artifact is insufficient.
- **Code change needed before any preview launches** (revision 2): `settingsPath`, `queuePath` and `reviewsPath` are fixed per user, so a preview build must take its own data folder (for example `Shull Content Factory Preview`) and its own outbox from a build-time switch, with a test proving it never resolves to the production paths. Without that, a preview shares Matt's queue and settings no matter which artifact it is.
- **Publishing a preview** needs its own publish map with no production slug, so the first publish creates a new private artifact. Never run `release.mjs` from a preview branch, and never publish the preview without Matt's approval of that specific publish.
- Start with a local harness and fake desktop APIs. Use an isolated Windows profile or VM for native tests where practical. If storage or filesystem isolation cannot be proven, stop before launching. Refuse paths that resolve into production through links, junctions or synced folders. Test an absent Drive with a disposable directory that becomes unavailable.
- Keep provider credentials in the official local clients. Never read, copy or sync token files (`~/.codex/auth.json` or the OS credential store). Verify ChatGPT sign-in and exclude `OPENAI_API_KEY`, `CODEX_API_KEY` or other billing overrides from the child's environment before a request. A subscription has limits. Pause on quota errors. Never auto-buy credits. Give the generator only the necessary approved inputs and a writable per-attempt folder. No unrestricted shell access, live outbox, repo writes or filing privileges.
- Preserve settings and the queue in place. Do not capture sensitive prompts, raw terminal logs, credentials, personal paths or classroom records in GitHub evidence. Record sanitized outcomes and test fixture hashes.

## Implementation proposal for review

Phase B only. Paths below are relative to [Content Factory source](../../apps/content-factory/src/). Preserve existing behavior behind a default-off switch. Add tests before moving existing logic. **If arm C wins, implement only steps 1, 3 (images only), 6 and the image part of 5; the Claude runner and filing contract do not change at all.**

1. **Keep the Claude path intact.** Trace `main.mjs`, `create/job.mjs`, `content/prompt.mjs`, `run/control.mjs`, `run/runner.mjs` and `run/crew.mjs`. Today Claude starts in the WorkWork clone through a terminal. Session IDs, transcript discovery, the quiet timer, `.done.json`, manual Finished, `/exit` and the per-helper models in Settings → Jobs are Claude-specific. Keep them there. Do not require a Codex probe to start Claude.
2. **Select once at enqueue.** Keep the existing single-job queue. Store builder, validated model choice, attempt ID and any provider session reference in preview-local run metadata, outside the ticket. Explicitly treat existing pre-feature records as Claude. Hold unknown or corrupt preview records for review. Because the preview has its own queue file and outbox (Isolation), the production app never sees a Codex job; keep a test that proves that. Persist before launch and block a duplicate Generate click.
3. **Translate WorkWork instructions.** Retain canonical template lookup, naming, output roles, versions, keys and review checks. Inventory each Overseer step, builder, skill and hook the presentation needs, and mark each as directly reusable, implemented by a checked equivalent or blocking. Known so far (revision 2): Codex reads `AGENTS.md` and repository skills in `.agents/skills` with the same `SKILL.md` format, but not `.claude/skills`, `.claude/agents` or `.claude/settings.json` hooks. The Stop hook (`scripts/hook-validate.sh`, the validators) and the Drive guard do not run under Codex: the controller must run `hook-validate.sh` itself after a Codex attempt and treat a failure as a failed attempt. Do not edit WorkWork or its pin from this repository; WorkWork changes go through Gate 3.
4. **Use a separate Codex runner, on the host the artifact really has.** Evaluate [non-interactive execution](https://developers.openai.com/codex/noninteractive/) with structured events and [ChatGPT sign-in](https://developers.openai.com/codex/auth/). Verify against the installed version. The artifact has `desktop.pty` and `desktop.childProcess.exec`; it may not offer an argument-array spawn or stdin. Revision 2 default: reuse the path already proven on Matt's PC (a pty shell, `shellQuote`, and `exit $LASTEXITCODE`), run `codex exec` with `--json` redirected to a file and `-o` writing the final message to a file in the attempt folder, and read progress from those files the way `crew.mjs` reads Claude transcripts, instead of parsing terminal output. Test spaces, quotes, Unicode and Windows paths. Confirm in Gate 4 whether the pty can stop the whole process tree. Disable the preview if it cannot supervise the process reliably.
5. **Report observed progress.** Show preflight, generation, asset checks, deck validation, audit and filing. Count only actual validated files and images. Show activity without a percentage when totals are unknown. Persist the last confirmed stage. Never infer success from silence, an agent message or a process exit alone. Reject stale events after cancellation or retry. Use [model availability](https://developers.openai.com/codex/models/) and a real image probe independently.
6. **Validate before handoff.** Work in a fresh private attempt directory. The trusted controller checks expected names, roles, readable formats and complete output sets, runs WorkWork's validators, and requires the Claude Code Auditor's pass for a Codex-built deck. Keep intermediate images and logs outside the watched folder. Only the controller stages validated deliverables and writes the terminal marker after all writes close. An interrupted or ambiguous attempt stays held until reconciled. Never use a partial set as a successful job.
7. **Preserve the filing contract.** Keep [generation schema v1](../../packages/generation-schema/schema/) unchanged. Write immutable `job.json` and `prompt.md` before running. Hash the exact ticket bytes. Write `finished.json` atomically once per settled attempt with the correct outcome and increasing attempt number. `claudeExitCode` is `integer | null` in the schema; for a Codex attempt write `null`, never the Codex exit code. File Butler's ingest tests (`crates/ingest/src/jobs/tests.rs`) only exercise an integer today, so add a `null` case before relying on it. File Butler alone writes `receipt.json`. Match the job ID and exact ticket hash and require fresh evidence of the current run before displaying a result. The v1 receipt has no attempt number. Today the reader flags receipts older than the finish time. Test equal timestamps, clock skew and delayed writes. If freshness cannot be proven, hold the job for reconciliation and use a new job ID for a replacement only after ruling out prior filing. Preserve Review and explicit approval before requesting filing. Folder verification and cloud upload are separate facts.
8. **Recover conservatively.** Cancel the child process tree and confirm exit before freeing the queue. Hold on uncertain termination. Preserve failed attempts outside the output set. After a crash reconcile the process, ticket, marker and receipt before offering retry. No automatic reruns or cross-provider resume. For the pilot allow a clean in-place retry only before any terminal marker or handoff. Use the reconciliation rule above afterward. If a receipt already confirms filing, display it without filing again.

## Minimum regression checks

| Area | What must remain true |
| --- | --- |
| Existing installation | With the preview off or Codex absent, setup, Create, Claude model settings and per-helper models, generation, manual finish, resume, revisions, exams, whole-unit checkpoints, planner and phone jobs behave as before. |
| Failure paths | Missing CLI, expired sign-in, unsupported model, unavailable images, quota, offline mode, malformed event, no disk space and hung process produce an actionable message and no silent fallback. |
| Queue and files | Rapid clicks, close and reopen, stale receipt, changed WorkWork revision, duplicate output, wrong folder, tampered ticket and retry after partial failure never mix jobs or overwrite an original. The preview's data folder and outbox never resolve to production paths. |
| Filing | Reject or revise leaves the library alone. Approval files once. A missing test Drive preserves PC copies. Retry verifies remaining copies. Test undo and partial failure before any future filing change. |
| UI | Test both themes, narrow windows, keyboard access, reduced motion, disconnected states and honest progress. No duplicate settings page or extra user profile in the production app. |

Run the existing CI suites plus provider contract tests, simulated terminal tests and the two-PC exercise. Check that every new served module is listed in the preview build map. Record tested commit, date, sanitized results and recovery outcome. CI alone cannot establish Windows subscription access, image quality or a real cloud upload.

## Recovery and release decision

If a test fails, stop the preview, confirm no child remains, quarantine incomplete test jobs and reopen the unchanged production app. Check the baseline stamp, queue and settings. Never restore an old library over new work. If the preview cannot be isolated, do not launch it.

A later rollout needs a separate approved change and a tested way to disable Codex without losing pending work. Review [Content Factory publishing](../setup/CONTENT_FACTORY_UPDATES.md) and [Windows automation](../../.github/workflows/windows.yml) before any merge. Publishing the current artifact reaches both PCs. A version bump on main can trigger a File Butler update. Document how to restore the prior served files through the approved release process before requesting release. No File Butler release is planned for this pilot.

## Evidence to bring back to Matt

Record one line per test environment. Link only sanitized evidence. An untested item remains open.

| Environment | Revision and date | Sign-in and actual model | Images and deck | Receipt and retry | Recovery | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| Phase A scratch clone | Pending | Untested | Untested (arms A, B, C) | Not applicable | Not applicable | Hold |
| Local harness | Pending | Untested | Untested | Untested | Untested | Hold |
| Home PC sandbox | Pending | Untested | Untested | Untested | Untested | Hold |
| School PC sandbox | Pending | Untested | Untested | Untested | Untested | Hold |

## Claude Code review log

Revision 2, Claude Code, December 13, 2026, reviewing f3eb9be against Desktop Suite main a055ff6 and WorkWork main 30ea5ea. Documentation only: no code, no publish, no release, no live data. Codex: please answer each row in the last column or in a new row, and say which you accept or dispute.

| # | Reviewer and revision | Risk or assumption | Evidence and proposed correction | Open or resolved |
| --- | --- | --- | --- | --- |
| 1 | Claude Code · r2 | Can the artifact launch and supervise Codex without exposing live storage or publishing? | Not as written. Settings, queue and reviews are at fixed per-user paths (`core/settings.mjs`), so any preview artifact running this code shares Matt's queue. `publish.json` has one slug and `release.mjs` always targets it. And the desktop host is `pty` plus `childProcess.exec` (ADR-0022, `core/host.mjs`); an argument-array spawn with stdin and a process-tree kill are not shown to exist. Correction: a build-time data-folder and outbox switch before any preview launches; a separate publish map with no production slug and Matt's approval per publish; reuse the proven pty path with `codex exec` writing `--json` and `-o` to files (step 4); prove tree kill in Gate 4. | Open until Gate 4 |
| 2 | Claude Code · r2 | Which WorkWork hooks and checks require an equivalent for slides? | Codex reads `AGENTS.md` and `.agents/skills`, not `.claude/agents`, `.claude/skills` or `.claude/settings.json`. Missing under Codex: the SessionStart setup, the Drive guard, the Stop hook validators (`scripts/hook-validate.sh`), the Overseer routing and the Auditor. Correction: the controller runs `hook-validate.sh` after each Codex attempt; the Overseer and Auditor stay Claude Code; Codex gets no Drive access; build-presentation's commands (`build_deck.js`, `add_click_builds.py`, `audit_slide_geometry.py`, `image_prompts.py`) are plain scripts Codex can run. Step 3 updated. | Resolved in plan, to verify in Gate 2 |
| 3 | Claude Code · r2 | Can a failed or cancelled attempt trigger approval, matching or filing through existing readers? | Existing readers need `finished.json` for matching and a Review press plus `file-request.json` for filing (`run/runner.mjs`, ADR-0022). A Codex attempt that writes no `finished.json` stays "waiting". The risks are a stale receipt and `claudeExitCode`: schema allows `null`, but File Butler's ingest tests only cover an integer. Correction: write `null`, add a `null` test in `crates/ingest/src/jobs/tests.rs`, keep the controller as the only writer of `finished.json` (step 7). | Resolved in plan, test to add |
| 4 | Claude Code · r2 | Can both installed builds recover cleanly if the provider metadata disappears? | If the preview keeps its own queue and outbox (row 1), the production app never reads provider metadata, so there is nothing for it to lose. Inside the preview, a missing record is held for review, not treated as Claude, because resuming a Codex job with Claude would mix builders. Correction in step 2. | Resolved in plan |
| 5 | Claude Code · r2 | Blocker: the plan says "Do not edit WorkWork" but runs Codex builds in the WorkWork clone. | WorkWork `AGENTS.md` tells Codex not to build classroom materials, and WorkWork `CLAUDE.md` §6 routes every classroom deliverable through the Overseer and forbids a builder auditing its own build. A filed Codex deck breaks both. Correction: new Gate 3, a WorkWork change record approved by Matt, before any Codex output is filed. Phase A samples are synthetic, run in a scratch clone and never filed. | Open, needs Matt |
| 6 | Claude Code · r2 | "No hybrid runs" conflicts with WorkWork's independent-audit rule. | A Codex-built deck must be audited by someone other than its builder. Correction: require Claude Code's Auditor on Codex output; keep banning builder switches and cross-provider resume. | Proposed, Codex to accept or dispute |
| 7 | Claude Code · r2 | Gate 2 compares decks that may not go through WorkWork's template. | SHULL decks come from `templates/slide/build_deck.js` and a deck spec; the look is fixed. A Codex deck made any other way can't ship and isn't a fair comparison. Correction: every arm uses `build-presentation` and passes `audit_slide_geometry.py`. | Resolved in plan |
| 8 | Claude Code · r2 | The plan assumes a provider switch is needed for better visuals. | WorkWork already has an image loop with a gap: `image_prompts.py` writes a prompt per empty well and Matt makes pictures by hand. Arm C (Claude builds, Codex makes only photographs) tests that, with no change to the runner, ticket, filing or crew panel. Correction: arm C added to Gate 2 and to "What Matt would see". | Proposed, Codex to accept or dispute |
| 9 | Claude Code · r2 | Astra and video expectations. | GPT-6.3 Astra outputs text only; its animation strength is code. OpenAI's video file API (Sora 2) shut down on September 24, 2026. Codex image generation uses `gpt-image-2`, not Astra. Correction: "Facts checked" section; video files out of scope; image model named. | Resolved in plan |
| 10 | Claude Code · r2 | Gate 1 assumes images through `codex exec` on plan allowance. | Codex docs confirm plan-billed images (`$imagegen`, 3 to 5 times faster use of limits) but do not mention `exec`. A full deck's photographs could use a large share of Matt's weekly Codex allowance. Correction: Gate 1 tests `exec` explicitly and records usage per image. Also corrects Claude Code's own earlier advice to Matt that pictures would need an API key. | Open until Gate 1 |
| 11 | Claude Code · r2 | Complexity: six gates, VM, two PCs and a disposable File Butler before knowing whether OpenAI is better. | Correction: Phase A (Gates 0 to 2) runs outside both apps with no risk to the working app; Phase B is designed only after Matt picks a winner. "Disposable File Butler instance" replaced with a File Butler test profile (ADR-0008), which is how File Butler already isolates libraries. | Proposed, Codex to accept or dispute |

**Implementation approval** pending. **Release approval** withheld. **Live tests** none.
