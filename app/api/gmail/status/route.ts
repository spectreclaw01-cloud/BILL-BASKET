import { env } from "cloudflare:workers";
import { getHouseholdUser } from "../../../account-auth";
import {
  gmailConfig,
  gmailConnection,
  revokeGmailConnection,
} from "../../../../lib/gmail";

export const dynamic = "force-dynamic";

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

export async function GET() {
  const user = await getHouseholdUser();
  if (!user) return json({ error: "Sign in required." }, 401);
  const configured = Boolean(env.DB && gmailConfig(env));
  if (!configured || !env.DB) return json({ configured, connected: false });
  try {
    const connection = await gmailConnection(env.DB, user.householdId);
    return json({
      configured: true,
      connected: Boolean(connection),
      senderEmail: connection?.sender_email || "",
      connectedAt: connection?.created_at || "",
      lastError: connection?.last_error || "",
    });
  } catch {
    return json({ configured: true, connected: false, error: "Gmail storage is unavailable." }, 503);
  }
}

export async function DELETE(request: Request) {
  const user = await getHouseholdUser();
  if (!user) return json({ error: "Sign in required." }, 401);
  if (!sameOrigin(request)) return json({ error: "Invalid request origin." }, 403);
  if (!env.DB || !gmailConfig(env)) return json({ error: "Gmail is not configured." }, 503);
  const connection = await gmailConnection(env.DB, user.householdId);
  if (!connection) return json({ ok: true });
  try {
    await revokeGmailConnection(env, env.DB, connection);
    return json({ ok: true });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Could not disconnect Gmail." }, 502);
  }
}
