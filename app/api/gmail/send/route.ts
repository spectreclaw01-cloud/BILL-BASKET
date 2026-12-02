import { getHouseholdUser } from "../../../account-auth";
import { env } from "cloudflare:workers";
import { z } from "zod";
import {
  clearGmailConnectionError,
  gmailConnection,
  recordManualSend,
  reserveManualSendQuota,
  sendGmailMessage,
  setGmailConnectionError,
} from "../../../../lib/gmail";
import {
  allowedRecipientEmails,
  normalizedEmail,
  type HouseholdState,
} from "../../../../lib/reminder-engine";

export const dynamic = "force-dynamic";

const requestSchema = z.object({
  toEmail: z.string().min(3).max(254),
  toName: z.string().max(80).optional().default(""),
  subject: z.string().min(1).max(180),
  message: z.string().min(1).max(20_000),
}).strict();

const JSON_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  const user = await getHouseholdUser();
  if (!user) return json({ error: "Sign in required." }, 401);
  const senderUserId = user.id;
  if (!sameOrigin(request)) return json({ error: "Invalid request origin." }, 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "JSON body required." }, 415);
  }
  if (!env.DB) return json({ error: "Email storage is unavailable." }, 503);
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > 24_000) return json({ error: "Email is too large." }, 413);
  let body;
  try {
    body = requestSchema.parse(JSON.parse(text));
  } catch {
    return json({ error: "Invalid email request." }, 400);
  }
  const recipient = normalizedEmail(body.toEmail);
  if (!recipient) return json({ error: "Enter a valid recipient email." }, 400);

  const household = await env.DB.prepare(
    "SELECT state_json FROM households WHERE id = ?",
  ).bind(user.householdId).first<{ state_json: string }>();
  if (!household) return json({ error: "Household workspace is unavailable." }, 503);
  let state: HouseholdState;
  try {
    state = JSON.parse(household.state_json) as HouseholdState;
  } catch {
    return json({ error: "Household workspace is unavailable." }, 503);
  }
  if (!allowedRecipientEmails(state).has(recipient)) {
    return json({ error: "Save this email to a household member before sending." }, 403);
  }
  const connection = await gmailConnection(env.DB, user.householdId);
  if (!connection) return json({ error: "Connect Gmail before sending reminders." }, 409);
  if (!await reserveManualSendQuota(env.DB, senderUserId, new Date(), user.householdId)) {
    return json({ error: "Too many reminder emails were sent this hour. Try again later." }, 429);
  }
  try {
    await sendGmailMessage({
      env,
      connection,
      toEmail: recipient,
      subject: body.subject,
      message: body.message,
    });
    await recordManualSend(env.DB, senderUserId, recipient, user.householdId);
    await clearGmailConnectionError(env.DB, user.householdId);
    return json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gmail could not send the reminder.";
    await setGmailConnectionError(env.DB, message, user.householdId);
    return json({ error: message }, 502);
  }
}
