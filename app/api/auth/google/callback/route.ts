import { env } from "cloudflare:workers";
import { cookies } from "next/headers";
import {
  createGoogleSession, deleteGoogleSession, exchangeGoogleSignInCode, googleAuthCookie, googleSignInConfig,
  GOOGLE_SESSION_COOKIE, GOOGLE_SIGNIN_COOKIE, readGoogleSignInFlow, SESSION_SECONDS,
} from "../../../../../lib/google-signin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const responseHeaders = new Headers({ Location: "/?signin=failed", "Cache-Control": "no-store" });
  responseHeaders.append("Set-Cookie", googleAuthCookie(GOOGLE_SIGNIN_COOKIE, "", 0));
  const reply = () => new Response(null, { status: 303, headers: responseHeaders });
  const config = googleSignInConfig(env);
  if (!config || !env.DB || url.origin !== config.origin || url.searchParams.has("error")) return reply();

  const jar = await cookies();
  const verifier = readGoogleSignInFlow(jar.get(GOOGLE_SIGNIN_COOKIE)?.value || "", url.searchParams.get("state") || "");
  const code = url.searchParams.get("code") || "";
  if (!verifier || !code || code.length > 4096) return reply();

  try {
    const identity = await exchangeGoogleSignInCode(config, code, verifier);
    if (!identity) return reply();
    const previous = jar.get(GOOGLE_SESSION_COOKIE)?.value;
    if (previous) await deleteGoogleSession(env.DB, previous);
    const session = await createGoogleSession(env.DB, identity);
    responseHeaders.append("Set-Cookie", googleAuthCookie(GOOGLE_SESSION_COOKIE, session, SESSION_SECONDS));
    responseHeaders.set("Location", "/");
  } catch {
    console.error("Bill Basket Google sign-in failed.");
  }
  return reply();
}
