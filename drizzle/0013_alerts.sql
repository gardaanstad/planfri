CREATE TABLE `alert` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`project_id` text NOT NULL,
	`subject_id` text NOT NULL,
	`actor_id` text,
	`milestone` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`seen_at` integer,
	`read_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alert_once_idx` ON `alert` (`user_id`,`kind`,`subject_id`,`milestone`);--> statement-breakpoint
CREATE INDEX `alert_user_idx` ON `alert` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `alert_subject_idx` ON `alert` (`subject_id`);--> statement-breakpoint
CREATE INDEX `comment_parent_idx` ON `comment` (`parent_id`);--> statement-breakpoint
-- Replies from before alerts existed arrive already seen and read, so nobody
-- starts with a backlog.
INSERT OR IGNORE INTO `alert` (`id`, `user_id`, `kind`, `project_id`, `subject_id`, `actor_id`, `milestone`, `created_at`, `seen_at`, `read_at`)
SELECT
	lower(hex(randomblob(16))),
	`parent`.`user_id`,
	'reply',
	`reply`.`project_id`,
	`reply`.`id`,
	`reply`.`user_id`,
	0,
	coalesce(CAST(round((julianday(`reply`.`date`) - 2440587.5) * 86400000) AS INTEGER), 0),
	CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
	CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM `comment` AS `reply`
INNER JOIN `comment` AS `parent` ON `parent`.`id` = `reply`.`parent_id`
INNER JOIN `project` ON `project`.`id` = `reply`.`project_id`
WHERE `parent`.`user_id` IS NOT NULL
	AND `parent`.`text` <> ''
	AND `reply`.`text` <> ''
	AND (`reply`.`user_id` IS NULL OR `reply`.`user_id` <> `parent`.`user_id`);
