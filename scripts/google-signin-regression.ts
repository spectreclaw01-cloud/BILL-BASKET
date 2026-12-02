import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import * as signIn from "../lib/google-signin.ts";

assert.equal(typeof Reflect.get(signIn, "beginGoogleSignIn"), "function", "Bill Basket needs its own Google sign-in flow");
const { beginGoogleSignIn, readGoogleSignInFlow, googleSignInIdentity, createGoogleSession,
  readGoogleSession, deleteGoogleSession, googleHouseholdOwner, exchangeGoogleSignInCode } = signIn;
const config = { clientId: "test-client", clientSecret: "test-secret", origin: "https://example.test" };
const clock = 1796162400000;
const flow = await beginGoogleSignIn(config, clock);
const authorization = new URL(flow.url);
assert.equal(authorization.origin, "https://accounts.google.com");
assert.equal(authorization.searchParams.get("scope"), "openid email");
assert.equal(authorization.searchParams.get("redirect_uri"), "https://example.test/api/auth/google/callback");
assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
const state = authorization.searchParams.get("state")!;
const verifier = readGoogleSignInFlow(flow.cookie, state, clock);
assert.ok(verifier);
assert.equal(authorization.searchParams.get("code_challenge"), createHash("sha256").update(verifier).digest("base64url"));
assert.equal(readGoogleSignInFlow(flow.cookie, "different-state", clock), null);
assert.equal(readGoogleSignInFlow(flow.cookie, state, clock + 600_000), null);

const person = googleSignInIdentity({ sub: "12345678", email: "Person@Gmail.com", email_verified: true });
assert.deepEqual(person, { id: "google:12345678", email: "person@gmail.com", name: "person@gmail.com" });
assert.equal(googleSignInIdentity({ sub: "12345678", email: "person@gmail.com", email_verified: false }), null);
assert.equal(googleSignInIdentity({ sub: "12345678", email: "person@example.com", email_verified: true }), null);
assert.ok(googleSignInIdentity({ sub: "12345678", email: "person@example.com", email_verified: true, hd: "example.com" }));
assert.ok(person);

const realFetch = globalThis.fetch;
const googleRequests: Request[] = [];
try {
  globalThis.fetch = async (input, options) => {
    const request = new Request(input, options);
    googleRequests.push(request);
    if (request.url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "mock-access" });
    if (request.url === "https://openidconnect.googleapis.com/v1/userinfo") {
      return Response.json({ sub: "12345678", email: "person@gmail.com", email_verified: true });
    }
    throw new Error("Unexpected upstream request");
  };
  assert.deepEqual(await exchangeGoogleSignInCode(config, "mock-code", verifier), person);
  const [tokenRequest, userInfoRequest] = googleRequests;
  assert.equal(new URLSearchParams(await tokenRequest.text()).get("code_verifier"), verifier);
  assert.equal(userInfoRequest.headers.get("authorization"), "Bearer mock-access");
} finally {
  globalThis.fetch = realFetch;
}

const sql = new DatabaseSync(":memory:");
const migrations = new URL("../drizzle/", import.meta.url);
for (const file of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
  sql.exec(readFileSync(new URL(file, migrations), "utf8"));
}
const db = {
  prepare(query: string) {
    const statement = sql.prepare(query);
    const bind = (...values: Array<string | number>) => ({
      first: async () => statement.get(...values) ?? null,
      run: async () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
    });
    return { ...bind(), bind };
  },
} as unknown as D1Database;

const firstSession = await createGoogleSession(db, person, clock);
const secondSession = await createGoogleSession(db, person, clock);
assert.notEqual(firstSession, secondSession);
assert.deepEqual(await readGoogleSession(db, firstSession, clock), person);
assert.deepEqual(await readGoogleSession(db, secondSession, clock), person);
assert.notEqual(sql.prepare("SELECT token_hash FROM google_sessions").get()?.token_hash, firstSession);
assert.equal(await readGoogleSession(db, firstSession, clock + 31 * 86400_000), null);
await deleteGoogleSession(db, firstSession);
assert.equal(await readGoogleSession(db, firstSession, clock), null);
assert.deepEqual(await readGoogleSession(db, secondSession, clock), person);

assert.equal(await googleHouseholdOwner(db, person, "different@gmail.com"), undefined);
assert.equal(await googleHouseholdOwner(db, person, person.email), person.id);
assert.equal(await googleHouseholdOwner(db, { ...person, id: "google:87654321" }, person.email), person.id);
sql.close();
console.log("Google sign-in, per-device sessions, and persistent owner identity regression tests passed.");
