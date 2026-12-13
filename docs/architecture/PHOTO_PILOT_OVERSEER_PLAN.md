# Photo pilot • Overseer plan for C4.2 Ionic Bonding

**Prepared by Claude Code acting as the WorkWork Overseer (main session) · December 13, 2026 · Plan only, for Matt's yes before any build**

**Goal (Matt, December 13, 2026):** Claude builds the documents; OpenAI (Codex or ChatGPT) makes only the pictures. See "Matt's goal" in [CONTENT_FACTORY_AI_PLAN.md](CONTENT_FACTORY_AI_PLAN.md). This pilot tests exactly that on one sample deck.

Matt approved the manual comparison (arm A against manual arm C) and the subscription feasibility test on December 13, 2026. This is the plan WorkWork `CLAUDE.md` §6 requires before a build: "Show the plan, get a yes, then build." Nothing below has been built. Handoff: [PHOTO_PILOT_HANDOFF.md](PHOTO_PILOT_HANDOFF.md). Rules and gates: [CONTENT_FACTORY_AI_PLAN.md](CONTENT_FACTORY_AI_PLAN.md), Gate 2a and "What WorkWork permits during isolated synthetic testing".

## Before anything else (Overseer steps 1 to 4)

| Step | Result |
| --- | --- |
| 1. Course and scope | Chemistry. One section, one document type (slide deck), two variants of the same deck. |
| 2. Decisions file | `courses/chemistry/DECISIONS.md` read at WorkWork 30ea5ea (main on December 13, 2026). |
| 3. Section code | Confirmed: "**U4 Chemical Bonding** (6 sections) 4.1 Why Atoms Bond · 4.2 Ionic Bonding · …" (`DECISIONS.md` lines 42–43). "Ionic Bonding" is under 20 characters, so it has no Short titles row. |
| 4. Standing constraint | `standards/ANTI_AI_SLOP_STANDARD.md` applies to both decks. Every photo subject below is specific to its slide, per `scripts/image_prompts.py`. |

Content boundaries kept from earlier sections: valence-electron counts and main-group charge prediction belong to S2.4 and are only used here, not taught again. No formula writing or naming (U6). No electronegativity cutoffs (S4.5). The must-write wording matches the existing U4/U5 deck (`templates/slide/decks/chem_u04_u05/build.js`, slide 5) so the pilot teaches nothing that conflicts with Matt's real 4.2 slide.

## Isolation for this build

- **Where:** a scratch clone of WorkWork at 30ea5ea in a temporary folder on Claude Code's cloud computer, with pushing disabled (`git remote set-url --push origin DISABLED-no-push`). Already created; nothing built in it. Not on Matt's PCs, not in his WorkWork folder, not in Google Drive, the Content Factory outbox or any File Butler watched folder.
- **Outputs:** `pilot/` inside the scratch clone. Never committed, never pushed.
- **Names:** deliberately outside the SHULL grammar so no tool can mistake them for real deliverables: `photo-pilot_A_chem-4.2.pptx` and `photo-pilot_C_chem-4.2.pptx`. The default name would be `C4.2 Slides.pptx` because the Short titles table has no 4.2 row. Pass the pilot filenames explicitly and audit against those names.
- **Photos:** `image_prompts.py` prints a save path under `_Brand/Image Library/Chemistry/`. For the pilot, photos are saved only into the scratch folder (`pilot/photos-A/`, `pilot/photos-C/`), never into the Image Library.
- **Handing Matt the decks:** the two finished decks and the audit summary go in this Content Factory channel's files for Matt to download and open in PowerPoint. Nothing is filed.

## The plan (Overseer table)

| Section | Document type | Filename | Status | Dependency |
| --- | --- | --- | --- | --- |
| C4.2 Ionic Bonding | Slide deck, 5 slides, arm A | `photo-pilot_A_chem-4.2.pptx` | Planned, waiting for Matt's yes | This plan approved; Matt's answer on arm A's photos (below) |
| C4.2 Ionic Bonding | Slide deck, 5 slides, arm C (same spec, Matt's OpenAI photos) | `photo-pilot_C_chem-4.2.pptx` | Planned | Arm A's spec frozen; three photos from Matt |

Routing, in order. One document at a time; each step's check passes before the next starts.

| Step | Agent | Skill or tool | Inputs | Check before the next step |
| --- | --- | --- | --- | --- |
| 1 | Designer | `build-presentation` (`templates/slide/build_deck.js`, then `scripts/add_click_builds.py`) | This plan's slide table; masters from `templates/slide/build.js` | Deck builds; spec frozen and its hash recorded |
| 2 | Designer | `scripts/image_prompts.py` on the frozen spec | Frozen spec | Save exactly the three declared photo prompts before filling or suppressing any well. Count the GENERATE entries only. The script can also list text slots such as `notestab` as undeclared. Never generate for those. |
| 3 | Matt | His own tools | The three saved prompts | Three photos for arm C, plus arm A's photos if his usual process makes them |
| 4 | Designer | `build-presentation` | Frozen base spec and per-arm image choices | Identical content, geometry and builds. Only image paths or intentional `unusedImages` entries differ. Apply the click builds to both final files. |
| 5 | Auditor, separate session from the Designer | `audit-deliverable` (including `audit_slide_geometry.py`), every slide rendered and viewed | Both decks | Both pass, or the failure is fixed and re-audited |
| 6 | Matt | PowerPoint | Both decks | Click builds play correctly on slide 2 |

## The five slides

Draft wording. The build enforces line caps (`tokens.json` `slideGeometry.lineCaps`); over a cap, the wording is shortened, never the type.

| # | Layout | Headline and content | Must-write bar | Image well |
| --- | --- | --- | --- | --- |
| 1 | 06 Concept + Image | **Hook: "A Metal and a Poison Gas Make Salt."** Sodium is a soft metal that reacts violently with water. Chlorine is a toxic yellow-green gas. Together they make table salt. Key question: "What happens to their electrons?" | None (06 has no bar) | **Photo 1** `concept`: a heap of coarse white salt crystals on a dark slate surface |
| 2 | 08 Diagram + Annotation | **"One Electron Moves."** Built figure: Na (2, 8, 1) and Cl (2, 8, 7); successive clicks show sodium losing one electron and chlorine gaining it, leaving Na⁺ (2, 8) and Cl⁻ (2, 8, 8). Annotations: SODIUM loses its 1 valence electron and becomes Na⁺. CHLORINE gains 1 electron and becomes Cl⁻. THE CHECK: one electron lost, one gained, total charge zero. | None (08 has no bar) | `diagram`: **built, never generated** (BUILT_ONLY in `image_prompts.py`). Use the Na and Cl figures in `scripts/build_diagram_u02_s02.4_stability_valence_ions.py` as references. Use two bands in `add_click_builds.py` for the ion steps. Do not stack static figures over the animated arrows. |
| 3 | 03 Grouped Concept | **"Opposite Charges Hold the Crystal Together."** Idea 1, OPPOSITES ATTRACT: each Na⁺ pulls on the Cl⁻ around it, in every direction. Idea 2, A CRYSTAL, NOT A MOLECULE: each Na⁺ sits among six Cl⁻, and each Cl⁻ among six Na⁺. | "An ionic bond is the attraction between oppositely charged ions." Notes tab: the slide's headline | **Photo 2** `concept`: a single clear cubic halite crystal on dark stone |
| 4 | 09 Example Problem | **"Your Turn: Magnesium and Oxygen."** Problem: magnesium burns in oxygen. Which ions form, and how many electrons move from each magnesium atom? Givens: Mg (2, 8, 2), O (2, 6). Work area empty, filled live on the board. | "The metal loses its valence electrons; the nonmetal gains electrons until its outer level holds 8." Notes tab: the slide's headline | **Photo 3** `aside`: a strip of magnesium ribbon burning with a brilliant white flame |
| 5 | 10 Worked Solution | **"Solution: Mg²⁺ and O²⁻."** Mg (2, 8, 2) loses 2 electrons → Mg²⁺ (2, 8). O (2, 6) gains 2 → O²⁻ (2, 8). Two electrons move per magnesium atom; charges +2 and −2 cancel. | "Electrons lost by the metal equal electrons gained by the nonmetal." With `"notes": false`: CHECK ONLY, nothing new to write | `data`: listed in `unusedImages` (no photo) |

Why these five: the 09/10 pair satisfies "every worked example is followed by its solution slide" and gives the practice reveal; slide 2's click builds give the electron-transfer reveal. Valence counts appear inside slide 2 rather than on their own slide, because S2.4 already teaches them. No section title slide, because this is a five-slide sample, not a classroom section deck. The existing 4.2 animation (`chem_u04_s4.2_ionic_bonding_dark.mp4`) is left out of both arms so the decks differ only in photos.

Photo rules for both arms: no text, labels, numbers, formulas, logos or people (the style line in `image_prompts.py` says the same). Build all scientific diagrams, numbers, labels and formulas directly on the relevant slides, including the practice pair.

## What Matt needs to answer or do

1. **Yes or no on this plan.** Nothing is built until then.
2. **Arm A's photos.** WorkWork's own decks suggest the usual practice is no photo: the Chemistry deck specs say "Image slot empty" in their notes, and the real U4/U5 deck covers its image wells with solid panels (`decks/chem_u04_u05/build.js` lines 46 and 69). If Matt usually leaves the wells empty, arm A uses `unusedImages` for all three wells and the question becomes "are ChatGPT photos worth adding at all". If he usually makes photos, he names the tool, and arm A uses three photos from it. If that tool is already ChatGPT, the result records time and variation only, as the handoff says.
3. **Make arm C's three photos.** After step 2, Claude sends the three prompts. Matt makes each photo himself in ChatGPT (or interactive Codex) on his own PC, at 16:9 landscape, and sends the files back in this task. Record roughly how long each took, including retries.
4. **Separately, the Windows plan test** in the handoff, section 2, on his own PC, whenever he likes. It is not needed for this comparison.

## After the build

| Record for Matt | A | C |
| --- | --- | --- |
| Photo source and minutes spent | Pending | Pending |
| Three clear, relevant, well-cropped photos (or wells unused) | Pending | Pending |
| Independent audit, every slide viewed | Pending | Pending |
| Click builds checked in PowerPoint | Pending | Pending |
| Which would Matt use in class, and why | Pending | Pending |

Matt's verdict decides whether automated photos (Gate 2b) are worth pursuing. Nothing here authorizes automated photos, a Codex build, filing, publishing or any change to WorkWork.
