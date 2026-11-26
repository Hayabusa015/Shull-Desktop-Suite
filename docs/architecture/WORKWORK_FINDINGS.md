# Findings for WorkWork (report only)

File Butler doesn't change WorkWork. These are passed to Matt for the WorkWork Secretary to record as proposals if he wants them.

## F-1: `app/curriculum.mjs` drops four Chemistry units

**Found:** 2026-11-26, by the rule-pack compiler's gap check, at WorkWork `28497f7`.

`UNIT_HEADINGS` in `app/curriculum.mjs` accepts `(5 sections)` but not the newer heading form used for Chemistry U1, U3, U6 and U7:

```
**U1 Matter & Atomic Structure** (5 section codes, 4 taught) — *1.4 is folded into 1.3; see the log*
**U3 The Periodic Table** (7 section codes, 6 taught) — *3.5 is dropped; see the log*
**U6 Chemical Nomenclature** (6 section codes, 4 taught) — ...
**U7 The Mole & Chemical Quantities** (7 section codes, 5 taught) — ...
```

**Effect in WorkWork:** the SHULL OS **Design** picker, which uses `curriculum()`, offers no Chemistry U1, U3, U6 or U7 sections. Those include the two units reworked on 2026-11-23 and 2026-11-24.

**Effect in File Butler:** those 26 codes are listed as unmapped and won't be auto-filed.

**Likely fix (WorkWork's call):** accept `\((\d+)\s+section codes?(?:,\s*\d+\s+taught)?\)` in the second `UNIT_HEADINGS` pattern. Retired codes (1.4, 3.5) should probably stay out of the picker. That's a course decision, not a parser one.

## F-2: `knownSections` picks up non-codes (minor)

`knownSections` matches any `d.d` before "Course sequencing rules", so it also catches `g = 9.8` (Physics), retired codes (`9.6` Chemistry, old `3.7` Physics) and padded folder names (`01.1`). The compiler filters padded names. The rest are reported as gaps but are harmless, because Butler only auto-files codes that are placed in a unit.
