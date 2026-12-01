CREATE TABLE `check_silence` (
	`project_id` text NOT NULL,
	`check` text NOT NULL,
	`fingerprint` text DEFAULT '' NOT NULL,
	`until` integer,
	`user_id` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`project_id`, `check`),
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
