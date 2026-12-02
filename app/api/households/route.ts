import { env } from "cloudflare:workers";
import { getAccountHousehold, getSignedInUser } from "../../account-auth";
import { createPersonalHousehold } from "../../../lib/household-identity";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return new Response("Invalid request origin.", { status: 403, headers });
  }
  const user = await getSignedInUser();
  if (!user) return new Response("Sign in with Google first.", { status: 401, headers });
  if (!env.DB) return new Response("Household storage is unavailable.", { status: 503, headers });
  if (!await getAccountHousehold(user)) await createPersonalHousehold(env.DB, user.id);
  return new Response(null, { status: 303, headers: { ...headers, Location: "/" } });
}
