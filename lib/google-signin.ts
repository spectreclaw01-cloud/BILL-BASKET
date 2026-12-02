import { base64UrlEncode } from "./gmail.ts";
import { normalizedEmail } from "./reminder-engine.ts";
import type { AuthenticatedHouseholdUser } from "./household-identity.ts";

export const GOOGLE_SIGNIN_COOKIE = "__Host-bill-basket-signin";
export const GOOGLE_SESSION_COOKIE = "__Host-bill-basket-session";
export const SIGNIN_SECONDS = 600;
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
const CALLBACK_PATH = "/api/auth/google/callback";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

export type GoogleSignInConfig = { clientId: string; clientSecret: string; origin: string };

export function googleSignInConfig(env: Cloudflare.Env): GoogleSignInConfig | null {
  const { GOOGLE_SIGNIN_CLIENT_ID: clientId, GOOGLE_SIGNIN_CLIENT_SECRET: clientSecret, BILL_BASKET_APP_URL: appUrl } = env;
  if (!clientId?.trim() || !clientSecret?.trim() || !appUrl) return null;
  try {
    const url = new URL(appUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return { clientId: clientId.trim(), clientSecret: clientSecret.trim(), origin: url.origin };
  } catch {
    return null;
  }
}

function randomToken() {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

async function digest(value: string) {
  return base64UrlEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

export async function beginGoogleSignIn(config: GoogleSignInConfig, now = Date.now()) {
  const state = randomToken();
  const verifier = randomToken();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.origin + CALLBACK_PATH,
    response_type: "code",
    scope: "openid email",
    prompt: "select_account",
    state,
    code_challenge: await digest(verifier),
    code_challenge_method: "S256",
  }).toString();
  return { url: url.toString(), cookie: `${state}.${verifier}.${now + SIGNIN_SECONDS * 1000}` };
}

export function readGoogleSignInFlow(cookie: string, state: string, now = Date.now()): string | null {
  if (cookie.length > 120 || !TOKEN_PATTERN.test(state)) return null;
  const [expectedState, verifier, expiry, extra] = cookie.split(".");
  const expiresAt = Number(expiry);
  if (extra !== undefined || expectedState !== state || !TOKEN_PATTERN.test(verifier || "")) return null;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + SIGNIN_SECONDS * 1000) return null;
  return verifier;
}

export function googleSignInIdentity(value: unknown): AuthenticatedHouseholdUser | null {
  if (!value || typeof value !== "object") return null;
  const { sub, email: rawEmail, email_verified, hd } = value as Record<string, unknown>;
  const email = typeof rawEmail === "string" ? normalizedEmail(rawEmail) : "";
  if (typeof sub !== "string" || !/^[0-9]{1,64}$/u.test(sub) || email_verified !== true || !email || email.length > 160) return null;
  if (!email.endsWith("@gmail.com") && !(typeof hd === "string" && hd.trim())) return null;
  return { id: `google:${sub}`, email, name: email };
}

export async function exchangeGoogleSignInCode(config: GoogleSignInConfig, code: string, verifier: string) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      client_id: config.clientId, client_secret: config.clientSecret,
      redirect_uri: config.origin + CALLBACK_PATH, grant_type: "authorization_code", code, code_verifier: verifier,
    }),
  });
  if (!response.ok) return null;
  const { access_token: token } = await response.json() as { access_token?: unknown };
  if (typeof token !== "string" || !token || token.length > 4096) return null;
  const profile = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${token}` }, redirect: "manual", signal: AbortSignal.timeout(8000),
  });
  return profile.ok ? googleSignInIdentity(await profile.json()) : null;
}

export async function createGoogleSession(db: D1Database, user: AuthenticatedHouseholdUser, now = Date.now()) {
  const session = randomToken();
  await db.prepare("DELETE FROM google_sessions WHERE expires_at <= ?").bind(now).run();
  await db.prepare(`INSERT INTO google_sessions (token_hash, account_id, email, expires_at)
    VALUES (?, ?, ?, ?)`).bind(await digest(session), user.id, user.email, now + SESSION_SECONDS * 1000).run();
  return session;
}

export async function readGoogleSession(db: D1Database, session: string, now = Date.now()): Promise<AuthenticatedHouseholdUser | null> {
  if (!TOKEN_PATTERN.test(session)) return null;
  const row = await db.prepare("SELECT account_id, email FROM google_sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(await digest(session), now).first<{ account_id: string; email: string }>();
  return row ? { id: row.account_id, email: row.email, name: row.email } : null;
}

export async function deleteGoogleSession(db: D1Database, session: string) {
  if (TOKEN_PATTERN.test(session)) await db.prepare("DELETE FROM google_sessions WHERE token_hash = ?").bind(await digest(session)).run();
}

export async function googleHouseholdOwner(db: D1Database, user: AuthenticatedHouseholdUser, ownerEmail: string | undefined) {
  const select = () => db.prepare("SELECT account_id FROM google_household_owner WHERE household_id = 'primary'")
    .first<{ account_id: string }>();
  const owner = await select();
  if (owner) return owner.account_id;
  const email = normalizedEmail(ownerEmail);
  if (!email || user.email !== email) return undefined;
  await db.prepare(`INSERT OR IGNORE INTO google_household_owner (household_id, account_id)
    SELECT 'primary', ?
    WHERE NOT EXISTS (SELECT 1 FROM google_household_owner WHERE account_id = ?)
      AND NOT EXISTS (SELECT 1 FROM household_identity_bindings WHERE user_id = ?)`)
    .bind(user.id, user.id, user.id).run();
  return (await select())?.account_id;
}

export function googleAuthCookie(name: string, value: string, maxAge: number) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}
