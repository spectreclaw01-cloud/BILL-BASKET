import { headers } from "next/headers";
import { env } from "cloudflare:workers";
import { z } from "zod";

export const dynamic = "force-dynamic";

const HOUSEHOLD_ID = "primary";
const MAX_STATE_BYTES = 1_500_000;
const JSON_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

const defaultMembers = [
  { id: "house", name: "House", email: "", initial: "H", color: "#2e8067", soft: "#e4f3ed", role: "house" },
  { id: "person-a", name: "Person 1", email: "", initial: "A", color: "#7468b8", soft: "#eeeafd", role: "member" },
  { id: "person-b", name: "Person 2", email: "", initial: "S", color: "#d5784d", soft: "#fbece4", role: "member" },
];

const emptyState = {
  recurringCharges: [],
  reminderSchedules: [],
  productLibrary: [],
  members: defaultMembers,
  contactEmails: {},
  receipts: [],
};

const memberSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
  email: z.string().max(160).default(""),
  initial: z.string().max(3).default(""),
  color: z.string().max(32).default("#2e8067"),
  soft: z.string().max(32).default("#e4f3ed"),
  role: z.string().max(24).default("member"),
  label: z.string().max(64).optional(),
  description: z.string().max(120).optional(),
}).passthrough();

const sharedStateSchema = z.object({
  recurringCharges: z.array(z.record(z.string(), z.unknown())).max(500),
  reminderSchedules: z.array(z.record(z.string(), z.unknown())).max(20),
  productLibrary: z.array(z.record(z.string(), z.unknown())).max(1000).default([]),
  members: z.array(memberSchema).min(1).max(6),
  contactEmails: z.record(z.string(), z.string().max(160)).default({}),
  receipts: z.array(z.record(z.string(), z.unknown())).max(1000),
}).strict();

type User = { id: string; email: string; name: string };

async function currentUser(): Promise<User | null> {
  const requestHeaders = await headers();
  const id = requestHeaders.get("oai-authenticated-user-id");
  const email = requestHeaders.get("oai-authenticated-user-email");
  if (!id || !email) return null;
  const encodedName = requestHeaders.get("oai-authenticated-user-full-name");
  const name = encodedName && requestHeaders.get("oai-authenticated-user-full-name-encoding") === "percent-encoded-utf-8"
    ? safeDecode(encodedName) || email
    : email;
  return { id, email, name };
}

function safeDecode(value: string): string | null {
  try { return decodeURIComponent(value); } catch { return null; }
}

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

function sanitizeDeep(value: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") return value.slice(0, 20_000);
  if (Array.isArray(value)) return value.slice(0, 500).map((entry) => sanitizeDeep(entry, depth + 1));
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (key === "__proto__" || key === "prototype" || key === "constructor") continue;
      output[key.slice(0, 80)] = sanitizeDeep(entry, depth + 1);
    }
    return output;
  }
  return null;
}

function sanitizeSharedState(raw: unknown) {
  const parsed = sharedStateSchema.parse(raw);
  return sanitizeDeep(parsed) as z.infer<typeof sharedStateSchema>;
}

function database() {
  if (!env.DB) throw new Error('Database binding unavailable.');
  return env.DB;
}

function bucket() {
  if (!env.BUCKET) throw new Error('Media storage unavailable.');
  return env.BUCKET;
}

async function ensureHousehold() {
  await database().prepare(`CREATE TABLE IF NOT EXISTS households (
    id text PRIMARY KEY NOT NULL,
    state_json text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    updated_at text NOT NULL,
    updated_by text NOT NULL
  )`).run();
  await database().prepare(
    "INSERT OR IGNORE INTO households (id, state_json, revision, updated_at, updated_by) VALUES (?, ?, 1, ?, ?)"
  ).bind(HOUSEHOLD_ID, JSON.stringify(emptyState), new Date().toISOString(), "system").run();
}

async function readHousehold() {
  await ensureHousehold();
  return database().prepare(
    "SELECT state_json, revision, updated_at FROM households WHERE id = ?"
  ).bind(HOUSEHOLD_ID).first<{ state_json: string; revision: number; updated_at: string }>();
}

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return json({ error: "Sign in required." }, 401);
  const row = await readHousehold();
  if (!row) return json({ error: "Household unavailable." }, 500);

  const url = new URL(request.url);
  const since = Number(url.searchParams.get("since")) || 0;
  if (since && since === Number(row.revision)) {
    return json({ unchanged: true, revision: row.revision, user });
  }

  return json({
    revision: Number(row.revision),
    updatedAt: row.updated_at,
    state: JSON.parse(row.state_json),
    user,
  });
}

export async function PUT(request: Request) {
  const user = await currentUser();
  if (!user) return json({ error: "Sign in required." }, 401);
  if (!sameOrigin(request)) return json({ error: "Invalid request origin." }, 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "JSON body required." }, 415);
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_STATE_BYTES) {
    return json({ error: "Shared workspace is too large." }, 413);
  }

  let body: unknown;
  try { body = JSON.parse(text); } catch { return json({ error: "Invalid JSON." }, 400); }
  if (!body || typeof body !== "object") return json({ error: "Invalid workspace." }, 400);
  const bodyRecord = body as Record<string, unknown>;
  const baseRevision = Number(bodyRecord.baseRevision);
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) return json({ error: "Invalid revision." }, 400);

  let state;
  try { state = sanitizeSharedState(bodyRecord.state); }
  catch { return json({ error: "Invalid workspace data." }, 400); }

  await ensureHousehold();
  const stateJson = JSON.stringify(state);
  if (new TextEncoder().encode(stateJson).byteLength > MAX_STATE_BYTES) return json({ error: "Shared workspace is too large." }, 413);

  const updatedAt = new Date().toISOString();
  const result = await database().prepare(
    "UPDATE households SET state_json = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE id = ? AND revision = ?"
  ).bind(stateJson, updatedAt, user.id, HOUSEHOLD_ID, baseRevision).run();

  if (!result.meta.changes) {
    const current = await readHousehold();
    return json({
      conflict: true,
      revision: Number(current?.revision || 1),
      updatedAt: current?.updated_at,
      state: current ? JSON.parse(current.state_json) : emptyState,
    }, 409);
  }

  return json({ ok: true, revision: baseRevision + 1, updatedAt, user });
}

export async function DELETE(request: Request) {
  const user = await currentUser();
  if (!user) return json({ error: "Sign in required." }, 401);
  if (!sameOrigin(request)) return json({ error: "Invalid request origin." }, 403);
  await ensureHousehold();

  const mediaBucket = bucket();
  const prefix = "household/primary/media/";
  let cursor: string | undefined;
  let mediaCleanupComplete = false;
  for (let pageNumber = 0; pageNumber < 10_000; pageNumber += 1) {
    const media = await mediaBucket.list(cursor ? { prefix, cursor } : { prefix });
    if (media.objects.length) await mediaBucket.delete(media.objects.map((object) => object.key));
    if (!media.truncated) {
      mediaCleanupComplete = true;
      break;
    }
    if (!media.cursor || media.cursor === cursor) {
      throw new Error("Media cleanup pagination did not advance.");
    }
    cursor = media.cursor;
  }
  if (!mediaCleanupComplete) throw new Error("Media cleanup exceeded the safe pagination limit.");

  const current = await readHousehold();
  const revision = Number(current?.revision || 1) + 1;
  await database().prepare(
    "UPDATE households SET state_json = ?, revision = ?, updated_at = ?, updated_by = ? WHERE id = ?"
  ).bind(JSON.stringify(emptyState), revision, new Date().toISOString(), user.id, HOUSEHOLD_ID).run();
  return json({ ok: true, revision });
}
