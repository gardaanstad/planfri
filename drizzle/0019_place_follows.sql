CREATE TABLE `place_follow` (
	`user_id` text NOT NULL,
	`place` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `place`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `place_follow_place_idx` ON `place_follow` (`place`);--> statement-breakpoint
-- `project_id` may be empty from now on (a suggested project turned down has
-- none), which SQLite only takes from a table made anew; `data` is new, and
-- the alerts there have none.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_alert` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`project_id` text,
	`subject_id` text NOT NULL,
	`actor_id` text,
	`milestone` integer DEFAULT 0 NOT NULL,
	`data` text,
	`created_at` integer NOT NULL,
	`seen_at` integer,
	`read_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_alert`("id", "user_id", "kind", "project_id", "subject_id", "actor_id", "milestone", "data", "created_at", "seen_at", "read_at") SELECT "id", "user_id", "kind", "project_id", "subject_id", "actor_id", "milestone", NULL, "created_at", "seen_at", "read_at" FROM `alert`;--> statement-breakpoint
DROP TABLE `alert`;--> statement-breakpoint
ALTER TABLE `__new_alert` RENAME TO `alert`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `alert_once_idx` ON `alert` (`user_id`,`kind`,`subject_id`,`milestone`);--> statement-breakpoint
CREATE INDEX `alert_user_idx` ON `alert` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `alert_subject_idx` ON `alert` (`subject_id`);--> statement-breakpoint
CREATE INDEX `alert_project_idx` ON `alert` (`project_id`);