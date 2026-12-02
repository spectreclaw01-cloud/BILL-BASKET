import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const households = sqliteTable("households", {
  id: text("id").primaryKey(),
  stateJson: text("state_json").notNull(),
  revision: integer("revision").notNull().default(1),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
});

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
