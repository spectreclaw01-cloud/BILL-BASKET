import { env } from "cloudflare:workers";
import { z } from "zod";
import { getHouseholdUser } from "../../account-auth";
import { createHouseholdInvite } from "../../../lib/household-identity";
import { readInviteRequest, inviteResponse } from "./request";

export const dynamic = "force-dynamic";

const inviteSchema = z.object({ memberId: z.string().min(1).max(64), email: z.string().min(3).max(160) }).strict();

export async function POST(request: Request) {
  const user = await getHouseholdUser();
  if (user?.role !== "owner") return inviteResponse({ error: "Only the household owner can invite people." }, 403);
  if (!env.DB) return inviteResponse({ error: "Household storage unavailable." }, 503);
  const body = await readInviteRequest(request, "application/json");
  if (body === null) return inviteResponse({ error: "Invalid invite request." }, 400);
  let input: z.infer<typeof inviteSchema>;
  try { input = inviteSchema.parse(JSON.parse(body)); }
  catch { return inviteResponse({ error: "Choose a personal basket and enter the invitee’s sign-in email." }, 400); }

  const code = await createHouseholdInvite(env.DB, user.householdId, user.id, input.memberId, input.email);
  return code
    ? inviteResponse({ code }, 201)
    : inviteResponse({ error: "Use a valid email and an unlinked personal basket." }, 409);
}
