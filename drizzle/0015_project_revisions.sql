CREATE TABLE `project_revision` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	`user_id` text,
	`suggestion_id` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `project_revision_project_idx` ON `project_revision` (`project_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `project` ADD `recorded` text;--> statement-breakpoint
-- Every project starts its history as it stands, dated by its last change.
-- With one revision each, none has recorded a change yet: `recorded` stays
-- empty until a second one does.
INSERT INTO `project_revision` (`id`, `project_id`, `kind`, `data`, `created_at`)
SELECT 'baseline-' || `id`, `id`, 'baseline', `data`,
  coalesce(
    CAST(strftime('%s', json_extract(`data`, '$.updated')) AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  )
FROM `project`;
