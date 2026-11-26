# ADR-0002: Consume WorkWork rules as a pinned rule pack, never a copy

**Status:** Proposed · 2026-11-26

## Context
WorkWork's one rule: *a fact lives in exactly one place.* Butler needs naming grammar, document types, unit and section maps and short titles, and it has to work offline. The SHULL OS app reads `DECISIONS.md` live on every request. Butler can't depend on a WorkWork checkout being present.

## Decision
1. **Rule-pack compiler** (`packages/rule-pack`, built in CI): reads WorkWork at a given commit (`standards/NAMING.md`, `courses/*/DECISIONS.md`, `config/drive.json` folder grammar) and emits `rule-pack.json` with `{ source: "Hayabusa015/WorkWork", commit, generatedAt, courses: {...}, types: [...], shortTitles: {...} }`. The parsing logic follows `app/curriculum.mjs`. The pack is **generated output**, marked as such, and never hand-edited.
2. Butler shows the pack's provenance in Settings ("Rules from WorkWork @ abc1234, 2026-11-26") and can update it from a newer release or a local WorkWork clone.
3. **Naming grammar** is ported to Rust (`crates/classify/naming.rs`). The header cites `standards/NAMING.md` §2 as the authority. Its tests are the **same worked examples** that pin `shull_name.cjs` and `_shull_name.py`. Proposed WorkWork follow-up (needs approval): extract those examples into a single `naming-examples.json` fixture that all three implementations test against.
4. Butler **never** invents a short title, unit name or section code. A code missing from the pack can't be auto-filed. It goes to the Inbox with the reason.
5. Course colours and fonts come from `brand/tokens.json` through the same generator pattern as `scripts/build_app_css.py --check` (ADR-0010).

## Consequences
- A WorkWork rule change reaches Butler by regenerating the pack. A pack older than the configured age shows a warning, and nothing is ever silently stale.
- The personal profile has no rule pack. Its rules are user-defined only.

## Tension with WorkWork's "nothing stored" rule, stated plainly
`app/curriculum.mjs` deliberately stores nothing: "a cached or generated copy of the unit and section map would be a second place a course fact lives." Butler has to work offline in the tray, with no WorkWork checkout, so it can't always read live. The mitigation:
- The pack is **generated** by running WorkWork's own `app/curriculum.mjs` and `templates/shull_name.cjs` from a WorkWork checkout. No parser is reimplemented, and the pack is never hand-edited.
- It carries the WorkWork **commit SHA** and generation date, shown in Settings and in every filing decision's evidence.
- If a WorkWork checkout path is configured, Butler checks the pack against it at startup and on demand, and reports any difference as **stale**. It doesn't silently switch.
- CI fails if the committed pack differs from a fresh compile at the pinned SHA.
