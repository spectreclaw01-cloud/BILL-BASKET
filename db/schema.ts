import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const households = sqliteTable("households", {
  id: text("id").primaryKey(),
  stateJson: text("state_json").notNull(),
  revision: integer("revision").notNull().default(1),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
});

export const householdIdentityBindings = sqliteTable("household_identity_bindings", {
  householdId: text("household_id").notNull(),
  userId: text("user_id").notNull(),
  memberId: text("member_id").notNull(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull(),
  joinedAt: text("joined_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.householdId, table.userId] }),
  uniqueIndex("household_identity_bindings_member_idx").on(table.householdId, table.memberId),
  uniqueIndex("household_identity_bindings_account_idx").on(table.userId),
]);

export const householdInvites = sqliteTable("household_invites", {
  householdId: text("household_id").notNull(),
  memberId: text("member_id").notNull(),
  inviteEmail: text("invite_email").notNull(),
  codeHash: text("code_hash").notNull(),
  expiresAt: text("expires_at").notNull(),
  redeemedAt: text("redeemed_at"),
}, (table) => [
  primaryKey({ columns: [table.householdId, table.memberId] }),
  uniqueIndex("household_invites_code_idx").on(table.householdId, table.codeHash),
  uniqueIndex("household_invites_global_code_idx").on(table.codeHash),
]);

export const googleSessions = sqliteTable("google_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  accountId: text("account_id").notNull(),
  email: text("email").notNull(),
  expiresAt: integer("expires_at").notNull(),
}, (table) => [index("google_sessions_expiry_idx").on(table.expiresAt)]);

export const googleHouseholdOwner = sqliteTable("google_household_owner", {
  householdId: text("household_id").primaryKey(),
  accountId: text("account_id").notNull(),
}, (table) => [uniqueIndex("google_household_owner_account_idx").on(table.accountId)]);

export const gmailConnections = sqliteTable("gmail_connections", {
  householdId: text("household_id").primaryKey(),
  connectedBy: text("connected_by").notNull(),
  senderEmail: text("sender_email").notNull(),
  encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
  tokenIv: text("token_iv").notNull(),
  scopes: text("scopes").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  lastError: text("last_error").notNull().default(""),
});

export const reminderDeliveries = sqliteTable("reminder_deliveries", {
  householdId: text("household_id").notNull(),
  scheduleId: text("schedule_id").notNull(),
  monthKey: text("month_key").notNull(),
  recipientEmail: text("recipient_email").notNull(),
  status: text("status").notNull(),
  attemptCount: integer("attempt_count").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull().default(""),
  gmailMessageId: text("gmail_message_id").notNull().default(""),
  error: text("error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.householdId, table.scheduleId, table.monthKey] })]);

export const emailSendEvents = sqliteTable("email_send_events", {
  id: text("id").primaryKey(),
  householdId: text("household_id").notNull(),
  sentBy: text("sent_by").notNull(),
  recipientEmail: text("recipient_email").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [index("email_send_events_created_at_idx").on(table.createdAt)]);

export const emailSendQuotas = sqliteTable("email_send_quotas", {
  householdId: text("household_id").notNull(),
  sentBy: text("sent_by").notNull(),
  hourBucket: text("hour_bucket").notNull(),
  sendCount: integer("send_count").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.householdId, table.sentBy, table.hourBucket] })]);
