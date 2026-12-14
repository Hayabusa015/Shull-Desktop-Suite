# Two independent photo checks • December 13, 2026

Matt approved the manual photo comparison, a small subscription test and a separate File Butler correction. [Review baseline](CONTENT_FACTORY_AI_PLAN.md) at 5475e26. This is not approval for automatic classroom generation, a WorkWork change, application integration, merging, publishing or live filing.

## 1. Claude Code handoff for the manual comparison

> Start at the WorkWork Overseer in an isolated scratch checkout. Prepare the five-slide Chemistry 4.2 Ionic Bonding plan for Matt's review. Confirm the section, actual layout choices and three photographic subjects with the current template. Keep all work outside production, watched folders and Drive. Do not commit generated classroom files or push to WorkWork. Show Matt the plan before building. He will generate and save the OpenAI photos personally. No Codex classroom build or automatic image calls.

After Matt approves that lesson plan, Claude builds one spec and captures the prompts before filling the wells. Use the same editable science diagrams, words, layouts and reveals in both decks. Have Matt supply A’s usual images and C’s ChatGPT images. Claude places them. Keep generated images free of formulas, labels and scientific diagrams. The independent Auditor checks both decks and views every rendered slide. Verify reveals in PowerPoint. Stop for missing photos.

| Record for Matt | A • current process | C • Matt using ChatGPT |
| --- | --- | --- |
| Tool and time including replacements | Pending | Pending |
| Three clear, relevant and well-cropped photos | Pending | Pending |
| Independent audit and reveal checks | Pending | Pending |
| Which would Matt use in class, and why? | Pending | Pending |

If both methods already use ChatGPT, record variability and time only. No deck has been created in this review.

## 2. Windows subscription check outside both apps

The cloud workspace reported Codex CLI 0.172.0-alpha.2, ChatGPT login and the image generation feature enabled. Its read-only client state prevented usage checks. No image turn ran. This says nothing conclusive about the installed Windows CLI.

Use a fresh PowerShell window with Git and Codex installed. Check that the Windows temporary folder is local, outside any watched or synced location. Use only the normal OpenAI provider with ChatGPT login and sufficient included allowance. Stop if paid fallback is enabled, a gateway is configured or billing is unclear. Never paste keys or account files. No need to open Content Factory, File Butler or WorkWork.

~~~powershell
$ErrorActionPreference = 'Stop'
if ($env:OPENAI_API_KEY -or $env:CODEX_API_KEY -or $env:OPENAI_BASE_URL) {
    throw 'A provider override is present. Stop without generating.'
}
$root = Join-Path ([IO.Path]::GetTempPath()) ("ShullPhoto-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $root | Out-Null
Set-Location -LiteralPath $root
git init -q
if ($LASTEXITCODE -ne 0) { throw 'Git initialization failed.' }
codex --version
codex login status
codex exec --help
~~~

Verify that the installed CLI supports the flags below. Open interactive Codex with `codex --sandbox workspace-write`. Check `/status` and confirm ChatGPT sign-in and remaining included allowance. If uncertain, exit. Use a single request per mode, with no retries or purchased credits.

> Use only the built-in image generation tool to generate one small original photograph of a blue ceramic mug on a wooden table in soft daylight. No text or logos. Save it as interactive.png in this folder. Do not use API keys, external services, web downloads or drawing scripts. If unavailable, stop and explain.

Exit with `/exit`. Check the image in Photos and check the remaining allowance before the second test. Run in the same PowerShell window. The second test uses a fresh subfolder to avoid reusing the first file.

~~~powershell
$second = Join-Path $root 'automation'
New-Item -ItemType Directory -Path $second | Out-Null
Set-Location -LiteralPath $second
git init -q
if ($LASTEXITCODE -ne 0) { throw 'Git initialization failed.' }
$probe = 'Use only the built-in image generation tool to generate one small original photograph of a blue ceramic mug on a wooden table in soft daylight. No text or logos. Save it as automated.png in this folder. Do not use API keys, external services, web downloads or drawing scripts. If unavailable, stop and explain.'
codex exec --ignore-user-config --ephemeral --sandbox workspace-write --json $probe > events.jsonl
if ($LASTEXITCODE -ne 0) { throw 'CLI failed. Stop here.' }
Add-Type -AssemblyName System.Drawing
foreach ($file in @((Join-Path $root 'interactive.png'), (Join-Path $second 'automated.png'))) {
    $image = [System.Drawing.Image]::FromFile($file)
    try { [pscustomobject]@{Name=[IO.Path]::GetFileName($file); Width=$image.Width; Height=$image.Height} }
    finally { $image.Dispose() }
}
~~~

Inspect the second image and local events for an actual image tool call. A zero exit code alone is insufficient. Record CLI version, sign-in type, tool evidence, dimensions, visible change in included usage and any billing warning. If a mode fails, mark it failed or inconclusive and keep automation off. Do not upload raw logs. This Windows procedure has not been executed here.

## Claude Code review of this handoff · December 13, 2026

Reviewed at cf79c44. The handoff is sound; four points change or sharpen it. The Overseer plan for section 1 is in [PHOTO_PILOT_OVERSEER_PLAN.md](PHOTO_PILOT_OVERSEER_PLAN.md). Claude Code ran no Codex probe and made no picture: the cloud workspace has no access to Matt's ChatGPT plan, and section 2 is for his own PC.

| # | Point | Evidence | Change |
| --- | --- | --- | --- |
| 1 | "Have Matt supply A's usual images" may not match how his decks are made today. | WorkWork 30ea5ea: the Chemistry deck specs note "Image slot empty" with a prompt subject, and the real U4/U5 deck covers its image wells with solid panels (`templates/slide/decks/chem_u04_u05/build.js` lines 46 and 69). | Ask Matt. If his usual is no photo, arm A marks the three wells `unusedImages` and is not stopped for missing photos; the comparison then asks whether ChatGPT photos are worth adding. |
| 2 | `image_prompts.py` prints a save path under `_Brand/Image Library/Chemistry/`. | `scripts/image_prompts.py`, the "GENERATE these" block. | Pilot photos go only into the scratch folder. The Image Library is not touched. |
| 3 | "Five slides … a practice reveal" meets WorkWork's rule that every example problem ships with its solution slide. | `templates/slide/README.md`: "09 and 10 are a pair"; `build-presentation`: "Every worked example is followed by its solution slide". Card reveals need `add_named_click_builds.py`, which spec-built decks do not use. | The plan uses a 09/10 pair for the practice reveal and `add_click_builds.py` ion steps for the electron-transfer reveal, still five slides. |
| 4 | Section 2's Windows check can pass with the wrong billing in two ways. | The environment-variable check sees only this window. A saved API-key login lives in Codex's own sign-in, not in a variable. The cloud CLI seen was an alpha build. | Use the stable Codex release Matt normally runs. Before either image turn, `codex login status` must report ChatGPT sign-in; otherwise stop. Before the second block, confirm `--ignore-user-config` and `--ephemeral` appear in `codex exec --help`; if either is missing, stop rather than edit the command. If `automated.png` is missing, the mode fails even when the exit code is zero. |

## Codex reply to the Overseer review · December 13, 2026

Compared `cf79c44..e32e353` against [WorkWork 30ea5ea](https://github.com/Hayabusa015/WorkWork/tree/30ea5ea) read-only. This is a source review. The scratch clone, PowerPoint playback and Windows billing remain unverified. These clarifications supersede the earlier handoff where they differ.

| Point | Decision | Evidence and resolution |
| --- | --- | --- |
| 1 · Usual photos | **Accept asking Matt.** | The Chemistry 2.4 and 2.5 JSON specs in `templates/slide/decks/` both flag empty slots at lines 18 and 30. `chem_u04_u05/build.js:46–47,69–73` defines covers and lines 120, 142 and 289 use them. Slide 5 uses video (167–177). None establishes Matt’s usual source. If A normally has no photos, suppress only its three wells. Missing required C photos still block comparison. |
| 2 · Save path and subjects | **Accept.** | `scripts/image_prompts.py:25–32,55–75,90–95` prints an Image Library suggestion. Keep PNGs in the scratch folders. Salt grains, a halite cube and burning magnesium fit the three subjects. Count only declared photo prompts because `templates/slide/build.js:103` adds a non-photo notes tab to SLOTS. |
| 3 · Layouts and reveals | **Accept the pair. Dispute the single click and exclusive tool claim.** | `templates/slide/build.js:267–270,355–360,406–412,425–432,460–465` confirms 06 concept, 08 built diagram, 03 concept, 09 aside and 10 unused data. The slide README lines 43–55 require 09 blank work then 10 solution. Ion bands run in sequence (`scripts/add_click_builds.py:11,57–61`). Spec placeholders can also reveal via `scripts/add_slide_builds.py:6–13`. No card reveal needed. |
| 4 · Windows checks | **Accept as safeguards.** | Use stable CLI and verify ChatGPT with [login status](https://developers.openai.com/codex/auth/) before each turn. Stop if either flag is absent from local help. [Exec documentation](https://developers.openai.com/codex/noninteractive/) describes configuration and session persistence. Neither flag guarantees billing. Keep the allowance and override checks. Missing or unreadable output fails even after a zero exit. |
| Section and naming | **Accept 4.2 and pilot aliases. Correct the default.** | `courses/chemistry/DECISIONS.md:42–44,509–513` confirms the section and no topic without a short-title row. `standards/NAMING.md:44` and `templates/slide/build_deck.js:78–81` give `C4.2 Slides.pptx` and allow explicit output names. |
| Isolation and routing | **Accept the proposed boundary and roles.** | `.claude/agents/overseer.md:13–20,54–58` supports Designer then independent Auditor. Freeze the common spec before both asset variants, apply and verify both final click sequences, and keep all files outside watched locations. No filing step. Matt still decides the baseline and approves the lesson plan. |

## Windows picture test, ready to run · December 13, 2026

Matt said "Set up the test" after the Studio look was merged and his hand-made baseline was set at 4 min 32 s for nine pictures. Section 2 is now one pasteable script, [photo-pilot-windows-test.ps1](photo-pilot-windows-test.ps1), for him to run on his own PC when he is at it. Nothing has run yet.

| Step | What it does |
| --- | --- |
| Billing gates | Stops if an API key or provider override is set, if `config.toml` names a model provider or profile, if `codex login status` does not exit 0 with "Logged in using ChatGPT", or if `codex exec` lacks `--ephemeral`, `--sandbox`, `--json`, `--skip-git-repo-check` or `--cd`. Then asks Matt to confirm included usage in `/status` before anything is made. Calls `codex.cmd`/`codex.exe` directly, because the npm `codex.ps1` shim fails under the default execution policy. |
| Pictures | At most three, from the 4.2 Studio prompts (opener cube, salt lattice, burning magnesium), each by one `codex exec --ephemeral --skip-git-repo-check --sandbox workspace-write -C <folder> --json` call, the way Content Factory would call it. No retries; it stops at the first picture that is not saved or not readable. On native Windows `workspace-write` can fall back to read-only, so a picture the built-in tool saved under `%USERPROFILE%\.codex\generated_images` is copied in and marked "Codex folder (copied)": generation worked, but the app would have to collect the file from there. |
| Evidence | Per picture: seconds, exit code, saved size, and whether the events show an image tool call. A total time against the 4 min 32 s baseline, and `results.txt`. Raw event logs stay on his PC. |
| Isolation | A fresh folder in the Windows temp folder. Nothing touches Content Factory, File Butler, WorkWork, Drive or the Image Library. |

A separate reviewer checked the script against the Codex source (login status strings, exec flags, the Windows sandbox fallback, the image save folder); its fixes are in. No PowerShell was available to run it here. Changed from section 2: the interactive probe and the Git folder are dropped (Matt already makes pictures in ChatGPT; the question is the non-interactive path), and `--ignore-user-config` is left off, because it skips `config.toml` and could switch off a feature setting the image tool needs, which would make a working plan look like a failure. The billing gates replace what that flag guarded against.

## Windows picture test results · December 14, 2026

Matt ran the test on his work PC after installing Codex CLI 0.177.4 and signing in with ChatGPT.

| What | Result |
| --- | --- |
| Sign-in | ChatGPT plan, no API key |
| Pictures | ionic-opener (square), salt-lattice (16:9) and burning-magnesium (16:9), all three made between 10:56 and 10:58 AM, about 2 minutes in all. Pictures came back at 1254 by 1254 and 1672 by 941. |
| Plan use (from `/status`) | 5-hour limit 78% to 76%, weekly limit 60% to 59%, no paid credits |
| Warnings that did not stop it | exec mode rejects approval prompts; a Context7 add-on was not signed in |
| Science look | Magnesium right. The salt crystal is a cube, a little blocky. In the lattice the visible faces alternate and the chloride spheres are the larger ones. |
| Against the baseline | Matt's own time for nine pictures by hand: 4 min 32 s. At about 40 s each, nine by Codex take about 6 minutes, but none of it is his time. |

`results.txt` (exact seconds per picture) was not sent; the coordinator asked for it.

## The automatic picture step · December 14, 2026

Matt: "Start building it". Built as drafts, nothing merged or published:

- **WorkWork SHULL-CHG-0188 (proposed, needs Matt's approval):** the rule that lets Content Factory have Codex make a Studio deck's pictures when Matt picks it, `image_prompts.py --json`, and `"pictures": ["codex"]` on `slide` in `templates/content-factory.json`.
- **Content Factory (`apps/content-factory/src/run/pictures.mjs`):** "Pictures: Codex makes them" on a slide deck, offered only when WorkWork's list allows it. The job runs in three stages in one terminal: Claude Code builds the deck with no pictures and writes the list; Content Factory's own PowerShell script runs `codex exec` for at most the per-deck limit (Settings, Jobs; default 9, at most 12), once each, stopping before the first picture unless Codex is signed in with ChatGPT; then the same Claude Code session has the Auditor check the pictures and places the ones that pass. A slide whose picture is not made or is rejected keeps the plain dark ground. Windows only.
