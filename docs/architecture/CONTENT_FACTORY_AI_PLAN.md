# Content Factory • Add OpenAI for presentations

**Draft for Matt and Claude Code · December 13, 2026 · Review only**

Matt wants better classroom visuals while preserving a working Claude workflow. The first decision is whether one Windows PC can make a real PowerPoint with original images through a signed-in Codex session. Test that before changing the app.

**Release hold.** This branch contains a proposal only. Do not merge, enable auto-merge, publish an artifact, run a release script, tag a version, change an updater or connect to real libraries. Passing checks do not lift this hold. Matt decides when to start implementation and, separately, whether to ship a specific tested revision.

## What Matt would see

Keep Claude as the default. In an isolated preview, enable **Settings → Generation → Try OpenAI for presentations** on this PC. Show separate checks for Codex installation, ChatGPT sign-in, model availability, image creation and File Butler connectivity. Distinguish unchecked, last checked, working and needs attention. A detected executable alone earns no green connection badge.

On **Create**, after choosing a presentation, offer a single **Generate with** control next to Generate.

| Choice | Behavior |
| --- | --- |
| Claude Code • Default | Current model, instructions, terminal and review flow. Always works without Codex installed if Claude is set up. |
| OpenAI Codex • Preview | Show available model, requested visuals and what files will be shared. Offer Astra 6.3 only when confirmed available. Keep the selection local to this job. |

If the test image fails, explain why and offer **Retry check** or **Use Claude** before starting. Never quietly switch models, providers or billing methods. A job that already started keeps its provider. Switching creates a separate job after the first stops. No hybrid runs, phone submissions to Codex, bulk jobs, automatic routing, API billing or standalone app migration in the pilot.

## Review baseline and working agreement

Reviewed [main at a055ff6](https://github.com/Hayabusa015/Shull-Desktop-Suite/commit/a055ff68656c4417164b6aa2dd2096fc7e33460d). The installed artifact may differ. [PR #28](https://github.com/Hayabusa015/Shull-Desktop-Suite/pull/28) contains separate progress UI work. Do not merge it as a prerequisite. Recheck actual main and both installed versions before implementation. Reconcile shared queue and progress changes in a fresh preview branch.

- **Claude Code** should challenge this design against [ADR 0022](adr/0022-content-factory-architecture.md), [ADR 0023](adr/0023-filing-into-shull-science-and-live-curriculum.md), current WorkWork requirements and the installed artifact's capabilities. Edit this document only. Record disagreements below with a code reference, risk and safer alternative.
- **Codex** should incorporate the review, identify unresolved blockers, then wait for Matt's go-ahead. Only one assistant edits a given revision at a time. Use a follow-up documentation branch from this exact draft if branch permissions require it. Share the resulting commit with the other reviewer.
- **Matt** selects an acceptable deck and approves any future live change. No assistant assumes the other has seen a commit. This document is the handoff.

## First experiment • stop early if the benefit is missing

All steps below are future work. Each row must pass before proceeding.

| Gate | Experiment | Evidence required |
| --- | --- | --- |
| 0. Baseline | Record working Content Factory build stamp, File Butler version, WorkWork commit, Windows version and expected template outputs on each PC. Confirm prior source is retrievable. Rehearse recovery with a disposable copy. | A fresh Claude sample still opens and files in the test environment. No live data copied or changed. |
| 1. Local feasibility | Outside both apps, use a supported local Codex CLI signed in with ChatGPT. Check the available models and sign-in method. Run a small original image request with sample data after Matt opts into using plan allowance. | Actual decodable image file, model used, dimensions and observed account mode. An image prompt, placeholder or downloaded stock image does not pass. No separate API key. |
| 2. Deck quality | Generate the same five-slide Chemistry deck with each provider, separately. Use the same fixture, template and rubric below. | Two rendered decks, output manifests and an independent visual review. Matt can judge whether the improvement justifies the integration. |
| 3. Desktop feasibility | In a disposable development host, prove the installed desktop APIs can launch the same CLI, capture events and exit status, stop the process tree and recover after a closed window. | Local CLI success and desktop success recorded separately. A browser mock alone cannot pass. If this requires publishing over the existing artifact, stop. |
| 4. End to end | Connect the preview controller to a disposable File Butler instance. Run success, failure, cancellation, retry and disabled-feature tests. | One correct receipt per approved job, no duplicate filing, no original modified, no access to live paths. |
| 5. Independent review | Repeat the smoke tests on home and school Windows PCs with synthetic files. Compare Claude behavior with gate 0. | Claude Code review, resolved blockers, recovery rehearsal, both PC results and Matt's decision recorded below. |

**Stop rule.** If sign-in, billing, image access, WorkWork fidelity, sandboxing or desktop process control cannot be demonstrated, leave the feature off. Report exactly which gate failed. A manual image import or a paid image service would be a separate proposal requiring Matt's approval.

### Sample deck and scoring

Use a synthetic Chemistry lesson on ionic bonding. Choose a valid section through WorkWork and let its naming code determine the outputs. Make five slides covering a hook, valence electrons, electron transfer, ion attraction in a lattice and a practice reveal. Use three original illustrations, editable PowerPoint text and the current course theme. Place exact electron counts, formulas, charges and arrows with editable shapes or checked diagrams.

Render every slide. Reject missing assets, clipped text, unreadable contrast, incorrect charges or electron counts, broken reveals and misnamed files. Verify the reveal in PowerPoint itself. Compare visual clarity, scientific accuracy, consistency with Matt's design, time to finish and edits needed. Record the result even if Claude wins. Use only sample material with no student information.

## Isolation before integration

- Use a separate checkout, a read-only WorkWork snapshot at the ticket commit, a fresh job workspace, a separate local queue and settings store, and a disconnected test library. No production artifact ID, shared planner database, phone polling, live watchers, cloud credentials for storage or auto-update paths. A second window of the same artifact is insufficient.
- Start with a local harness and fake desktop APIs. Use an isolated Windows profile or VM for native tests. If storage or filesystem isolation cannot be proven, stop before launching. Refuse paths that resolve into production through links, junctions or synced folders. Test an absent Drive with a disposable directory that becomes unavailable.
- Keep provider credentials in the official local clients. Never read, copy or sync token files. Verify ChatGPT sign-in and exclude API-key or alternate billing overrides before a request. A subscription has limits. Pause on quota errors. Never auto-buy credits. Give the generator only the necessary approved inputs and a writable per-attempt folder. No unrestricted shell access, live outbox, repo writes or filing privileges.
- Preserve settings and the queue in place. Do not capture sensitive prompts, raw terminal logs, credentials, personal paths or classroom records in GitHub evidence. Record sanitized outcomes and test fixture hashes.

## Implementation proposal for review

Paths below are relative to [Content Factory source](../../apps/content-factory/src/). Preserve existing behavior behind a default-off switch. Add tests before moving existing logic.

1. **Keep the Claude path intact.** Trace `main.mjs`, `create/job.mjs`, `content/prompt.mjs`, `run/control.mjs`, `run/runner.mjs` and `run/crew.mjs`. Today Claude starts in the WorkWork clone through a terminal. Session IDs, transcript discovery, the quiet timer, `.done.json`, manual Finished and `/exit` are Claude-specific. Keep them there. Do not require a Codex probe to start Claude.
2. **Select once at enqueue.** Keep the existing single-job queue. Store provider, validated model choice, attempt ID and any provider session reference in preview-local run metadata, outside the ticket. Explicitly treat existing pre-feature records as Claude. Hold unknown or corrupt preview records for review. Prove the old app cannot accidentally pick up a Codex job. Persist before launch and block a duplicate Generate click.
3. **Translate WorkWork instructions.** Retain canonical template lookup, naming, output roles, versions, keys and review checks. Inventory each Overseer step, builder, skill and hook the presentation needs. Mark each as directly reusable, implemented by a checked equivalent or blocking. Codex reading a Claude instruction file alone does not prove that Claude's hooks ran. Do not edit WorkWork or its pin.
4. **Use a separate Codex runner.** Evaluate [non-interactive execution](https://developers.openai.com/codex/noninteractive/) with structured events and [ChatGPT sign-in](https://developers.openai.com/codex/auth/). Verify against the installed version. Prefer an argument array and stdin over shell interpolation. Test spaces, quotes, Unicode and Windows paths. Confirm the desktop host can separate logs from machine-readable events. Parse partial lines safely. Disable the preview if it cannot supervise the process reliably.
5. **Report observed progress.** Show preflight, generation, asset checks, deck validation, review and filing. Count only actual validated files and images. Show activity without a percentage when totals are unknown. Persist the last confirmed stage. Never infer success from silence, an agent message or a process exit alone. Reject stale events after cancellation or retry. Use [model availability](https://developers.openai.com/codex/models/) and a real image probe independently.
6. **Validate before handoff.** Work in a fresh private attempt directory. The trusted controller checks expected names, roles, readable formats and complete output sets. Keep intermediate images and logs outside the watched folder. Only the controller stages validated deliverables and writes the terminal marker after all writes close. An interrupted or ambiguous attempt stays held until reconciled. Never use a partial set as a successful job.
7. **Preserve the filing contract.** Keep [generation schema v1](../../packages/generation-schema/schema/) unchanged. Write immutable `job.json` and `prompt.md` before running. Hash the exact ticket bytes. Write `finished.json` atomically once per settled attempt with the correct outcome and increasing attempt number. Test null or omitted `claudeExitCode` against both readers for Codex. Do not put a Codex exit code in that field. File Butler alone writes `receipt.json`. Match the job ID and exact ticket hash and require fresh evidence of the current run before displaying a result. The v1 receipt has no attempt number. Today the reader flags receipts older than the finish time. Test equal timestamps, clock skew and delayed writes. If freshness cannot be proven, hold the job for reconciliation and use a new job ID for a replacement only after ruling out prior filing. Preserve Review and explicit approval before requesting filing. Folder verification and cloud upload are separate facts.
8. **Recover conservatively.** Cancel the child process tree and confirm exit before freeing the queue. Hold on uncertain termination. Preserve failed attempts outside the output set. After a crash reconcile the process, ticket, marker and receipt before offering retry. No automatic reruns or cross-provider resume. For the pilot allow a clean in-place retry only before any terminal marker or handoff. Use the reconciliation rule above afterward. If a receipt already confirms filing, display it without filing again.

## Minimum regression checks

| Area | What must remain true |
| --- | --- |
| Existing installation | With the preview off or Codex absent, setup, Create, Claude model settings, generation, manual finish, resume, revisions, exams, whole-unit checkpoints, planner and phone jobs behave as before. |
| Failure paths | Missing CLI, expired sign-in, unsupported model, unavailable images, quota, offline mode, malformed event, no disk space and hung process produce an actionable message and no silent fallback. |
| Queue and files | Rapid clicks, close and reopen, stale receipt, changed WorkWork revision, duplicate output, wrong folder, tampered ticket and retry after partial failure never mix jobs or overwrite an original. |
| Filing | Reject or revise leaves the library alone. Approval files once. A missing test Drive preserves PC copies. Retry verifies remaining copies. Test undo and partial failure before any future filing change. |
| UI | Test both themes, narrow windows, keyboard access, reduced motion, disconnected states and honest progress. No duplicate settings page or extra user profile. |

Run the existing CI suites plus provider contract tests, simulated terminal tests and the two-PC exercise. Check that every new served module is listed in the preview build map. Record tested commit, date, sanitized results and recovery outcome. CI alone cannot establish Windows subscription access, image quality or a real cloud upload.

## Recovery and release decision

If a test fails, stop the preview, confirm no child remains, quarantine incomplete test jobs and reopen the unchanged production app. Check the baseline stamp, queue and settings. Never restore an old library over new work. If the preview cannot be isolated, do not launch it.

A later rollout needs a separate approved change and a tested way to disable Codex without losing pending work. Review [Content Factory publishing](../setup/CONTENT_FACTORY_UPDATES.md) and [Windows automation](../../.github/workflows/windows.yml) before any merge. Publishing the current artifact reaches both PCs. A version bump on main can trigger a File Butler update. Document how to restore the prior served files through the approved release process before requesting release. No File Butler release is planned for this pilot.

## Evidence to bring back to Matt

Record one line per test environment. Link only sanitized evidence. An untested item remains open.

| Environment | Revision and date | Sign-in and actual model | Images and deck | Receipt and retry | Recovery | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| Local harness | Pending | Untested | Untested | Untested | Untested | Hold |
| Home PC sandbox | Pending | Untested | Untested | Untested | Untested | Hold |
| School PC sandbox | Pending | Untested | Untested | Untested | Untested | Hold |

## Claude Code review log

**Pending.** Please edit the proposal above and append one row per finding. No coding or deployment in this review.

| Reviewer and revision | Risk or assumption | Evidence and proposed correction | Open or resolved |
| --- | --- | --- | --- |
| Claude Code | Can the artifact launch and supervise Codex without exposing live storage or publishing? | Pending | Open |
| Claude Code | Which WorkWork hooks and checks require an equivalent for slides? | Pending | Open |
| Claude Code | Can a failed or cancelled attempt ever trigger approval, matching or filing through existing readers? | Pending | Open |
| Claude Code | Can both installed builds recover cleanly if the provider metadata disappears? | Pending | Open |

**Implementation approval** pending. **Release approval** withheld. **Live tests** none.
