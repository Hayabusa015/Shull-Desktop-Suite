# Photo pilot: can Codex make pictures on Matt's ChatGPT plan, from his Windows PC, the way
# Content Factory would call it (codex exec, non-interactive)? Makes at most 3 pictures.
# Paste the whole block into a fresh PowerShell window and press Enter. The & { } wrapper makes any stop end the whole test.
# Nothing touches Content Factory, File Butler, WorkWork or Drive.
& {
$ErrorActionPreference = 'Continue'   # native tools write to stderr; every stop below is an explicit throw
if ($env:OPENAI_API_KEY -or $env:CODEX_API_KEY -or $env:OPENAI_BASE_URL) { throw 'An API key or provider override is set in this window. Stop: this test must use your ChatGPT plan only.' }
codex --version
$login = (codex login status 2>&1 | Out-String)
Write-Host $login
if ($login -notmatch 'ChatGPT') { throw 'Codex is not signed in with ChatGPT. Stop without making pictures.' }
$help = (codex exec --help 2>&1 | Out-String)
foreach ($flag in '--ephemeral', '--sandbox', '--json') { if ($help -notmatch [regex]::Escape($flag)) { throw "This Codex has no $flag flag. Stop and tell Claude the version above." } }
Write-Host "`nBefore going on: in another window run 'codex', type /status, check you have included usage left and no paid credits will be used, then /exit."
if ((Read-Host 'Included usage left and no paid credits? Type yes') -ne 'yes') { throw 'Stopped at your answer. Nothing was made.' }
$root = Join-Path ([IO.Path]::GetTempPath()) ('ShullPhotoTest-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $root | Out-Null
Set-Location -LiteralPath $root
git init -q
if ($LASTEXITCODE -ne 0) { throw 'Git is needed for this test and did not run. Stop.' }
$style = 'A cinematic, glossy, high-contrast digital render on a dark charcoal ground (#14161B), lit with warm orange (#FF6B1A) rim light and cool cyan-blue (#3DD6F4) fill, soft smoky wisps of haze in those two colours, shallow depth of field. No text, letters, labels, numbers, chemical symbols, logos, watermarks or people.'
$tests = @(
  @{ file = 'ionic-opener.png'; shape = 'square 1:1'; subject = 'A single glowing cube-shaped crystal of table salt resting on dark stone, lit from behind with rim light, a faint haze around it, tiny salt grains scattered in soft focus. Keep the left edge of the image dark.' },
  @{ file = 'salt-lattice.png'; shape = 'wide 16:9'; subject = 'A glossy 3D model of a sodium chloride crystal lattice: a cube of spheres in straight rows that alternate in every direction, larger blue spheres and smaller orange spheres, each sphere touching only spheres of the other color, seen slightly from above, floating in dark haze.' },
  @{ file = 'burning-magnesium.png'; shape = 'wide 16:9'; subject = 'A strip of magnesium ribbon held in metal tongs, burning with a brilliant white flame, white sparks and white smoke rising into darkness, warm glow on the tongs.' }
)
Add-Type -AssemblyName System.Drawing
$results = @(); $total = [Diagnostics.Stopwatch]::StartNew()
foreach ($t in $tests) {
  $prompt = "Use only your built-in image generation tool to make one image, $($t.shape). $($t.subject) $style Save it as $($t.file) in this folder. Do not use API keys, external services, web downloads or drawing scripts. If built-in image generation is unavailable, stop and say so."
  $events = [IO.Path]::ChangeExtension($t.file, 'events.jsonl')
  $clock = [Diagnostics.Stopwatch]::StartNew()
  codex exec --ephemeral --sandbox workspace-write --json $prompt | Out-File -Encoding utf8 $events
  $code = $LASTEXITCODE; $clock.Stop()
  $path = Join-Path $root $t.file
  $size = 'missing'
  if (Test-Path -LiteralPath $path) { $img = [Drawing.Image]::FromFile($path); try { $size = "$($img.Width)x$($img.Height)" } finally { $img.Dispose() } }
  $toolSeen = [bool](Select-String -Path $events -Pattern 'image_gen|imagegen|image_generation' -Quiet)
  $results += [pscustomobject]@{ Picture = $t.file; Seconds = [math]::Round($clock.Elapsed.TotalSeconds); ExitCode = $code; Size = $size; ImageToolSeen = $toolSeen }
  if ($size -eq 'missing') { Write-Host "No picture was saved for $($t.file). Stopping here, with no retry."; break }
}
$total.Stop()
$summary = ($results | Format-Table -AutoSize | Out-String) + "Total: $([math]::Round($total.Elapsed.TotalSeconds)) s for $(@($results | Where-Object Size -ne 'missing').Count) picture(s). Your hand-made time: 4 min 32 s for 9.`n" + $login
$summary | Out-File -Encoding utf8 (Join-Path $root 'results.txt')
Write-Host $summary
Write-Host "Pictures and results.txt are in: $root"
Write-Host "Now run 'codex', type /status, and note whether included usage went down and whether any paid credits were used."
explorer.exe $root
}
