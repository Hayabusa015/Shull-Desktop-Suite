/* Pictures by Codex (WorkWork SHULL-CHG-0188): for a Studio slide deck Matt marks "Codex makes them",
 * a job runs in three stages in the same terminal:
 *
 *   build    Claude Code builds the deck with no pictures and writes pictures/request.json
 *            (WorkWork's `image_prompts.py --json`), then .done.json.
 *   pictures Content Factory checks that list, keeps at most Matt's cap, writes pictures/plan.json and
 *            its own PowerShell script, and runs it: `codex exec` once per picture, signed in with
 *            his ChatGPT plan only. The script writes pictures/results.json.
 *   place    Content Factory checks each file itself (a real PNG, JPEG or WebP, big enough), writes
 *            pictures/checked.json and pictures/place.md, and resumes the same Claude Code session to
 *            have the Auditor check them and place the ones that pass.
 *
 * Everything here is plain functions over `sys` (see core/host.mjs), so the tests hand it a fake.
 * Nothing here deletes a file. pictures/ is a sub-folder, which File Butler never files. */

export const CODEX_CHOICE = 'Codex makes them';
export const PICTURES_OPTION = { id: 'pictures', label: 'Pictures', kind: 'choice', choices: ['', CODEX_CHOICE] };
export const PICTURE_CAP = { min: 1, max: 12, def: 9 };

/** The two slide looks (WorkWork SHULL-CHG-0186, 0189), as Create shows them. */
export const LOOK_CHOICES = { studio: 'Studio', classic: 'Classic (twelve layouts)' };
/** The Look choice, the template's default first (a select with no saved pick shows the first). */
export const lookOption = (def) => ({ id: 'look', label: 'Look', kind: 'choice', choices: def === 'classic' ? [LOOK_CHOICES.classic, LOOK_CHOICES.studio] : [LOOK_CHOICES.studio, LOOK_CHOICES.classic] });
/**
 * The look a deck is built in: Codex pictures (when offered) need the Studio look. Otherwise, when
 * WorkWork names a default look (`def`), Matt's pick, else that default. With no default the Look
 * choice isn't offered, a saved pick is ignored, and the deck is classic, as before SHULL-CHG-0189.
 */
export function deckLook(options = {}, def = null, { codexOffered = false } = {}) {
  if (codexOffered && wantsPictures(options)) return 'studio';
  if (!def) return 'classic';
  if (options.look === LOOK_CHOICES.studio) return 'studio';
  if (options.look === LOOK_CHOICES.classic) return 'classic';
  return def === 'studio' ? 'studio' : 'classic';
}

export const DIR = 'pictures';
export const MADE = 'made';
export const FILES = {
  request: 'request.json', plan: 'plan.json', script: 'make-pictures.ps1', results: 'results.json',
  checked: 'checked.json', place: 'place.md', review: 'review.json', spec: 'deck-spec.json',
};
const REQUEST_SCHEMA = 'shull.pictures/1';

/** The cap Matt set (Settings), kept between 1 and 12. */
export const cleanCap = (n) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) && v >= PICTURE_CAP.min ? Math.min(v, PICTURE_CAP.max) : PICTURE_CAP.def;
};

/**
 * What n pictures use of the ChatGPT plan, from the Windows test on 2026-12-14: 3 pictures took the
 * 5-hour limit from 78% to 76% and the weekly limit from 60% to 59%. An estimate, rounded up.
 */
export const usageEstimate = (n) => ({ fiveHour: Math.ceil((n * 2) / 3), weekly: Math.max(1, Math.ceil(n / 3)) });

/** Did Matt pick Codex pictures for this job? */
export const wantsPictures = (options = {}) => options.pictures === CODEX_CHOICE;

const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.png$/;
/**
 * Text that can sit inside one PowerShell argument to codex.exe: Windows PowerShell 5.1 passes
 * embedded double quotes and backslashes to native programs badly, and an npm install of Codex is a
 * .cmd file, where cmd.exe expands %NAME%; so quotes, backslashes, backticks, $ and % are changed or
 * dropped, with control characters and runs of spaces.
 */
export const cleanPromptText = (s) => String(s ?? '')
  .replace(/["“”„]/g, "'")
  .replace(/[\\`$%]/g, ' ')
  .replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Check the list Claude Code wrote and keep at most `cap` pictures, in the deck's order.
 * @returns {{take: object[], over: object[], problems: string[], style: string}} `take` empty when unusable
 */
export function checkRequest(json, cap) {
  const problems = [];
  if (!json || typeof json !== 'object' || json.schema !== REQUEST_SCHEMA || !Array.isArray(json.pictures)) {
    return { take: [], over: [], problems: [`The picture list isn't a ${REQUEST_SCHEMA} list from WorkWork's image_prompts.py --json.`], style: '' };
  }
  const style = cleanPromptText(json.style);
  if (!style) problems.push('The picture list has no style paragraph.');
  const seen = new Set();
  const ok = [];
  for (const p of json.pictures) {
    const file = String(p?.file ?? '');
    const why = !FILE.test(file) ? `"${file.slice(0, 60)}" isn't a plain .png file name`
      : seen.has(file.toLowerCase()) ? `${file} is listed twice`
      : !['picture', 'background'].includes(p.kind) ? `${file} is neither a picture nor a background`
      : !['1:1', '16:9'].includes(p.shape) ? `${file} has no shape (1:1 or 16:9)`
      : !cleanPromptText(p.subject) ? `${file} has no subject`
      : cleanPromptText(p.subject).length > 1500 ? `${file}'s subject is too long`
      : null;
    if (why) { problems.push(`Left out: ${why}.`); continue; }
    seen.add(file.toLowerCase());
    ok.push({
      slide: Number.isInteger(p.slide) ? p.slide : null, kind: p.kind, file, shape: p.shape,
      subject: cleanPromptText(p.subject), check: p.check ? cleanPromptText(p.check).slice(0, 600) : null,
    });
  }
  if (!style) return { take: [], over: ok, problems, style };
  const n = cleanCap(cap);
  return { take: ok.slice(0, n), over: ok.slice(n), problems, style };
}

/** The words Codex is given for one picture. Only its built-in image tool, and nothing that could cost money. */
export function codexPrompt(style, p) {
  const shape = p.shape === '1:1' ? 'square 1:1' : 'wide 16:9 landscape';
  return cleanPromptText(`Use only your built-in image generation tool to make one image, ${shape}. ${p.subject} Match this look: ${style} Save it as ${p.file} in this folder. Do not use API keys, external services, web downloads or drawing scripts. If built-in image generation is unavailable, stop and say so.`);
}

/** pictures/plan.json: what the script makes, in order. */
export function planFile({ jobId, style, take, cap }) {
  return { schema: 'shull.picture-plan/1', jobId, cap: cleanCap(cap), pictures: take.map((p) => ({ ...p, prompt: codexPrompt(style, p) })) };
}

/**
 * The PowerShell script Content Factory writes into pictures/ and runs (Windows PowerShell 5.1 and 7).
 * Based on the script Matt ran on 2026-12-14, without its questions: Matt's yes is picking
 * "Codex makes them" for this deck. It stops before the first picture if Codex isn't signed in with
 * ChatGPT or its config names another provider. API key variables are removed for Codex only.
 * One try per picture; it stops at a usage-limit message, or after two failures in a row.
 * A picture already in made/ is not made again (a resumed run spends nothing twice).
 */
export function pictureScript() {
  return String.raw`# Content Factory: pictures by Codex (WorkWork SHULL-CHG-0188). Written by Content Factory; do not edit.
$ErrorActionPreference = 'Continue'
$here = $PSScriptRoot
$made = Join-Path $here 'made'
$resultsPath = Join-Path $here 'results.json'
$results = New-Object System.Collections.ArrayList
$state = @{ stopped = $null; codex = $null; login = $null }
function Save-Results {
  $o = [ordered]@{ schema = 'shull.picture-results/1'; finishedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); stopped = $state.stopped; codex = $state.codex; login = $state.login; pictures = @($results) }
  $tmp = Join-Path $here '.results.tmp'
  ($o | ConvertTo-Json -Depth 5) | Out-File -Encoding utf8 -FilePath $tmp
  Move-Item -LiteralPath $tmp -Destination $resultsPath -Force
}
function Stop-Here($why) { $state.stopped = $why; Write-Host ''; Write-Host "Pictures stopped: $why" -ForegroundColor Yellow; Save-Results; exit 2 }
foreach ($v in 'OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL') { if (Test-Path "Env:$v") { Remove-Item "Env:$v"; Write-Host "$v is set on this PC; it is left out for Codex, which uses your ChatGPT plan only." } }
$codex = (Get-Command codex -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $codex) { Stop-Here 'Codex was not found on this PC. Install it (npm install -g @openai/codex) and sign in with ChatGPT before your next deck. Nothing was made.' }
$state.codex = ((& $codex --version 2>&1 | ForEach-Object { "$_" }) -join ' ').Trim()
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$cfg = Join-Path $codexHome 'config.toml'
if ((Test-Path -LiteralPath $cfg) -and (Select-String -LiteralPath $cfg -Pattern '^\s*(model_provider|profile)\s*=|^\s*\[(model_providers|profiles)' -Quiet)) { Stop-Here 'Your Codex config.toml names a model provider or profile, so it might not use your ChatGPT plan. Nothing was made.' }
$login = (& $codex login status 2>&1 | ForEach-Object { "$_" }) -join ' '
$state.login = $login.Trim()
if ($LASTEXITCODE -ne 0 -or $login -notmatch 'Logged in using ChatGPT') { Stop-Here 'Codex is not signed in with ChatGPT. Run codex login and choose Sign in with ChatGPT before your next deck. Nothing was made.' }
$help = (& $codex exec --help 2>&1 | ForEach-Object { "$_" }) -join ' '
foreach ($flag in '--ephemeral', '--sandbox', '--json', '--skip-git-repo-check', '--cd') { if ($help -notmatch [regex]::Escape($flag)) { Stop-Here "This Codex ($($state.codex)) has no $flag option. Update Codex before your next deck. Nothing was made." } }
$plan = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $here 'plan.json') | ConvertFrom-Json
New-Item -ItemType Directory -Force -Path $made | Out-Null
$gen = Join-Path $codexHome 'generated_images'
$failedInARow = 0; $n = 0; $all = @($plan.pictures).Count
foreach ($p in @($plan.pictures)) {
  $n++
  $target = Join-Path $made $p.file
  if (Test-Path -LiteralPath $target) { [void]$results.Add([ordered]@{ file = $p.file; outcome = 'already-made'; seconds = 0; savedIn = 'made' }); Write-Host "[$n/$all] $($p.file) is already made."; continue }
  Write-Host "[$n/$all] Making $($p.file) ..."
  $events = Join-Path $here ('.' + [IO.Path]::GetFileNameWithoutExtension($p.file) + '.events.jsonl')
  $start = Get-Date
  $clock = [Diagnostics.Stopwatch]::StartNew()
  & $codex exec --ephemeral --skip-git-repo-check --sandbox workspace-write -C $made --json $p.prompt | Out-File -Encoding utf8 -FilePath $events
  $code = $LASTEXITCODE; $clock.Stop()
  $savedIn = 'made'
  if (-not (Test-Path -LiteralPath $target)) {
    # On Windows the sandbox can fall back to read-only; Codex's own tool still saves the picture in its folder.
    $new = Get-ChildItem -LiteralPath $gen -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.png', '.jpg', '.jpeg', '.webp' -and $_.LastWriteTime -ge $start } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($new) { Copy-Item -LiteralPath $new.FullName -Destination $target; $savedIn = 'codex-folder' }
  }
  $limit = [bool](Select-String -LiteralPath $events -Pattern 'usage limit|rate limit|quota|insufficient_quota|purchase more credits' -Quiet -ErrorAction SilentlyContinue)
  $tool = [bool](Select-String -LiteralPath $events -Pattern 'image_gen|imagegen|image_generation' -Quiet -ErrorAction SilentlyContinue)
  $ok = Test-Path -LiteralPath $target
  [void]$results.Add([ordered]@{ file = $p.file; outcome = $(if ($ok) { 'made' } else { 'not-made' }); seconds = [math]::Round($clock.Elapsed.TotalSeconds); exitCode = $code; savedIn = $(if ($ok) { $savedIn } else { $null }); imageTool = $tool })
  Save-Results
  if ($ok) { $failedInARow = 0; Write-Host "      made in $([math]::Round($clock.Elapsed.TotalSeconds)) s" -ForegroundColor Green } else { $failedInARow++; Write-Host '      not made (no retry)' -ForegroundColor Yellow }
  if ($limit) { Stop-Here 'Codex reported a usage limit. The rest keep the plain dark ground; nothing was bought.' }
  if ($failedInARow -ge 2) { Stop-Here 'Two pictures in a row were not made, so Content Factory stopped asking. The rest keep the plain dark ground.' }
}
Save-Results
Write-Host ''
Write-Host "Pictures done: $(@($results | Where-Object { $_.outcome -ne 'not-made' }).Count) of $all made."
exit 0
`;
}

/** The line typed into the terminal's PowerShell to run the script, then end with its exit code. */
export function pictureCommandLine(scriptPath) {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  return `& powershell.exe -NoProfile -ExecutionPolicy Bypass -File ${q(scriptPath)}; exit $LASTEXITCODE`;
}

/** What a picture file is, from its first bytes, and its width and height when they can be read. */
export function imageInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  const u32 = (i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { kind: 'png', width: u32(16), height: u32(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { kind: 'jpeg', height: (b[i + 5] << 8) + b[i + 6], width: (b[i + 7] << 8) + b[i + 8] };
      i += 2 + ((b[i + 2] << 8) + b[i + 3]);
    }
    return { kind: 'jpeg', width: null, height: null };
  }
  if (b.length > 30 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return { kind: 'webp', width: null, height: null };
  return null;
}

/** Smallest side a picture may have, and the fewest bytes. */
export const MIN_SIDE = 512;
const MIN_BYTES = 20000;
const b64ToBytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * After the script: Content Factory's own check of every file it was meant to make. A file that is
 * missing, not a picture, or too small is left out (and stays where it is). It reads the files
 * themselves, so it never trusts the script's own report.
 * @returns {{checked: object[], missing: object[], stopped: string|null, results: object|null}}
 */
export async function checkMade(sys, jobDir) {
  const dir = sys.join(jobDir, DIR);
  const readJson = async (name) => { try { return JSON.parse((await sys.readText(sys.join(dir, name))).replace(/^﻿/, '')); } catch { return null; } };
  const plan = await readJson(FILES.plan);
  const results = await readJson(FILES.results);
  const checked = [];
  const missing = [];
  for (const p of Array.isArray(plan?.pictures) ? plan.pictures : []) {
    const path = sys.join(dir, MADE, p.file);
    const r = (Array.isArray(results?.pictures) ? results.pictures : [results?.pictures]).find((x) => x?.file === p.file) ?? null;
    let why = null;
    let info = null;
    if (!(await sys.exists(path))) why = 'not made';
    else {
      let bytes = null;
      try { bytes = b64ToBytes(await sys.readBase64(path)); } catch { why = "couldn't be read"; }
      if (bytes) {
        info = imageInfo(bytes);
        if (!info) why = 'not a picture file';
        else if (info.kind !== 'png') why = `a ${info.kind.toUpperCase()} file, not a PNG`;
        else if (bytes.length < MIN_BYTES) why = 'too small to be a real picture';
        else if (info.width != null && (info.width < MIN_SIDE || info.height < MIN_SIDE)) why = `only ${info.width} by ${info.height}`;
      }
    }
    const { prompt: _prompt, ...rest } = p;
    const row = { ...rest, seconds: Number.isFinite(r?.seconds) ? r.seconds : null };
    if (why) missing.push({ ...row, why });
    else checked.push({ ...row, format: info.kind, width: info.width, height: info.height });
  }
  return { checked, missing, stopped: typeof results?.stopped === 'string' ? results.stopped : null, results };
}

/** The instructions for the place stage, written into pictures/place.md. Paths use the job's separator. */
export function placePrompt({ jobFolder, sep = '/', checked, missing, over = [], stopped = null }) {
  const pics = [jobFolder, DIR].join(sep);
  const made = [pics, MADE].join(sep);
  const L = [];
  L.push('# Check and place the pictures Codex made');
  L.push('');
  L.push(`Content Factory ran Codex for this deck (WorkWork SHULL-CHG-0188, \`templates/slide/studio/README.md\`, "Pictures by Codex"). The files below are in \`${made}\`. Content Factory checked that each is a real picture file of a usable size; nothing has checked what is in them yet.`);
  L.push('');
  L.push('## Made');
  for (const p of checked) L.push(`- Slide ${p.slide ?? '?'} ${p.kind} \`${p.file}\` (${p.shape}): ${p.subject}${p.check ? `\n  Check: ${p.check}` : ''}`);
  if (missing.length || over.length) {
    L.push(''); L.push('## Not made (these slides keep the plain dark ground)');
    for (const p of missing) L.push(`- \`${p.file}\`: ${p.why}`);
    for (const p of over) L.push(`- \`${p.file}\`: over the deck's picture limit`);
  }
  if (stopped) { L.push(''); L.push(`Codex stopped early: ${stopped}`); }
  L.push('');
  L.push('## Steps');
  L.push('1. Have the Auditor (`.claude/agents/auditor.md`) check the pictures, as a helper: this session built the deck, so it does not judge them. The Auditor opens every picture above. A picture with a Check line passes only if what the Check line asks for is plainly true and nothing in it contradicts the slide\'s science. Every picture fails if it shows text, letters, numbers, chemical symbols, logos, watermarks or people.');
  L.push(`2. Move each picture that fails into \`${[pics, 'rejected'].join(sep)}\`, and write its reason there in \`reasons.md\`. Never edit, crop or redraw a picture, and never make a new one.`);
  L.push(`3. Build the deck again from \`${[pics, FILES.spec].join(sep)}\` with \`--pictures ${made}\`, over the same file in the job folder, with exactly its expected name. A slide whose picture is missing or rejected keeps the plain dark ground.`);
  L.push("4. Run WorkWork's QA gate on the rebuilt deck (`audit-deliverable`) and fix or state anything it finds.");
  L.push(`5. Write \`${[pics, FILES.review].join(sep)}\`: \`{"placed": ["file.png", ...], "rejected": [{"file": "...", "reason": "..."}], "missing": ["file.png", ...]}\`.`);
  L.push('6. Write `.done.json` in the job folder, containing `{"done": true}`, then give a short final report: how many pictures were placed, and each rejected one with its reason.');
  return L.join('\n') + '\n';
}

/** The prompt section a Studio deck gets when Matt makes its pictures himself (SHULL-CHG-0189). */
export function studioJobLines({ jobFolder, sep = '/' }) {
  const pics = [jobFolder, DIR].join(sep);
  const made = [pics, MADE].join(sep);
  return [
    '',
    '## Look: Studio (WorkWork SHULL-CHG-0186, 0189)',
    'Build this deck in the Studio look, following `templates/slide/studio/README.md` (`build_studio.js`), not the twelve classic layouts.',
    '- The Studio look has no worked-example or must-write layouts. If this section needs worked examples with their solution slides, or the guided notes need must-write blocks, build it in the classic twelve layouts (`templates/slide/`) instead, skip the rest of this section, and say why in your final report.',
    '- Give each slide a picture and a background with a `subject`, and give every picture that shows a real structure, reaction or piece of apparatus (a crystal, a lattice, a flame) a `check` line saying what must be true of it. Nothing a student reads as science (a label, number, formula or diagram) goes in a picture; it is built, as always.',
    `- Keep the spec as \`${[pics, FILES.spec].join(sep)}\`, and build it with \`--pictures ${made}\`. The pictures don't exist yet, so the deck has the plain dark ground for now.`,
    `- Then save the ChatGPT prompts for Matt: \`python3 scripts/image_prompts.py ${[pics, FILES.spec].join(sep)} --pictures ${made}\`, saved as \`${[pics, 'chatgpt-prompts.txt'].join(sep)}\` (use \`python\` where \`python3\` is not found). He makes the pictures in ChatGPT, saves them in \`${made}\` and builds again.`,
    '- Do not make, draw or download any picture yourself.',
  ];
}

/** The prompt section a deck job gets when Matt picks Codex pictures (before "## Where things are"). */
export function pictureJobLines({ jobFolder, sep = '/', cap }) {
  const pics = [jobFolder, DIR].join(sep);
  const made = [pics, MADE].join(sep);
  const n = cleanCap(cap);
  return [
    '',
    '## Pictures: Codex makes them (WorkWork SHULL-CHG-0188)',
    `Matt picked "${CODEX_CHOICE}" for this deck. Follow "Pictures by Codex" in \`templates/slide/studio/README.md\`:`,
    '- Build the deck in the Studio look (`templates/slide/studio/`). Give each slide a picture and a background with a `subject`, and give every picture that shows a real structure, reaction or piece of apparatus (a crystal, a lattice, a flame) a `check` line saying what must be true of it. Nothing a student reads as science (a label, number, formula or diagram) goes in a picture; it is built, as always.',
    `- Keep the spec as \`${[pics, FILES.spec].join(sep)}\`, and build it now with \`--pictures ${made}\`, before any picture exists: a missing picture leaves the plain dark ground.`,
    `- Then write the list of missing pictures: \`python3 scripts/image_prompts.py ${[pics, FILES.spec].join(sep)} --pictures ${made} --json\`, saved as \`${[pics, FILES.request].join(sep)}\` (use \`python\` where \`python3\` is not found).`,
    `- Do not make, draw or download any picture, and do not run Codex. When this session ends, Content Factory runs Codex for at most ${n} pictures, in the order of the list, then brings this session back to check and place them.`,
  ];
}

/**
 * One line for the Queue: where a deck's pictures stand, from its run record. '' for a job without them.
 * @param {object|null} pic  the run record's `pictures` ({cap, stage, planned, made, notMade, placed, rejected, why})
 */
export function pictureStatus(pic) {
  if (!pic) return '';
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  switch (pic.stage) {
    case 'build': return `Codex pictures: up to ${pic.cap} once Claude Code has built the deck.`;
    case 'pictures': return `Codex is making ${n(pic.planned ?? 0, 'picture')} on your ChatGPT plan.`;
    case 'place': return `${pic.made} of ${n(pic.planned ?? pic.made, 'picture')} made. The Auditor checks them, then Claude Code places the ones that pass.`;
    case 'done': {
      const rej = Array.isArray(pic.rejected) ? pic.rejected : null;
      if (pic.placed == null) return `${pic.made} of ${n(pic.planned ?? pic.made, 'picture')} made; Claude Code didn't write which were placed, so check the deck.`;
      const parts = [`${n(pic.placed, 'picture')} placed`];
      if (rej?.length) parts.push(`${rej.length} rejected by the Auditor (${rej.map((r) => `${r.file}: ${r.reason}`).join('; ')})`);
      const missed = (pic.planned ?? 0) - (pic.made ?? 0);
      if (missed > 0) parts.push(`${n(missed, 'picture')} not made`);
      return `Codex pictures: ${parts.join(', ')}. Slides without one keep the plain dark ground.`;
    }
    case 'skipped': return `No Codex pictures: ${pic.why ?? 'the picture step stopped'} The deck keeps its plain dark grounds.`;
    default: return '';
  }
}
