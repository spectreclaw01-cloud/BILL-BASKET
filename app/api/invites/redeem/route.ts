import { env } from "cloudflare:workers";
import { getAccountHousehold, getSignedInUser } from "../../../account-auth";
import { redeemHouseholdInvite } from "../../../../lib/household-identity";
import { inviteResponse, readInviteRequest } from "../request";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const url = new URL(request.url);
  const go = (path: string) => new Response(null, {
    status: 303,
    headers: { Location: new URL(path, url.origin).toString(), "Cache-Control": "no-store" },
  });
  const user = await getSignedInUser();
  if (!user || await getAccountHousehold(user)) return go("/");
  if (!env.DB) return inviteResponse({ error: "Household invitations are unavailable." }, 503);
  const body = await readInviteRequest(request, "application/x-www-form-urlencoded");
  if (body === null) return inviteResponse({ error: "Invalid invite request." }, 400);
  const code = new URLSearchParams(body).get("code") || "";
  const joined = code.length <= 48 && await redeemHouseholdInvite(env.DB, user, code);
  return go(joined ? "/" : "/?invite=invalid");
}
