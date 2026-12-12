-- Two-PC sync (File Butler 0.8.1): which move of a file is the newest. Every move or rename on this
-- PC counts it up; following the other PC's move takes that PC's number. The higher number wins, so
-- a rename on one PC can be offered on the other instead of being reported as "Different locations".
ALTER TABLE resource_files ADD COLUMN location_seq INTEGER NOT NULL DEFAULT 0;
