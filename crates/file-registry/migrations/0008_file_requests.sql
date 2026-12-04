-- Schema v8: File requests from Content Factory (ADR-0022 addendum, playbook A5). Additive only.
--
-- Content Factory's File button leaves file-request.json in the job folder. File Butler acts on each
-- request once: it keeps the last requestId it handled, and, when it refused one, why and in which
-- job state (the reason is shown in the receipt while the job stays in that state).
ALTER TABLE generation_jobs ADD COLUMN file_request_id TEXT;
ALTER TABLE generation_jobs ADD COLUMN file_request_problem TEXT;
ALTER TABLE generation_jobs ADD COLUMN file_request_state TEXT;
