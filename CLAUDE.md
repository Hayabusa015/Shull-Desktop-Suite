# Shull Desktop Suite

Monorepo for the Shull Desktop Suite: File Butler (`apps/file-butler`, Tauri) and Content Factory (`apps/content-factory`, an artifact desktop app). WorkWork is the authority on curriculum and naming, and Design-Armoury on design. Never modify those repositories without Matt's explicit approval.

## Content Factory build: model hand-offs

The build follows `docs/architecture/CONTENT_FACTORY_BUILD_PLAYBOOK.md`, using `docs/architecture/CONTENT_FACTORY_PLAN.md` as the spec.

- When asked to "run playbook step X", first check the model that step names (Opus or Sonnet) against the model you are running as. If they differ, say so in one line and suggest `/model <name>` before doing the work. If Matt says to continue anyway, continue.
- A step is done only when its "Done when" is true: tests pass, the Windows build passes, the work is committed and pushed. Then tick its row in the playbook's Progress table.
- End every step by naming the next step and its model. When the next step uses a different model, start that line with **🔁 SWAP → <model>**.
- Switch to Opus mid-step when a failure persists after one fix attempt, or when the work starts to delete, move or overwrite user files or touch Google Drive.
