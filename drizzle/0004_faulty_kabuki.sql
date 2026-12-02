CREATE TABLE `household_invites` (
	`household_id` text NOT NULL,
	`member_id` text NOT NULL,
	`invite_email` text NOT NULL,
	`code_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`redeemed_at` text,
	PRIMARY KEY(`household_id`, `member_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `household_invites_code_idx` ON `household_invites` (`household_id`,`code_hash`);