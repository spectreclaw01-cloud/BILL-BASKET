import {
  clearGmailConnectionError,
  ensureEmailTables,
  gmailConfig,
  gmailConnection,

  sendGmailMessage,
  setGmailConnectionError,
} from "./gmail";
import {
  dueReminderSchedules,
  reminderDraft,
  type HouseholdState,
} from "./reminder-engine";

type HouseholdRow = { state_json: string; revision: number };

export type ReminderRunSummary = {
  configured: boolean;
  connected: boolean;
  due: number;
  sent: number;
  skipped: number;
  failed: number;
};

function database(env: Cloudflare.Env): D1Database | null {
  return env.DB || null;
}

function safeAppUrl(value: unknown): string {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1"
      ? url.origin
      : "";
  } catch {
    return "";
  }
}

async function readHousehold(db: D1Database, householdId: string): Promise<HouseholdRow | null> {
  await db.prepare(`CREATE TABLE IF NOT EXISTS households (
    id text PRIMARY KEY NOT NULL,
    state_json text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    updated_at text NOT NULL,
    updated_by text NOT NULL
  )`).run();
  return db.prepare(
    "SELECT state_json, revision FROM households WHERE id = ?",
  ).bind(householdId).first<HouseholdRow>();
}

async function claimDelivery(
  db: D1Database,
  householdId: string,
  scheduleId: string,
  monthKey: string,
  recipientEmail: string,
  now: string,
): Promise<boolean> {
  const stale = new Date(Date.parse(now) - 20 * 60 * 1000).toISOString();
  const result = await db.prepare(`INSERT INTO reminder_deliveries (
    household_id, schedule_id, month_key, recipient_email, status, attempt_count,
    next_attempt_at, gmail_message_id, error, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'processing', 1, '', '', '', ?, ?)
  ON CONFLICT(household_id, schedule_id, month_key) DO UPDATE SET
    recipient_email = excluded.recipient_email,
    status = 'processing',
    attempt_count = reminder_deliveries.attempt_count + 1,
    error = '',
    updated_at = excluded.updated_at
  WHERE reminder_deliveries.attempt_count < 12 AND (
    (reminder_deliveries.status = 'failed' AND reminder_deliveries.next_attempt_at <= excluded.updated_at)
    OR (reminder_deliveries.status = 'processing' AND reminder_deliveries.updated_at <= ?)
  )`).bind(
    householdId,
    scheduleId,
    monthKey,
    recipientEmail,
    now,
    now,
    stale,
  ).run();
  return Boolean(result.meta.changes);
}

async function markDeliverySent(
  db: D1Database,
  householdId: string,
  scheduleId: string,
  monthKey: string,
  messageId: string,
): Promise<void> {
  await db.prepare(`UPDATE reminder_deliveries
    SET status = 'sent', gmail_message_id = ?, error = '', next_attempt_at = '', updated_at = ?
    WHERE household_id = ? AND schedule_id = ? AND month_key = ?`).bind(
      messageId,
      new Date().toISOString(),
      householdId,
      scheduleId,
      monthKey,
    ).run();
}

async function markDeliveryFailed(
  db: D1Database,
  householdId: string,
  scheduleId: string,
  monthKey: string,
  error: string,
): Promise<void> {
  const row = await db.prepare(`SELECT attempt_count FROM reminder_deliveries
    WHERE household_id = ? AND schedule_id = ? AND month_key = ?`).bind(
      householdId,
      scheduleId,
      monthKey,
    ).first<{ attempt_count: number }>();
  const attempt = Math.max(1, Number(row?.attempt_count || 1));
  const delayHours = [1, 2, 4, 8, 12, 24][Math.min(5, attempt - 1)];
  const nextAttempt = new Date(Date.now() + delayHours * 60 * 60 * 1000).toISOString();
  await db.prepare(`UPDATE reminder_deliveries
    SET status = 'failed', error = ?, next_attempt_at = ?, updated_at = ?
    WHERE household_id = ? AND schedule_id = ? AND month_key = ?`).bind(
      error.slice(0, 500),
      nextAttempt,
      new Date().toISOString(),
      householdId,
      scheduleId,
      monthKey,
    ).run();
}

async function patchSchedule(
  db: D1Database,
  householdId: string,
  scheduleId: string,
  patch: { lastSentMonth?: string; lastSentAt?: string; lastSendError: string },
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const row = await readHousehold(db, householdId);
    if (!row) return;
    let state: HouseholdState & { reminderSchedules?: unknown[] };
    try {
      state = JSON.parse(row.state_json) as HouseholdState & { reminderSchedules?: unknown[] };
    } catch {
      return;
    }
    const schedules = Array.isArray(state.reminderSchedules) ? state.reminderSchedules : [];
    const target = schedules.find((entry) => entry && typeof entry === "object" && String((entry as { id?: unknown }).id || "") === scheduleId);
    if (!target || typeof target !== "object") return;
    Object.assign(target, patch);
    const result = await db.prepare(`UPDATE households
      SET state_json = ?, revision = revision + 1, updated_at = ?, updated_by = ?
      WHERE id = ? AND revision = ?`).bind(
        JSON.stringify(state),
        new Date().toISOString(),
        "reminder-scheduler",
        householdId,
        row.revision,
      ).run();
    if (result.meta.changes) return;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 500) : "Email delivery failed.";
}

export async function runAutomaticReminders(
  env: Cloudflare.Env,
  options: { now?: Date; appUrl?: string } = {},
): Promise<ReminderRunSummary> {
  const summary: ReminderRunSummary = { configured: false, connected: false, due: 0, sent: 0, skipped: 0, failed: 0 };
  const db = database(env);
  if (!db || !gmailConfig(env)) return summary;
  summary.configured = true;
  await ensureEmailTables(db);
  const rows = await db.prepare("SELECT household_id FROM gmail_connections ORDER BY household_id")
    .all<{ household_id: string }>();
  for (const { household_id: householdId } of rows.results || []) {
    const connection = await gmailConnection(db, householdId);
    if (!connection) continue;
    summary.connected = true;
    await sendHouseholdReminders(env, db, householdId, connection, options, summary);
  }
  return summary;
}

async function sendHouseholdReminders(
  env: Cloudflare.Env,
  db: D1Database,
  householdId: string,
  connection: NonNullable<Awaited<ReturnType<typeof gmailConnection>>>,
  options: { now?: Date; appUrl?: string },
  summary: ReminderRunSummary,
): Promise<void> {
  const row = await readHousehold(db, householdId);
  if (!row) return;
  let state: HouseholdState;
  try {
    state = JSON.parse(row.state_json) as HouseholdState;
  } catch {
    return;
  }
  const due = dueReminderSchedules(state, options.now || new Date());
  summary.due += due.length;
  const appUrl = safeAppUrl(options.appUrl || env.BILL_BASKET_APP_URL);

  for (const entry of due) {
    const draft = reminderDraft({ state, personId: entry.personId, monthKey: entry.monthKey, appUrl });
    if (!draft.pending.total) {
      summary.skipped += 1;
      continue;
    }
    const now = new Date().toISOString();
    if (!await claimDelivery(db, householdId, entry.deliveryId, entry.monthKey, entry.email, now)) {
      summary.skipped += 1;
      continue;
    }
    try {
      const result = await sendGmailMessage({
        env,
        connection,
        toEmail: entry.email,
        subject: draft.subject,
        message: draft.message,
      });
      await markDeliverySent(db, householdId, entry.deliveryId, entry.monthKey, result.id);
      await patchSchedule(db, householdId, entry.scheduleId, {
        lastSentMonth: entry.monthKey,
        lastSentAt: new Date().toISOString(),
        lastSendError: "",
      });
      await clearGmailConnectionError(db, householdId);
      summary.sent += 1;
    } catch (error) {
      const message = errorMessage(error);
      await markDeliveryFailed(db, householdId, entry.deliveryId, entry.monthKey, message);
      await patchSchedule(db, householdId, entry.scheduleId, { lastSendError: message });
      await setGmailConnectionError(db, message, householdId);
      summary.failed += 1;
    }
  }
}
