import { env } from "cloudflare:workers";
import { z } from "zod";
import { getHouseholdUser } from "../../account-auth";
import { gmailConfig, gmailConnection, reserveManualSendQuota, sendGmailMessage } from "../../../lib/gmail";
import { createHouseholdInvite, findActiveInviteCode } from "../../../lib/household-identity";
import { readInviteRequest, inviteResponse } from "./request";

export const dynamic = "force-dynamic";

const inviteSchema = z.object({
  memberId: z.string().min(1).max(64),
  email: z.string().trim().max(160).pipe(z.email()),
  delivery: z.enum(["code", "email"]).default("code"),
  existingCode: z.string().regex(/^[a-f0-9]{32}$/u).optional(),
}).strict();

export async function POST(request: Request) {
  const user = await getHouseholdUser();
  if (user?.role !== "owner") return inviteResponse({ error: "Only the household owner can invite people." }, 403);
  const db = env.DB;
  if (!db) return inviteResponse({ error: "Household storage unavailable." }, 503);
  const body = await readInviteRequest(request, "application/json");
  if (body === null) return inviteResponse({ error: "Invalid invite request." }, 400);
  let input: z.infer<typeof inviteSchema>;
  try { input = inviteSchema.parse(JSON.parse(body)); }
  catch { return inviteResponse({ error: "Choose a personal basket and enter the invitee’s Google sign-in email." }, 400); }

  const { memberId, delivery, existingCode } = input;
  const email = input.email.toLowerCase();
  if (email === user.email) return inviteResponse({ error: "Choose the other person’s Google sign-in email." }, 400);

  const createCode = () => createHouseholdInvite(db, user.householdId, user.id, memberId, email);
  const unavailableBasket = () => inviteResponse({ error: "Choose an unlinked personal basket." }, 409);
  if (delivery === "code") {
    const code = await createCode();
    return code ? inviteResponse({ code }, 201) : unavailableBasket();
  }

  const connection = gmailConfig(env) ? await gmailConnection(db, user.householdId) : null;
  if (!connection) {
    return inviteResponse({ error: "Connect a household Gmail sender to send invitations.", needsGmail: true }, 409);
  }
  if (!await reserveManualSendQuota(db, user.id, new Date(), user.householdId)) {
    return inviteResponse({ error: "The household email limit was reached. Share a code or try again later." }, 429);
  }

  const reusableCode = existingCode && await findActiveInviteCode(db, user.householdId, memberId, email, existingCode);
  const code = reusableCode || await createCode();
  if (!code) return unavailableBasket();

  const link = new URL(request.url).origin + "/#invite=" + code;
  const message = [
    "You’ve been invited to join a household in Bill Basket.",
    "Open this link and sign in with the Google account that received this email.",
    link,
    "If asked for a code, paste this one: " + code.match(/.{8}/g)?.join("-"),
    "The code can be used once and expires 48 hours after creation.",
  ].join("\n\n");

  try {
    await sendGmailMessage({ env, connection, toEmail: email, subject: "You’re invited to Bill Basket", message });
  } catch {
    return inviteResponse({ code, emailSent: false, error: "Gmail couldn’t send this invite. You can still copy and share the code below." }, 201);
  }
  return inviteResponse({ code, emailSent: true }, 201);
}
