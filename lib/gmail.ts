import { ORIGINAL_HOUSEHOLD_ID } from "./household-identity.ts";

const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

export type GmailConfig = {
  clientId: string;
  clientSecret: string;
  tokenEncryptionKey: string;
  oauthStateSecret: string;
};

export type GmailConnectionRow = {
  household_id: string;
  connected_by: string;
  sender_email: string;
  encrypted_refresh_token: string;
  token_iv: string;
  scopes: string;
  created_at: string;
  updated_at: string;
  last_error: string;
};

export type OAuthState = {
  userId: string;
  householdId?: string;
  returnTo: string;
  nonce: string;
  exp: number;
};

export class GmailDeliveryError extends Error {
  code: string;
  status: number;

  constructor(message: string, code = "gmail_error", status = 502) {
    super(message);
    this.name = "GmailDeliveryError";
    this.code = code;
    this.status = status;
  }
}

function cleanSecret(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function gmailConfig(env: Cloudflare.Env): GmailConfig | null {
  const config = {
    clientId: cleanSecret(env.GOOGLE_OAUTH_CLIENT_ID),
    clientSecret: cleanSecret(env.GOOGLE_OAUTH_CLIENT_SECRET),
    tokenEncryptionKey: cleanSecret(env.GMAIL_TOKEN_ENCRYPTION_KEY),
    oauthStateSecret: cleanSecret(env.OAUTH_STATE_SECRET),
  };
  return config.clientId
    && config.clientSecret
    && config.tokenEncryptionKey.length >= 32
    && config.oauthStateSecret.length >= 32
    ? config
    : null;
}

export function requireGmailConfig(env: Cloudflare.Env): GmailConfig {
  const config = gmailConfig(env);
  if (!config) {
    throw new GmailDeliveryError(
      "Gmail has not been configured by the Bill Basket administrator yet.",
      "gmail_not_configured",
      503,
    );
  }
  return config;
}

export async function ensureEmailTables(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS gmail_connections (
      household_id text PRIMARY KEY NOT NULL,
      connected_by text NOT NULL,
      sender_email text NOT NULL,
      encrypted_refresh_token text NOT NULL,
      token_iv text NOT NULL,
      scopes text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL,
      last_error text DEFAULT '' NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS reminder_deliveries (
      household_id text NOT NULL,
      schedule_id text NOT NULL,
      month_key text NOT NULL,
      recipient_email text NOT NULL,
      status text NOT NULL,
      attempt_count integer DEFAULT 0 NOT NULL,
      next_attempt_at text DEFAULT '' NOT NULL,
      gmail_message_id text DEFAULT '' NOT NULL,
      error text DEFAULT '' NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL,
      PRIMARY KEY (household_id, schedule_id, month_key)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS email_send_events (
      id text PRIMARY KEY NOT NULL,
      household_id text NOT NULL,
      sent_by text NOT NULL,
      recipient_email text NOT NULL,
      created_at text NOT NULL
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS email_send_events_created_at_idx ON email_send_events (created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS email_send_quotas (
      household_id text NOT NULL,
      sent_by text NOT NULL,
      hour_bucket text NOT NULL,
      send_count integer DEFAULT 0 NOT NULL,
      updated_at text NOT NULL,
      PRIMARY KEY (household_id, sent_by, hour_bucket)
    )`),
  ]);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function base64UrlEncode(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  return base64ToBytes(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
}

function textBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function cryptoBytes(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer;
}

async function hmac(secret: string, value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    cryptoBytes(textBytes(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, cryptoBytes(textBytes(value))));
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

export async function createOAuthState(secret: string, state: OAuthState): Promise<string> {
  const payload = base64UrlEncode(textBytes(JSON.stringify(state)));
  const signature = base64UrlEncode(await hmac(secret, payload));
  return `${payload}.${signature}`;
}

export async function verifyOAuthState(secret: string, value: string, now = Date.now()): Promise<OAuthState | null> {
  const [payload, signature, extra] = String(value || "").split(".");
  if (!payload || !signature || extra) return null;
  let supplied: Uint8Array;
  try {
    supplied = base64UrlDecode(signature);
  } catch {
    return null;
  }
  const expected = await hmac(secret, payload);
  if (!constantTimeEqual(expected, supplied)) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload))) as Partial<OAuthState>;
    if (!parsed.userId || !parsed.nonce || !parsed.returnTo || !Number.isFinite(parsed.exp)) return null;
    if (Number(parsed.exp) < now || Number(parsed.exp) > now + 15 * 60 * 1000) return null;
    return parsed as OAuthState;
  } catch {
    return null;
  }
}

async function encryptionKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", cryptoBytes(textBytes(secret)));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptRefreshToken(
  token: string,
  secret: string,
  associatedData: string,
): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: cryptoBytes(iv), additionalData: cryptoBytes(textBytes(associatedData)) },
    await encryptionKey(secret),
    cryptoBytes(textBytes(token)),
  );
  return { ciphertext: base64UrlEncode(new Uint8Array(encrypted)), iv: base64UrlEncode(iv) };
}

export async function decryptRefreshToken(
  ciphertext: string,
  iv: string,
  secret: string,
  associatedData: string,
): Promise<string> {
  try {
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: cryptoBytes(base64UrlDecode(iv)), additionalData: cryptoBytes(textBytes(associatedData)) },
      await encryptionKey(secret),
      cryptoBytes(base64UrlDecode(ciphertext)),
    );
    return new TextDecoder().decode(decrypted);
  } catch {
    throw new GmailDeliveryError(
      "The saved Gmail connection could not be unlocked. Reconnect Gmail.",
      "gmail_token_unavailable",
      409,
    );
  }
}

export function googleAuthorizationUrl(options: {
  config: GmailConfig;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", options.config.clientId);
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent select_account");
  url.searchParams.set("scope", `openid email ${GMAIL_SEND_SCOPE}`);
  url.searchParams.set("state", options.state);
  return url.toString();
}

async function googleError(response: Response, fallback: string): Promise<GmailDeliveryError> {
  let code = "google_api_error";
  let detail = "";
  try {
    const payload = await response.json() as {
      error?: string | { message?: string; status?: string };
      error_description?: string;
    };
    if (typeof payload.error === "string") code = payload.error.slice(0, 80);
    else if (payload.error?.status) code = payload.error.status.slice(0, 80).toLowerCase();
    detail = (payload.error_description || (typeof payload.error === "object" ? payload.error?.message : "") || "").slice(0, 240);
  } catch {
    // Google occasionally returns an empty or non-JSON error response.
  }
  const reconnect = code === "invalid_grant" || response.status === 401;
  const message = reconnect
    ? "Gmail authorization expired or was revoked. Reconnect Gmail."
    : detail || fallback;
  return new GmailDeliveryError(message, code, reconnect ? 409 : 502);
}

export async function exchangeAuthorizationCode(options: {
  config: GmailConfig;
  code: string;
  redirectUri: string;
}): Promise<{ accessToken: string; refreshToken: string; scopes: string }> {
  const body = new URLSearchParams({
    client_id: options.config.clientId,
    client_secret: options.config.clientSecret,
    code: options.code,
    grant_type: "authorization_code",
    redirect_uri: options.redirectUri,
  });
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) throw await googleError(response, "Google did not accept the Gmail connection.");
  const payload = await response.json() as {
    access_token?: string;
    refresh_token?: string;
    scope?: string;
  };
  if (!payload.access_token) throw new GmailDeliveryError("Google did not return an access token.");
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token || "",
    scopes: payload.scope || "",
  };
}

export async function googleAccountEmail(accessToken: string): Promise<string> {
  const response = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  if (!response.ok) throw await googleError(response, "Could not identify the connected Gmail account.");
  const payload = await response.json() as { email?: string; email_verified?: boolean };
  const email = String(payload.email || "").trim().toLowerCase();
  if (!email || payload.email_verified === false) {
    throw new GmailDeliveryError("Google did not return a verified email address.");
  }
  return email;
}

export async function gmailConnection(db: D1Database, householdId = ORIGINAL_HOUSEHOLD_ID): Promise<GmailConnectionRow | null> {
  await ensureEmailTables(db);
  return db.prepare(
    "SELECT household_id, connected_by, sender_email, encrypted_refresh_token, token_iv, scopes, created_at, updated_at, last_error FROM gmail_connections WHERE household_id = ?",
  ).bind(householdId).first<GmailConnectionRow>();
}

export async function saveGmailConnection(options: {
  db: D1Database;
  householdId?: string;
  connectedBy: string;
  senderEmail: string;
  refreshToken: string;
  scopes: string;
  config: GmailConfig;
}): Promise<void> {
  await ensureEmailTables(options.db);
  const householdId = options.householdId || ORIGINAL_HOUSEHOLD_ID;
  const existing = await gmailConnection(options.db, householdId);
  let refreshToken = options.refreshToken;
  if (!refreshToken && existing && existing.sender_email.toLowerCase() === options.senderEmail.toLowerCase()) {
    refreshToken = await decryptRefreshToken(
      existing.encrypted_refresh_token,
      existing.token_iv,
      options.config.tokenEncryptionKey,
      `${householdId}:${existing.connected_by}`,
    );
  }
  if (!refreshToken) {
    throw new GmailDeliveryError(
      "Google did not return offline access. Remove Bill Basket from your Google account permissions, then connect again.",
      "missing_refresh_token",
      409,
    );
  }
  const encrypted = await encryptRefreshToken(
    refreshToken,
    options.config.tokenEncryptionKey,
    `${householdId}:${options.connectedBy}`,
  );
  const now = new Date().toISOString();
  await options.db.prepare(`INSERT INTO gmail_connections (
    household_id, connected_by, sender_email, encrypted_refresh_token, token_iv, scopes, created_at, updated_at, last_error
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')
  ON CONFLICT(household_id) DO UPDATE SET
    connected_by = excluded.connected_by,
    sender_email = excluded.sender_email,
    encrypted_refresh_token = excluded.encrypted_refresh_token,
    token_iv = excluded.token_iv,
    scopes = excluded.scopes,
    updated_at = excluded.updated_at,
    last_error = ''`).bind(
      householdId,
      options.connectedBy,
      options.senderEmail,
      encrypted.ciphertext,
      encrypted.iv,
      options.scopes || GMAIL_SEND_SCOPE,
      existing?.created_at || now,
      now,
    ).run();
}

export async function refreshGmailAccessToken(
  env: Cloudflare.Env,
  connection: GmailConnectionRow,
): Promise<string> {
  const config = requireGmailConfig(env);
  const refreshToken = await decryptRefreshToken(
    connection.encrypted_refresh_token,
    connection.token_iv,
    config.tokenEncryptionKey,
    `${connection.household_id}:${connection.connected_by}`,
  );
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!response.ok) throw await googleError(response, "Could not refresh Gmail authorization.");
  const payload = await response.json() as { access_token?: string };
  if (!payload.access_token) throw new GmailDeliveryError("Google did not return an access token.");
  return payload.access_token;
}

function cleanHeader(value: string, maximum: number): string {
  return String(value || "").replace(/[\r\n]+/gu, " ").trim().slice(0, maximum);
}

function encodedSubject(value: string): string {
  return `=?UTF-8?B?${bytesToBase64(textBytes(cleanHeader(value, 180)))}?=`;
}

export function buildRawMessage(options: {
  fromEmail: string;
  toEmail: string;
  subject: string;
  message: string;
}): string {
  const from = cleanHeader(options.fromEmail, 254);
  const to = cleanHeader(options.toEmail, 254);
  const body = String(options.message || "").replace(/\r?\n/gu, "\r\n").slice(0, 20_000);
  const mime = [
    `From: Bill Basket <${from}>`,
    `To: ${to}`,
    `Subject: ${encodedSubject(options.subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    body,
  ].join("\r\n");
  return base64UrlEncode(textBytes(mime));
}

export async function sendGmailMessage(options: {
  env: Cloudflare.Env;
  connection: GmailConnectionRow;
  toEmail: string;
  subject: string;
  message: string;
}): Promise<{ id: string }> {
  const accessToken = await refreshGmailAccessToken(options.env, options.connection);
  const response = await fetch(GMAIL_SEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      raw: buildRawMessage({
        fromEmail: options.connection.sender_email,
        toEmail: options.toEmail,
        subject: options.subject,
        message: options.message,
      }),
    }),
  });
  if (!response.ok) throw await googleError(response, "Gmail could not send the reminder.");
  const payload = await response.json() as { id?: string };
  if (!payload.id) throw new GmailDeliveryError("Gmail sent an unexpected response.");
  return { id: payload.id };
}

export async function revokeGmailConnection(
  env: Cloudflare.Env,
  db: D1Database,
  connection: GmailConnectionRow,
): Promise<void> {
  const config = requireGmailConfig(env);
  const refreshToken = await decryptRefreshToken(
    connection.encrypted_refresh_token,
    connection.token_iv,
    config.tokenEncryptionKey,
    `${connection.household_id}:${connection.connected_by}`,
  );
  try {
    await fetch(GOOGLE_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken }),
    });
  } finally {
    await db.prepare("DELETE FROM gmail_connections WHERE household_id = ?").bind(connection.household_id).run();
  }
}

export async function setGmailConnectionError(db: D1Database, error: string, householdId = ORIGINAL_HOUSEHOLD_ID): Promise<void> {
  await db.prepare(
    "UPDATE gmail_connections SET last_error = ?, updated_at = ? WHERE household_id = ?",
  ).bind(String(error || "").slice(0, 500), new Date().toISOString(), householdId).run();
}

export async function clearGmailConnectionError(db: D1Database, householdId = ORIGINAL_HOUSEHOLD_ID): Promise<void> {
  await db.prepare(
    "UPDATE gmail_connections SET last_error = '', updated_at = ? WHERE household_id = ?",
  ).bind(new Date().toISOString(), householdId).run();
}

export async function reserveManualSendQuota(
  db: D1Database,
  userId: string,
  now = new Date(),
  householdId = ORIGINAL_HOUSEHOLD_ID,
): Promise<boolean> {
  await ensureEmailTables(db);
  const hourBucket = `${now.toISOString().slice(0, 13)}:00:00.000Z`;
  const result = await db.prepare(`INSERT INTO email_send_quotas (
    household_id, sent_by, hour_bucket, send_count, updated_at
  ) VALUES (?, ?, ?, 1, ?)
  ON CONFLICT(household_id, sent_by, hour_bucket) DO UPDATE SET
    send_count = email_send_quotas.send_count + 1,
    updated_at = excluded.updated_at
  WHERE email_send_quotas.send_count < 20`).bind(
    householdId,
    userId,
    hourBucket,
    now.toISOString(),
  ).run();
  const cutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();
  await db.prepare("DELETE FROM email_send_quotas WHERE hour_bucket < ?").bind(cutoff).run();
  return Boolean(result.meta.changes);
}

export async function recordManualSend(
  db: D1Database,
  userId: string,
  recipientEmail: string,
  householdId = ORIGINAL_HOUSEHOLD_ID,
): Promise<void> {
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  await db.batch([
    db.prepare(
      "INSERT INTO email_send_events (id, household_id, sent_by, recipient_email, created_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), householdId, userId, recipientEmail, new Date().toISOString()),
    db.prepare("DELETE FROM email_send_events WHERE created_at < ?").bind(cutoff),
  ]);
}

export function gmailScope(): string {
  return GMAIL_SEND_SCOPE;
}
