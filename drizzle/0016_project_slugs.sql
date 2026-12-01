-- Projects get their slugs from their titles in scripts/migrate.ts
-- (repairSlugs in app/lib/db/slugs.ts), which SQL alone can't work out.
CREATE TABLE `project_slug` (
	`slug` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `project_slug_project_idx` ON `project_slug` (`project_id`);--> statement-breakpoint
ALTER TABLE `project` ADD `slug` text;--> statement-breakpoint
CREATE UNIQUE INDEX `project_slug_idx` ON `project` (`slug`);