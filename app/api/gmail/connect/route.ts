import { env } from "cloudflare:workers";
import { getHouseholdUser } from "../../../account-auth";
import {
  createOAuthState,
  googleAuthorizationUrl,
  requireGmailConfig,
} from "../../../../lib/gmail";

export const dynamic = "force-dynamic";

function safeReturnTo(value: string | null): string {
  if (!value?.startsWith("/") || value.startsWith("//")) return "/";
  try {
    const url = new URL(value, "https://bill-basket.local");
    if (url.origin !== "https://bill-basket.local" || url.pathname.startsWith("/api/")) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

export async function GET(request: Request) {
  const user = await getHouseholdUser();
  if (!user) return new Response("Sign in required.", { status: 401 });
  let config;
  try {
    config = requireGmailConfig(env);
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "Gmail is not configured.", { status: 503 });
  }
  const requestUrl = new URL(request.url);
  const redirectUri = new URL("/api/gmail/callback", requestUrl.origin).toString();
  const state = await createOAuthState(config.oauthStateSecret, {
    userId: user.id,
    householdId: user.householdId,
    returnTo: safeReturnTo(requestUrl.searchParams.get("return_to")),
    nonce: crypto.randomUUID(),
    exp: Date.now() + 10 * 60 * 1000,
  });
  return Response.redirect(googleAuthorizationUrl({ config, redirectUri, state }), 302);
}
