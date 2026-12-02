CREATE UNIQUE INDEX `google_household_owner_account_idx` ON `google_household_owner` (`account_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `household_identity_bindings_account_idx` ON `household_identity_bindings` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `household_invites_global_code_idx` ON `household_invites` (`code_hash`);