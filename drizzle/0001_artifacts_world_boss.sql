CREATE TABLE `user_artifact_inventories` (
	`user_id` char(36) NOT NULL,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `user_artifact_inventories_user_id` PRIMARY KEY(`user_id`)
);
--> statement-breakpoint
CREATE TABLE `user_artifacts` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`public_uid` char(26) NOT NULL,
	`user_id` char(36) NOT NULL,
	`slot` enum('Element','Role') NOT NULL,
	`affinity` varchar(64) NOT NULL,
	`quality` tinyint NOT NULL,
	`level` tinyint NOT NULL DEFAULT 0,
	`main_stat_type` varchar(32) NOT NULL,
	`main_stat_value` int NOT NULL DEFAULT 0,
	`lines` json,
	`origin` varchar(32),
	`locked` tinyint NOT NULL DEFAULT 0,
	`equipped_to_uid` char(26),
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `user_artifacts_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_ua_public_uid` UNIQUE(`public_uid`),
	CONSTRAINT `uq_ua_equipped_char_slot` UNIQUE(`equipped_to_uid`,`slot`)
);
--> statement-breakpoint
CREATE TABLE `world_boss_battles` (
	`battle_id` char(26) NOT NULL,
	`user_id` char(36) NOT NULL,
	`event_number` int NOT NULL,
	`damage` bigint NOT NULL DEFAULT 0,
	`result_json` json,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`finished_at` datetime,
	CONSTRAINT `world_boss_battles_battle_id` PRIMARY KEY(`battle_id`)
);
--> statement-breakpoint
CREATE TABLE `world_boss_events` (
	`event_number` int NOT NULL,
	`boss_id` varchar(48) NOT NULL,
	`max_hp` bigint NOT NULL,
	`hp` bigint NOT NULL,
	`participants` int NOT NULL DEFAULT 0,
	`defeated_at` datetime,
	`settles_at` datetime NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `world_boss_events_event_number` PRIMARY KEY(`event_number`)
);
--> statement-breakpoint
CREATE TABLE `world_boss_players` (
	`event_number` int NOT NULL,
	`user_id` char(36) NOT NULL,
	`total_damage` bigint NOT NULL DEFAULT 0,
	`best_damage` bigint NOT NULL DEFAULT 0,
	`attacks` int NOT NULL DEFAULT 0,
	`day_key` varchar(10) NOT NULL DEFAULT '',
	`attacks_today` int NOT NULL DEFAULT 0,
	`scored_at` datetime(3),
	`settled` tinyint NOT NULL DEFAULT 0,
	CONSTRAINT `world_boss_players_event_number_user_id_pk` PRIMARY KEY(`event_number`,`user_id`)
);
--> statement-breakpoint
ALTER TABLE `user_artifact_inventories` ADD CONSTRAINT `user_artifact_inventories_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `user_artifacts` ADD CONSTRAINT `user_artifacts_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `user_artifacts` ADD CONSTRAINT `user_artifacts_equipped_to_uid_user_characters_public_uid_fk` FOREIGN KEY (`equipped_to_uid`) REFERENCES `user_characters`(`public_uid`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `world_boss_battles` ADD CONSTRAINT `world_boss_battles_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `world_boss_battles` ADD CONSTRAINT `fk_wbb_event` FOREIGN KEY (`event_number`) REFERENCES `world_boss_events`(`event_number`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `world_boss_players` ADD CONSTRAINT `fk_wbp_event` FOREIGN KEY (`event_number`) REFERENCES `world_boss_events`(`event_number`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `world_boss_players` ADD CONSTRAINT `world_boss_players_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_ua_user` ON `user_artifacts` (`user_id`,`id`);--> statement-breakpoint
CREATE INDEX `idx_wbb_user` ON `world_boss_battles` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_wbb_created` ON `world_boss_battles` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_wbp_ranking` ON `world_boss_players` (`event_number`,`total_damage`);--> statement-breakpoint
CREATE INDEX `idx_wbp_unsettled` ON `world_boss_players` (`settled`,`event_number`);