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

## Matt's recent decks · revision 3, December 13, 2026

Matt sent three of his current decks as PDFs: Chemistry Units 04-05 Bonding and Molecular Structure (32 slides), Physics Unit 03 Forces and Motion "Action Backgrounds" (47) and Geology Earth's History Terra Teal Cenozoic (58). They show his real picture habit better than the October U2 prompts, which revision 2 leaned on. Every slide was looked at.

| What | What his decks do |
| --- | --- |
| Title and section slides | One large cinematic picture fills the right side of the slide and fades into dark; the title and subtitle sit in white on the dark left side. Chemistry uses glossy 3D renders of molecules on a dark blue haze with orange glow (title, VSEPR, Polar Molecules, Intermolecular Forces). Physics uses action photos as metaphors (rocket launch, climber, sports car, mountain biker). Geology uses dramatic scenes (volcanic coast, Cambrian sea, mammoth). |
| Content slides | Built diagrams carry the science (Bohr models, Lewis structures, free-body diagrams, maps). Pictures support them: one framed picture in a right-hand panel, sometimes two stacked (Geology on nearly every content slide; Chemistry rarely, for example the water droplet on Intermolecular Forces). Physics instead puts a heavily darkened action picture behind every content slide. |
| Style | Dark, cinematic, high contrast, one warm and one cool accent (Chemistry orange and blue; Physics purple and gold; Geology teal and orange). No words, labels or numbers inside the pictures. |
| How often | Chemistry: a picture on about one slide in five, mostly openers. Geology: nearly every slide. Physics: every slide, through the backdrop. |
| His 4.2 slide | "Ionic Bonding" (Chemistry PDF, slide 4) has no picture: a built Na and Cl electron-transfer figure with a step counter, plus "Who bonds? / What happens? / Properties" text. |

**What changes for the sample deck**

- **The pictures follow his newer look**, not the October style line ("museum-catalog" studio photos) that `image_prompts.py` prints. Step 2 keeps the script's subjects and replaces its style line with the one in the prompts below. Changing the script's style line for good would be a WorkWork change; not part of this sample.
- **Five pictures on six slides** is more than his Chemistry decks use (about one slide in five). It is kept so the test has enough pictures to judge; Matt can drop any.
- **The opener becomes a big picture with the title on the left**, like his section slides. WorkWork's 04 Divider is the closest layout: its picture fills the right three quarters of the slide, full height.
- **Chemistry-style renders where they help:** the crystal slide uses a glossy 3D render of the salt lattice, like his VSEPR and water-molecule pictures, with no labels. Because it shows structure, the Auditor checks it (alternating ions, the larger ion as chlorine) and swaps in the halite-crystal photo if it is wrong.
- **Two habits the WorkWork template can't copy yet:** a true edge-to-edge background behind the title, and the darkened backdrop behind every content slide (Physics). Both need a new template option in WorkWork, which needs Matt's approved change record. Not part of this sample; listed as a follow-up.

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

| # | Layout | Headline and content | Must-write bar | Picture |
| --- | --- | --- | --- | --- |
| 1 | 04 Divider | **4.2 Ionic Bonding.** Subtitle: "Why a soft metal and a toxic gas end up as table salt." Text on the dark left side. | None | **Picture 1** `divider` (right three quarters, full height): hero salt crystal |
| 2 | 06 Concept + Image | **Hook: "A Metal and a Poison Gas Make Salt."** Sodium is a soft metal that reacts violently with water. Chlorine is a toxic yellow-green gas. Together they make table salt. Key question: "What happens to their electrons?" | None (06 has no bar) | **Picture 2** `concept`: sodium and chlorine |
| 3 | 08 Diagram + Annotation | **"One Electron Moves."** Built figure: Na (2, 8, 1) and Cl (2, 8, 7); successive clicks show sodium losing one electron and chlorine gaining it, leaving Na⁺ (2, 8) and Cl⁻ (2, 8, 8). Annotations: SODIUM loses its 1 valence electron and becomes Na⁺. CHLORINE gains 1 electron and becomes Cl⁻. THE CHECK: one electron lost, one gained, total charge zero. Same content as his real 4.2 slide. | None (08 has no bar) | `diagram`: **built, never generated**. Use the Na and Cl figures in `scripts/build_diagram_u02_s02.4_stability_valence_ions.py` as references. Use two bands in `add_click_builds.py` for the ion steps. Do not stack static figures over the animated arrows. |
| 4 | 03 Grouped Concept | **"Opposite Charges Hold the Crystal Together."** Idea 1, OPPOSITES ATTRACT: each Na⁺ pulls on the Cl⁻ around it, in every direction. Idea 2, A CRYSTAL, NOT A MOLECULE: each Na⁺ sits among six Cl⁻, and each Cl⁻ among six Na⁺. | "An ionic bond is the attraction between oppositely charged ions." Notes tab: the slide's headline | **Picture 3** `concept`: lattice render (fallback: halite crystal photo) |
| 5 | 09 Example Problem | **"Your Turn: Magnesium and Oxygen."** Problem: magnesium burns in oxygen. Which ions form, and how many electrons move from each magnesium atom? Givens: Mg (2, 8, 2), O (2, 6). Work area empty, filled live on the board. | "The metal loses its valence electrons; the nonmetal gains electrons until its outer level holds 8." Notes tab: the slide's headline | **Picture 4** `aside`: burning magnesium |
| 6 | 10 Worked Solution | **"Solution: Mg²⁺ and O²⁻."** Mg (2, 8, 2) loses 2 electrons → Mg²⁺ (2, 8). O (2, 6) gains 2 → O²⁻ (2, 8). Two electrons move per magnesium atom; charges +2 and −2 cancel. | "Electrons lost by the metal equal electrons gained by the nonmetal." With `"notes": false`: CHECK ONLY, nothing new to write | **Picture 5** `data`: magnesium oxide ash |

Every slide with a picture gets "Generated imagery is illustrative." in its speaker notes, as in his decks. The existing 4.2 animation (`chem_u04_s4.2_ionic_bonding_dark.mp4`) is left out so the sample stays a plain spec-built deck.

### The five prompts for ChatGPT

Every prompt ends with the same style line, taken from his Chemistry decks:

> Cinematic digital image, dark navy-to-black background with a soft deep-blue haze, warm orange rim light, glossy high-contrast surfaces, shallow depth of field. No text, labels, numbers, symbols, logos, watermarks or people. Wide 16:9 landscape.

| # | Slide | Prompt (before the style line) | Check after |
| --- | --- | --- | --- |
| 1 | Opener | A single glowing cube-shaped salt crystal on the right side of the frame, catching orange rim light, with the left third of the frame dark and empty for a title. | Left third dark enough for white text |
| 2 | Hook | A freshly cut piece of sodium metal with a bright silver cut face and a dull grey crust, beside a sealed glass flask of pale yellow-green chlorine gas, on a dark lab bench. | Chlorine pale yellow-green, not bright green; sodium silver |
| 3 | Crystal | A glossy 3D model of a sodium chloride crystal lattice: a cube of spheres in straight rows that alternate in every direction, larger blue spheres and smaller orange spheres, each sphere touching only spheres of the other color, seen slightly from above. | Strict alternation; blue (chloride) larger than orange (sodium). If wrong after two tries, use: "A single clear cubic halite crystal on dark stone." |
| 4 | Practice | A strip of magnesium ribbon held in metal tongs, burning with a brilliant white flame, sparks and white smoke against darkness. | No hands or people |
| 5 | Solution | A small heap of white powder in a ceramic crucible, the ash left after burning magnesium, faint wisps of smoke. | Powder white, not grey |

## Revision 4 · built sample, December 13, 2026

**Matt's target look.** Matt chose his Chemistry Units 04-05 Bonding and Molecular Structure deck as the template ("the look of the bonding and molecular structure is my favorite, i would just replicate that"), with two changes: short noun-phrase titles instead of questions ("Bond Dipoles", not "Do the bond dipoles cancel?") and a slide number on every slide.

**Matt's full vision** (his words, 4:45 PM): "Claude getting the information and the setup and putting the information in, and then ChatGPT Codex generating the assets, the visuals, and the look of the slide ... changing the template based on what the topic is." So the split is:

| Layer | Who | Notes |
| --- | --- | --- |
| Content, structure, layout, science diagrams, tables, labels, click builds | Claude (WorkWork helpers) | Fixed structure from the Bonding deck. Science figures stay built, never generated (WorkWork `image_prompts.py` BUILT_ONLY). |
| Topic pictures and per-slide backgrounds | ChatGPT or Codex | Each slide's background and picture reflect that slide's topic, in one shared style. Today Matt makes them by hand; automation is Gate 2b. |

**What the WorkWork template can't do yet.** The Bonding deck was not made by the WorkWork template: `decks/chem_u04_u05/build.js` renders the same content on the light parchment masters. So the sample was built by a scratch pptxgenjs builder that uses WorkWork's tokens (`photo-pilot/source/build_c42.js` and `finish_c42.py` in the channel files), in the scratch WorkWork clone with pushing disabled. Nothing went to Drive, Content Factory, File Butler or the Image Library, and no Codex or OpenAI call was made.

**Proposed WorkWork template changes** (for Matt's approval; none applied to the real template):

1. A dark-ground deck variant of the slide masters (charcoal 14161B, smoky orange and blue background).
2. A background picture per slide, chosen by file name (`bg-<n>.png`, else a shared `bg.png`, else the plain ground). Slides with a ground-colored cover in a click build keep the plain ground.
3. A periodic-table thumbnail at top right that jumps to a hidden reference slide with a Back button (jump to last viewed).
4. Brown-header tables, an orange-ruled takeaway bar and a breadcrumb with the unit name.
5. Short noun-phrase titles, no questions (a rule for the build-presentation skill).
6. A visible slide-number chip on every slide.
7. `image_prompts.py`: the style line changed to the Bonding look, and background prompts added alongside topic prompts.

**Built and audited.** Six slides plus the hidden reference slide. A separate reviewer (not the builder) viewed every slide and checked the science, text sizes, contrast, titles, numbers, links and click builds. It found one defect (the reference slide was not hidden; pptxgenjs ignores `addSlide({ hidden: true })`), fixed by setting `slide.hidden`. Also taken from its suggestions: a Back button on the reference slide, notes written as separate lines, Chlorine colored cyan from slide 2 on, slide 3's right-hand notes moved into the second click so they don't give the answer early, slide 3 kept on the plain ground, and one breadcrumb ("04 / CHEMICAL BONDING") throughout. Still to check on Matt's PC: the click builds and the Back button in desktop PowerPoint, and the Trade Gothic Next text fit.

**Pictures now nine:** five topic pictures (unchanged subjects, restyled to the Bonding look) and four slide backgrounds (slides 2, 4, 5 and 6), each with a topic motif kept to the right edge so the text stays readable. The prompts are in the channel file `photo-pilot/chem-4.2_chatgpt-prompts.md`.

## Revision 5 · finished deck, December 13, 2026

Matt approved the seven template changes ("Yes do it"); they were merged into WorkWork as the
Studio look, SHULL-CHG-0186 (WorkWork #41, "Yes, merge it"). He made all nine pictures in ChatGPT
from the prompts in **4 min 32 s**, and the finished deck, built on the merged Studio look with his
pictures, is in the channel files (`photo-pilot/studio/`). The deck is complete without pictures
too: a missing picture leaves no frame and the plain dark ground.

## What Matt needs to answer or do

1. **Yes or no on this plan:** one six-slide deck, five pictures. Nothing is built until then.
2. **Make the five pictures** in ChatGPT, his usual way, from the five prompts above (Claude resends them once the deck is built). That uses his own ChatGPT allowance. Note roughly how long each took, including retries, and send the files back in this task.
3. **Optional:** say if the opener should use a Physics-style action metaphor instead of a Chemistry-style render.
4. **Separately, the Windows plan test** in the handoff, section 2, on his own PC, whenever he likes. It is what an automated version would need; this sample does not.

## After the build

| Record for Matt | Result |
| --- | --- |
| Minutes spent making the nine pictures, including retries | **4 min 32 s** for all nine, made by hand in ChatGPT (Matt, 2026-12-13). This is the hand-made baseline for Gate 2b. |
| Pictures clear, relevant and well cropped | Yes. A separate Auditor found no text, labels or people, each fits its topic, and the salt lattice alternates on every line with chloride larger. |
| Independent audit, every slide viewed | Done. Revision 4 sample: one defect, fixed. Final deck with Matt's pictures: science correct; the footer was faint over the glow on three slides, fixed in the deck and proposed for the template as WorkWork SHULL-CHG-0187. |
| Click builds checked in PowerPoint | Pending |
| Would Matt teach from it, and what would he change | "Yep that's pretty" (Matt, 2026-12-13); he asked for the footer fix. |

This deck is the baseline for automated pictures (Gate 2b): the same five saved prompts, run by Codex, judged against Matt's own pictures and his minutes. Nothing here authorizes automated pictures, a Codex build, filing, publishing or any change to WorkWork.
