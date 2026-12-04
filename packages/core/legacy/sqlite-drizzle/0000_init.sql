CREATE TABLE `beats` (
	`id` text PRIMARY KEY NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`node_id` text NOT NULL,
	`kind` text NOT NULL,
	`audience` text DEFAULT 'reader' NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`reader_text` text,
	`note` text,
	`retire_display` text,
	`position` real DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `beats_node_idx` ON `beats` (`node_id`,`position`);--> statement-breakpoint
CREATE INDEX `beats_target_idx` ON `beats` (`target_type`,`target_id`);--> statement-breakpoint
CREATE TABLE `cards` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`aliases` text DEFAULT '[]' NOT NULL,
	`private_notes` text,
	`image` text,
	`canon_status` text DEFAULT 'current' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `cards_project_type_idx` ON `cards` (`project_id`,`type`);--> statement-breakpoint
CREATE TABLE `changelog` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`change` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `changelog_entity_idx` ON `changelog` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `connection_beats` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`node_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `connection_beats_idx` ON `connection_beats` (`connection_id`,`node_id`);--> statement-breakpoint
CREATE TABLE `connections` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`from_card_id` text NOT NULL,
	`to_card_id` text NOT NULL,
	`type` text DEFAULT 'related' NOT NULL,
	`label` text,
	`reader_should_infer` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `connections_cards_idx` ON `connections` (`from_card_id`,`to_card_id`);--> statement-breakpoint
CREATE TABLE `facts` (
	`id` text PRIMARY KEY NOT NULL,
	`card_id` text NOT NULL,
	`surface_text` text NOT NULL,
	`true_text` text,
	`tag` text DEFAULT 'true' NOT NULL,
	`position` real NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `facts_card_idx` ON `facts` (`card_id`,`position`);--> statement-breakpoint
CREATE TABLE `layouts` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`scope_node_id` text,
	`card_id` text NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`pin_style` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scope_node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `layouts_overview_uq` ON `layouts` (`card_id`) WHERE "layouts"."scope_node_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `layouts_chapter_uq` ON `layouts` (`scope_node_id`,`card_id`) WHERE "layouts"."scope_node_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`parent_id` text,
	`kind` text NOT NULL,
	`position` real NOT NULL,
	`title` text NOT NULL,
	`summary` text,
	`status` text DEFAULT 'planned' NOT NULL,
	`track` text,
	`story_day` text,
	`word_target` integer,
	`turn` text,
	`hook` text,
	`warm_beat` text,
	`antagonist_felt` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `nodes_tree_idx` ON `nodes` (`project_id`,`parent_id`,`position`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`settings` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`node_id` text NOT NULL,
	`taken_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`reader_view` text NOT NULL,
	`layout` text NOT NULL,
	`image_path` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `suspicion` (
	`card_id` text NOT NULL,
	`node_id` text NOT NULL,
	`level` text NOT NULL,
	`note` text,
	PRIMARY KEY(`card_id`, `node_id`),
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `timeline_event_cards` (
	`event_id` text NOT NULL,
	`card_id` text NOT NULL,
	PRIMARY KEY(`event_id`, `card_id`),
	FOREIGN KEY (`event_id`) REFERENCES `timeline_events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `timeline_events` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`position` real NOT NULL,
	`when_label` text NOT NULL,
	`public_version` text,
	`true_version` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
