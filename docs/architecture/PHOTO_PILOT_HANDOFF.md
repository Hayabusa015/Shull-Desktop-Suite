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
