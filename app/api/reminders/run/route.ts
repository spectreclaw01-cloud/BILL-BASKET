import { env } from "cloudflare:workers";
import { runAutomaticReminders } from "../../../../lib/automatic-reminders";

export const dynamic = "force-dynamic";

function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  if (leftBytes.length !== rightBytes.length) return false;
  let difference = 0;
  for (let index = 0; index < leftBytes.length; index += 1) difference |= leftBytes[index] ^ rightBytes[index];
  return difference === 0;
}

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(request: Request) {
  const expected = String(env.REMINDER_CRON_SECRET || "");
  const authorization = request.headers.get("authorization") || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (expected.length < 32) return json({ error: "Reminder scheduler is not configured." }, 503);
  if (!supplied || !constantTimeEqual(supplied, expected)) return json({ error: "Unauthorized." }, 401);
  const result = await runAutomaticReminders(env, { appUrl: new URL(request.url).origin });
  return json(result);
}
