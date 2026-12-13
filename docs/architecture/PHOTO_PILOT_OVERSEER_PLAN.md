# Photo pilot • Overseer plan for C4.2 Ionic Bonding

**Prepared by Claude Code acting as the WorkWork Overseer (main session) · December 13, 2026 · Plan only, for Matt's yes before any build**

**Goal (Matt, December 13, 2026):** Claude builds the documents; OpenAI (Codex or ChatGPT) makes only the pictures. See "Matt's goal" in [CONTENT_FACTORY_AI_PLAN.md](CONTENT_FACTORY_AI_PLAN.md). This pilot tests exactly that on one sample deck.

Matt approved the manual comparison (arm A against manual arm C) and the subscription feasibility test on December 13, 2026. This is the plan WorkWork `CLAUDE.md` §6 requires before a build: "Show the plan, get a yes, then build." Revision 2 (December 13, after Matt said he already makes his pictures in ChatGPT) turns the comparison into one deck whose hand-made pictures are the baseline for automation. Nothing below has been built. Handoff: [PHOTO_PILOT_HANDOFF.md](PHOTO_PILOT_HANDOFF.md). Rules and gates: [CONTENT_FACTORY_AI_PLAN.md](CONTENT_FACTORY_AI_PLAN.md), Gate 2a and "What WorkWork permits during isolated synthetic testing".

## Before anything else (Overseer steps 1 to 4)

| Step | Result |
| --- | --- |
| 1. Course and scope | Chemistry. One section, one document type (slide deck), one deck (revision 2). |
| 2. Decisions file | `courses/chemistry/DECISIONS.md` read at WorkWork 30ea5ea (main on December 13, 2026). |
| 3. Section code | Confirmed: "**U4 Chemical Bonding** (6 sections) 4.1 Why Atoms Bond · 4.2 Ionic Bonding · …" (`DECISIONS.md` lines 42–43). "Ionic Bonding" is under 20 characters, so it has no Short titles row. |
| 4. Standing constraint | `standards/ANTI_AI_SLOP_STANDARD.md` applies to both decks. Every photo subject below is specific to its slide, per `scripts/image_prompts.py`. |

Content boundaries kept from earlier sections: valence-electron counts and main-group charge prediction belong to S2.4 and are only used here, not taught again. No formula writing or naming (U6). No electronegativity cutoffs (S4.5). The must-write wording matches the existing U4/U5 deck (`templates/slide/decks/chem_u04_u05/build.js`, slide 5) so the pilot teaches nothing that conflicts with Matt's real 4.2 slide.

## Isolation for this build

- **Where:** a scratch clone of WorkWork at 30ea5ea in a temporary folder on Claude Code's cloud computer, with pushing disabled (`git remote set-url --push origin DISABLED-no-push`). Already created; nothing built in it. Not on Matt's PCs, not in his WorkWork folder, not in Google Drive, the Content Factory outbox or any File Butler watched folder.
- **Outputs:** `pilot/` inside the scratch clone. Never committed, never pushed.
- **Names:** deliberately outside the SHULL grammar so no tool can mistake them for real deliverables: `photo-pilot_chem-4.2.pptx` (revision 2: one deck, see below). The default name would be `C4.2 Slides.pptx` because the Short titles table has no 4.2 row. Pass the pilot filenames explicitly and audit against those names.
- **Photos:** `image_prompts.py` prints a save path under `_Brand/Image Library/Chemistry/`. For the pilot, photos are saved only into the scratch folder (`pilot/photos/`), never into the Image Library.
- **Handing Matt the decks:** the two finished decks and the audit summary go in this Content Factory channel's files for Matt to download and open in PowerPoint. Nothing is filed.

## What Matt's own decks show · revision 2, December 13, 2026

Matt answered the photo question on December 13: he likes the slide breakdown WorkWork builds, and he always has OpenAI/ChatGPT generate background and supporting images for his decks. Evidence read (read only):

| Source | What it shows |
| --- | --- |
| His Drive deck "SHULL Chemistry Unit 02 - Electrons.pptx" (Chemistry > Unit 02 - Electrons & Atomic Theory, 48 slides, 12.6 MB) | Every slide's speaker notes carry "Generated imagery is illustrative." Slide 7's notes say "Illustrative probability-cloud shapes, not electron paths or scale drawings", so he also uses unlabeled generated illustrations, not only photos, with a note saying so. The pictures themselves could not be viewed: the file is over the Drive connector's 10 MB download limit, and its text export has no image descriptions. |
| WorkWork `deliverables/chem-u02/SHULL_CHEM_U02_Image_Prompts.md` ("Chemistry U2 - image prompts for Codex", October 4) | For the five U2 section decks, 75 photo prompts for 79 photo wells: nearly one picture per slide. They fill section titles (5), dividers (5), concept slides (21), comparison cards (18), example problems (15) and worked solutions (12). Every prompt uses the same house style line from `image_prompts.py`: photoreal, matte near-black background, warm key light, 16:9, no text, labels, numbers or people. |
| WorkWork `deliverables/chem-u02/SHULL_CHEM_Slides_U02_S02.4.pptx` | Its five images are built figures (configurations, valence table, ion counts), not photos. Built science and generated pictures are kept apart, as WorkWork requires. |

**What this changes in the plan**

- **His current process already uses ChatGPT**, so a separate "no OpenAI" deck has nothing to compare. The pilot builds **one** deck, and Matt's hand-made ChatGPT pictures are today's baseline, timed. A later automated run (Gate 2b in the AI plan) uses the same saved prompts and is judged against this baseline.
- **Fill the wells the way he does:** a picture on nearly every slide, including the section title and the worked solution, not just three. The sample grows to six slides with five pictures.
- **Mark them as he does:** each slide with a generated picture gets "Generated imagery is illustrative." in its speaker notes.
- **Unchanged:** anything a student reads as science (numbers, labels, formulas, the electron-transfer figure) is built. An unlabeled illustration, like his orbital clouds, is allowed by the rule text, but this sample sticks to photographs.

## The plan (Overseer table)

| Section | Document type | Filename | Status | Dependency |
| --- | --- | --- | --- | --- |
| C4.2 Ionic Bonding | Slide deck, 6 slides, Claude-built, 5 pictures from Matt's ChatGPT | `photo-pilot_chem-4.2.pptx` | Planned, waiting for Matt's yes | This plan approved; five pictures from Matt |

Routing, in order. Each step's check passes before the next starts.

| Step | Agent | Skill or tool | Inputs | Check before the next step |
| --- | --- | --- | --- | --- |
| 1 | Designer | `build-presentation` (`templates/slide/build_deck.js`, then `scripts/add_click_builds.py`) | This plan's slide table; masters from `templates/slide/build.js` | Deck builds with empty wells; spec frozen and its hash recorded |
| 2 | Designer | `scripts/image_prompts.py` on the frozen spec | Frozen spec | Exactly the five declared prompts saved, before any well is filled. Count GENERATE entries only; never generate for text slots such as `notestab`. |
| 3 | Matt | ChatGPT, his usual way | The five saved prompts | Five 16:9 pictures, with minutes spent per picture including retries |
| 4 | Designer | `build-presentation` | Frozen spec plus the five pictures | Only image paths change from step 1; click builds applied to the final file |
| 5 | Auditor, separate session from the Designer | `audit-deliverable` (including `audit_slide_geometry.py`), every slide rendered and viewed | The deck | Passes, or the failure is fixed and re-audited |
| 6 | Matt | PowerPoint | The deck | Click builds play on slide 3; he says whether he would teach from it |

## The six slides

Draft wording. The build enforces line caps (`tokens.json` `slideGeometry.lineCaps`); over a cap, the wording is shortened, never the type.

| # | Layout | Headline and content | Must-write bar | Image well |
| --- | --- | --- | --- | --- |
| 1 | 02 Section Title | **4.2 Ionic Bonding.** Subhead: "Why a soft metal and a toxic gas end up as table salt." | None | **Picture 1** `section`: a freshly cut piece of sodium metal shining silver beside its dull grey crust, on a dark bench |
| 2 | 06 Concept + Image | **Hook: "A Metal and a Poison Gas Make Salt."** Sodium is a soft metal that reacts violently with water. Chlorine is a toxic yellow-green gas. Together they make table salt. Key question: "What happens to their electrons?" | None (06 has no bar) | **Picture 2** `concept`: a heap of coarse white salt crystals on a dark slate surface |
| 3 | 08 Diagram + Annotation | **"One Electron Moves."** Built figure: Na (2, 8, 1) and Cl (2, 8, 7); successive clicks show sodium losing one electron and chlorine gaining it, leaving Na⁺ (2, 8) and Cl⁻ (2, 8, 8). Annotations: SODIUM loses its 1 valence electron and becomes Na⁺. CHLORINE gains 1 electron and becomes Cl⁻. THE CHECK: one electron lost, one gained, total charge zero. | None (08 has no bar) | `diagram`: **built, never generated** (BUILT_ONLY in `image_prompts.py`). Use the Na and Cl figures in `scripts/build_diagram_u02_s02.4_stability_valence_ions.py` as references. Use two bands in `add_click_builds.py` for the ion steps. Do not stack static figures over the animated arrows. |
| 4 | 03 Grouped Concept | **"Opposite Charges Hold the Crystal Together."** Idea 1, OPPOSITES ATTRACT: each Na⁺ pulls on the Cl⁻ around it, in every direction. Idea 2, A CRYSTAL, NOT A MOLECULE: each Na⁺ sits among six Cl⁻, and each Cl⁻ among six Na⁺. | "An ionic bond is the attraction between oppositely charged ions." Notes tab: the slide's headline | **Picture 3** `concept`: a single clear cubic halite crystal on dark stone |
| 5 | 09 Example Problem | **"Your Turn: Magnesium and Oxygen."** Problem: magnesium burns in oxygen. Which ions form, and how many electrons move from each magnesium atom? Givens: Mg (2, 8, 2), O (2, 6). Work area empty, filled live on the board. | "The metal loses its valence electrons; the nonmetal gains electrons until its outer level holds 8." Notes tab: the slide's headline | **Picture 4** `aside`: a strip of magnesium ribbon burning with a brilliant white flame |
| 6 | 10 Worked Solution | **"Solution: Mg²⁺ and O²⁻."** Mg (2, 8, 2) loses 2 electrons → Mg²⁺ (2, 8). O (2, 6) gains 2 → O²⁻ (2, 8). Two electrons move per magnesium atom; charges +2 and −2 cancel. | "Electrons lost by the metal equal electrons gained by the nonmetal." With `"notes": false`: CHECK ONLY, nothing new to write | **Picture 5** `data`: a small heap of white powder left after burning magnesium, in a ceramic dish |

Why these six: the section title carries a picture, as all five of his U2 section decks do; the 09/10 pair satisfies "every worked example is followed by its solution slide" and gives the practice reveal; slide 3's click builds give the electron-transfer reveal. Valence counts appear inside slide 3 because S2.4 already teaches them. The existing 4.2 animation (`chem_u04_s4.2_ionic_bonding_dark.mp4`) is left out so the sample stays a plain spec-built deck.

Picture rules: the house style line from `image_prompts.py` (photoreal, matte near-black background, warm key light, 16:9, no text, labels, numbers, formulas, logos or people). Every slide with a picture gets "Generated imagery is illustrative." in its speaker notes, as in his Unit 2 deck.

## What Matt needs to answer or do

1. **Yes or no on this plan:** one six-slide deck, five pictures. Nothing is built until then.
2. **Make the five pictures** in ChatGPT, his usual way, once Claude sends the five prompts. That uses his own ChatGPT allowance. Note roughly how long each took, including retries, and send the files back in this task.
3. **Optional:** screenshots or a PDF under 10 MB of two or three slides from his Unit 2 deck, so the pictures can be matched to his real look. The 12.6 MB deck is too big for the Drive connector to download.
4. **Separately, the Windows plan test** in the handoff, section 2, on his own PC, whenever he likes. It is what an automated version would need; this sample does not.

## After the build

| Record for Matt | Result |
| --- | --- |
| Minutes spent making the five pictures, including retries | Pending |
| Pictures clear, relevant and well cropped | Pending |
| Independent audit, every slide viewed | Pending |
| Click builds checked in PowerPoint | Pending |
| Would Matt teach from it, and what would he change | Pending |

This deck is the baseline for automated pictures (Gate 2b): the same five saved prompts, run by Codex, judged against Matt's own pictures and his minutes. Nothing here authorizes automated pictures, a Codex build, filing, publishing or any change to WorkWork.
