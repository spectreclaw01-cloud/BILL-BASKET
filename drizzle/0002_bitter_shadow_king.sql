CREATE TABLE `email_send_quotas` (
	`household_id` text NOT NULL,
	`sent_by` text NOT NULL,
	`hour_bucket` text NOT NULL,
	`send_count` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`household_id`, `sent_by`, `hour_bucket`)
);
