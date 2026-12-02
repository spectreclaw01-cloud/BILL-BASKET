CREATE TABLE `household_identity_bindings` (
	`household_id` text NOT NULL,
	`user_id` text NOT NULL,
	`member_id` text NOT NULL,
	`email` text NOT NULL,
	`display_name` text NOT NULL,
	`joined_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`household_id`, `user_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `household_identity_bindings_member_idx` ON `household_identity_bindings` (`household_id`,`member_id`);