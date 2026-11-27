# ADR-0003: Deterministic classification first; optional AI only for leftovers

**Status:** Proposed · 2026-11-26

## Decision
The rules engine evaluates **signals** and each one contributes evidence:

| Signal | Example | Strength |
|---|---|---|
| Confirmed prior decision (same hash, or same resource identity) | user filed this resource before | decisive |
| Embedded Butler resource ID (docx/pptx custom property `ButlerResourceId`, PDF XMP) | file round-tripped through Butler | decisive |
| Filename matches the NAMING grammar with a pack-valid code | `1.3 Lab Key - Motion Graphs.pdf` | strong |
| Legacy SHULL pattern | `GEO_U1_S1.2_...` | medium |
| docProps title/subject contains a code or a pack unit name | | medium |
| Extracted first-page text contains a chip `U3 / S3.2` | | medium |
| User rule (glob/regex/extension/source folder/download URL host) | `*.gcode → Personal/3D Printing` | as configured |
| Extension alone | `.pptx → Slides?` | weak |

- Output: `{ course, unit, section, type, version, isKey, variant, confidence, evidence[] }`. The evidence list is shown in the Inbox so you can see *why*.
- Confidence works as a routing threshold (auto ≥ 0.90, suggest ≥ 0.60, else unclassified; both configurable). **It never proves identity.** Identity uses ADR-0004.
- Rules are versioned rows. "Test against samples" runs a draft rule over a chosen folder or the last N inbox items in dry-run mode before enabling it.
- **AI:** off by default. It's a pluggable `Classifier` trait with no implementation shipped in Phases 1–5. When enabled, it gets only unresolved items, only metadata (filename, extension, size) unless you grant content per item, and **never** files marked sensitive (teaching-profile patterns such as gradebook, IEP, 504, roster, student names list, `.csv`/`.xlsx` from the SIS, configurable). Normal operation consumes zero tokens. Acceptance test 18 is proven by a test asserting the core makes no outbound request outside the Drive endpoints.
