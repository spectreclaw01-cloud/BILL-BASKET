CREATE TABLE `email_send_events` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`sent_by` text NOT NULL,
	`recipient_email` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `email_send_events_created_at_idx` ON `email_send_events` (`created_at`);--> statement-breakpoint
CREATE TABLE `gmail_connections` (
	`household_id` text PRIMARY KEY NOT NULL,
	`connected_by` text NOT NULL,
	`sender_email` text NOT NULL,
	`encrypted_refresh_token` text NOT NULL,
	`token_iv` text NOT NULL,
	`scopes` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`last_error` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reminder_deliveries` (
	`household_id` text NOT NULL,
	`schedule_id` text NOT NULL,
	`month_key` text NOT NULL,
	`recipient_email` text NOT NULL,
	`status` text NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` text DEFAULT '' NOT NULL,
	`gmail_message_id` text DEFAULT '' NOT NULL,
	`error` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`household_id`, `schedule_id`, `month_key`)
);
