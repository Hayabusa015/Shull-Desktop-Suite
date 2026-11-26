# ADR-0008: Profiles are separate databases

**Status:** Proposed · 2026-11-26

Each profile (`teaching`, `personal`, and more later) gets its own `profile-<id>.db`, library root, version store, quarantine, watched folders, rules, backup provider and destination, and notification preferences. `app.db` stores only the profile list, the last active profile and window state.

The watcher routes an event to the profile that owns the folder. One folder can't belong to two profiles (enforced when it's added). The teaching UI never opens a personal DB, so cross-profile leakage needs a deliberate code path, and acceptance test 14 checks that none exists.

Personal categories (Family, Coaching, Software Projects, Gaming, Images, Miscellaneous) are user-editable seed data with no WorkWork rule pack.
