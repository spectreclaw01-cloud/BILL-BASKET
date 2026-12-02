import { env } from "cloudflare:workers";
import { getHouseholdUser } from "../../../account-auth";
import {
  exchangeAuthorizationCode,
  gmailScope,
  googleAccountEmail,
  requireGmailConfig,
  saveGmailConnection,
  verifyOAuthState,
} from "../../../../lib/gmail";

export const dynamic = "force-dynamic";

function finish(request: Request, returnTo: string, status: string, detail = "") {
  const destination = new URL(returnTo, new URL(request.url).origin);
  destination.hash = "";
  destination.searchParams.set("gmail", status);
  if (detail) destination.searchParams.set("gmail_detail", detail.slice(0, 80));
  return Response.redirect(destination, 303);
}

export async function GET(request: Request) {
  const user = await getHouseholdUser();
  if (!user) return new Response("Sign in required.", { status: 401 });
  const requestUrl = new URL(request.url);
  let config;
  try {
    config = requireGmailConfig(env);
  } catch {
    return finish(request, "/", "not-configured");
  }
  const state = await verifyOAuthState(config.oauthStateSecret, requestUrl.searchParams.get("state") || "");
  if (!state || state.userId !== user.id || (state.householdId ?? "primary") !== user.householdId) return finish(request, "/", "invalid-state");
  if (requestUrl.searchParams.get("error")) return finish(request, state.returnTo, "cancelled");
  const code = requestUrl.searchParams.get("code") || "";
  if (!code || code.length > 4096) return finish(request, state.returnTo, "failed");
  if (!env.DB) return finish(request, state.returnTo, "storage-unavailable");

  try {
    const redirectUri = new URL("/api/gmail/callback", requestUrl.origin).toString();
    const token = await exchangeAuthorizationCode({ config, code, redirectUri });
    const scopes = new Set(token.scopes.split(/\s+/u).filter(Boolean));
    if (!scopes.has(gmailScope())) return finish(request, state.returnTo, "permission-missing");
    const senderEmail = await googleAccountEmail(token.accessToken);
    await saveGmailConnection({
      db: env.DB,
      connectedBy: user.id,
      householdId: user.householdId,
      senderEmail,
      refreshToken: token.refreshToken,
      scopes: token.scopes,
      config,
    });
    return finish(request, state.returnTo, "connected");
  } catch (error) {
    console.error("Gmail OAuth callback failed", error instanceof Error ? error.message : "unknown error");
    return finish(request, state.returnTo, "failed");
  }
}
