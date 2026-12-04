-- Migrations of stored data that SQL can't do run in code after these, in
-- scripts/migrate.ts, each recorded here by name with when it first ran.
-- The first, `timelines`, rewrites projects' timelines as steps (a phase may
-- come more than once), with pending suggestions and Ettersyn's silences:
-- see migrateTimelines in app/lib/db/timelines.ts. The app reads any row it
-- missed as steps too (upgradeProject in app/lib/timeline.ts).
CREATE TABLE `data_migration` (
	`name` text PRIMARY KEY NOT NULL,
	`ran_at` integer NOT NULL
);
