import { env } from "cloudflare:workers";
import { beginGoogleSignIn, googleAuthCookie, googleSignInConfig, GOOGLE_SIGNIN_COOKIE, SIGNIN_SECONDS } from "../../../../../lib/google-signin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const config = googleSignInConfig(env);
  if (!config || new URL(request.url).origin !== config.origin) {
    return new Response("Google sign-in is unavailable.", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const flow = await beginGoogleSignIn(config);
  return new Response(null, {
    status: 302,
    headers: {
      Location: flow.url,
      "Set-Cookie": googleAuthCookie(GOOGLE_SIGNIN_COOKIE, flow.cookie, SIGNIN_SECONDS),
      "Cache-Control": "no-store",
    },
  });
}
