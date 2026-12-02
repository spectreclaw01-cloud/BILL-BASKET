import { env } from "cloudflare:workers";
import { cookies } from "next/headers";
import { deleteGoogleSession, googleAuthCookie, GOOGLE_SESSION_COOKIE, GOOGLE_SIGNIN_COOKIE } from "../../../../lib/google-signin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return new Response("Invalid request origin.", { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const session = (await cookies()).get(GOOGLE_SESSION_COOKIE)?.value;
  if (session && env.DB) await deleteGoogleSession(env.DB, session);
  const headers = new Headers({
    Location: import.meta.env.DEV && !session ? "/signout-with-chatgpt?return_to=/" : "/",
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", googleAuthCookie(GOOGLE_SESSION_COOKIE, "", 0));
  headers.append("Set-Cookie", googleAuthCookie(GOOGLE_SIGNIN_COOKIE, "", 0));
  return new Response(null, { status: 303, headers });
}
