import { env } from "cloudflare:workers";
import { z } from "zod";
import { getHouseholdUser } from "../../account-auth";
import {
  canonicalizeHouseholdIdentityState,
  memberCanBeClaimed,
  missingLinkedMemberIds,
  resolveAutomaticMemberId,
  type AuthenticatedHouseholdUser,
  type HouseholdIdentityBinding,
  type HouseholdAccess,
} from "../../../lib/household-identity";

export const dynamic = "force-dynamic";

const MAX_STATE_BYTES = 1_500_000;
const RECEIPT_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/u;
const RECEIPT_IMAGE_KEY_PATTERN = /^image-[A-Za-z0-9-]{8,100}$/u;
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

type SharedState = z.infer<typeof sharedStateSchema>;
type User = AuthenticatedHouseholdUser & HouseholdAccess;
type HouseholdRow = {
  state_json: string;
  revision: number;
  updated_at: string;
};
type IdentityRow = {
  user_id: string;
  member_id: string;
  email: string;
  display_name: string;
};

async function currentUser(): Promise<User | null> {
  const user = await getHouseholdUser();
  if (!user) return null;
  return {
    ...user,
    email: user.email.trim().toLowerCase().slice(0, 160),
    name: user.name.replace(/[\u0000-\u001f\u007f]/gu, " ").trim().slice(0, 160) || user.email,
  };
}

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function sameOrigin(request: Request): boolean {
  return request.headers.get("origin") === new URL(request.url).origin;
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

async function ensureHousehold(householdId: string) {
  await database().prepare(
    "INSERT OR IGNORE INTO households (id, state_json, revision, updated_at, updated_by) VALUES (?, ?, 1, ?, ?)"
  ).bind(householdId, JSON.stringify(emptyState), new Date().toISOString(), "system").run();
}

async function readHousehold(householdId: string): Promise<HouseholdRow | null> {
  await ensureHousehold(householdId);
  return database().prepare(
    "SELECT state_json, revision, updated_at FROM households WHERE id = ?"
  ).bind(householdId).first<HouseholdRow>();
}

function bindingFromRow(row: IdentityRow): HouseholdIdentityBinding {
  return {
    userId: row.user_id,
    memberId: row.member_id,
    email: row.email,
    displayName: row.display_name,
  };
}

async function readIdentityBindings(householdId: string): Promise<HouseholdIdentityBinding[]> {
  await ensureHousehold(householdId);
  const result = await database().prepare(
    "SELECT user_id, member_id, email, display_name FROM household_identity_bindings WHERE household_id = ? ORDER BY joined_at, user_id",
  ).bind(householdId).all<IdentityRow>();
  return (result.results || []).map(bindingFromRow);
}

async function readUserBinding(user: User): Promise<HouseholdIdentityBinding | null> {
  const row = await database().prepare(
    "SELECT user_id, member_id, email, display_name FROM household_identity_bindings WHERE household_id = ? AND user_id = ?",
  ).bind(user.householdId, user.id).first<IdentityRow>();
  return row ? bindingFromRow(row) : null;
}

async function refreshBindingIdentity(user: User, binding: HouseholdIdentityBinding): Promise<HouseholdIdentityBinding> {
  if (binding.email === user.email && binding.displayName === user.name) return binding;
  await database().prepare(`UPDATE household_identity_bindings
    SET email = ?, display_name = ?, updated_at = ?
    WHERE household_id = ? AND user_id = ?`).bind(
      user.email,
      user.name,
      new Date().toISOString(),
      user.householdId,
      user.id,
    ).run();
  return { ...binding, email: user.email, displayName: user.name };
}

async function ensureUserBinding(
  user: User,
  state: SharedState,
  requestedMemberId?: string,
): Promise<HouseholdIdentityBinding | null> {
  const existing = await readUserBinding(user);
  if (existing) return refreshBindingIdentity(user, existing);
  if (user.role !== "owner") return null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const bindings = await readIdentityBindings(user.householdId);
    const memberId = requestedMemberId || resolveAutomaticMemberId(state, user, bindings);
    if (!memberId || !memberCanBeClaimed(state, memberId, bindings)) return null;
    const now = new Date().toISOString();
    await database().prepare(`INSERT OR IGNORE INTO household_identity_bindings (
      household_id, user_id, member_id, email, display_name, joined_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(
      user.householdId,
      user.id,
      memberId,
      user.email,
      user.name,
      now,
      now,
    ).run();
    const created = await readUserBinding(user);
    if (created) return created;
    if (requestedMemberId) return null;
  }
  return null;
}

function storedState(row: HouseholdRow): SharedState {
  return sanitizeSharedState(JSON.parse(row.state_json));
}

function canonicalState(
  state: SharedState,
  bindings: HouseholdIdentityBinding[],
): { state: SharedState; changed: boolean } {
  const canonical = canonicalizeHouseholdIdentityState(state, bindings);
  const validated = sanitizeSharedState(canonical.state);
  return { state: validated, changed: JSON.stringify(validated) !== JSON.stringify(state) };
}

type CanonicalHousehold = {
  state: SharedState;
  revision: number;
  updatedAt: string;
  binding: HouseholdIdentityBinding | null;
  bindings: HouseholdIdentityBinding[];
};

async function readCanonicalHousehold(user: User): Promise<CanonicalHousehold> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const row = await readHousehold(user.householdId);
    if (!row) throw new Error("Household unavailable.");
    const state = storedState(row);
    await ensureUserBinding(user, state);
    const bindings = await readIdentityBindings(user.householdId);
    const binding = bindings.find((entry) => entry.userId === user.id) || null;
    const canonical = canonicalState(state, bindings);
    if (!canonical.changed) {
      return {
        state: canonical.state,
        revision: Number(row.revision),
        updatedAt: row.updated_at,
        binding,
        bindings,
      };
    }

    const updatedAt = new Date().toISOString();
    const result = await database().prepare(`UPDATE households
      SET state_json = ?, revision = revision + 1, updated_at = ?, updated_by = ?
      WHERE id = ? AND revision = ?`).bind(
        JSON.stringify(canonical.state),
        updatedAt,
        user.id,
        user.householdId,
        row.revision,
      ).run();
    if (result.meta.changes) {
      return {
        state: canonical.state,
        revision: Number(row.revision) + 1,
        updatedAt,
        binding,
        bindings,
      };
    }
  }
  throw new Error("Household changed too quickly. Try again.");
}

function publicUser(
  user: User,
  binding: HouseholdIdentityBinding | null,
  bindings: HouseholdIdentityBinding[],
) {
  return {
    email: user.email,
    name: user.name,
    memberId: binding?.memberId || null,
    linkedMemberIds: bindings.map((entry) => entry.memberId),
  };
}

function conflictPayload(household: CanonicalHousehold, user: User) {
  return {
    conflict: true,
    revision: household.revision,
    updatedAt: household.updatedAt,
    state: household.state,
    user: publicUser(user, household.binding, household.bindings),
  };
}

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return json({ error: "Sign in required." }, 401);
  const household = await readCanonicalHousehold(user);
  const responseUser = publicUser(user, household.binding, household.bindings);

  const url = new URL(request.url);
  const since = Number(url.searchParams.get("since")) || 0;
  if (since && since === household.revision) {
    return json({ unchanged: true, revision: household.revision, user: responseUser });
  }

  return json({
    revision: household.revision,
    updatedAt: household.updatedAt,
    state: household.state,
    user: responseUser,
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

  let requestedState: SharedState;
  try { requestedState = sanitizeSharedState(bodyRecord.state); }
  catch { return json({ error: "Invalid workspace data." }, 400); }

  const memberIds = requestedState.members.map((member) => member.id);
  if (memberIds[0] !== "house" || new Set(memberIds).size !== memberIds.length) {
    return json({ error: "Keep the shared House basket and use a unique ID for every basket." }, 400);
  }

  const current = await readCanonicalHousehold(user);
  if (baseRevision !== current.revision) return json(conflictPayload(current, user), 409);
  if (missingLinkedMemberIds(requestedState, current.bindings).length) {
    return json({ error: "A person linked to a signed-in account cannot be removed." }, 400);
  }
  const state = canonicalState(requestedState, current.bindings).state;
  const stateJson = JSON.stringify(state);
  if (new TextEncoder().encode(stateJson).byteLength > MAX_STATE_BYTES) return json({ error: "Shared workspace is too large." }, 413);

  const updatedAt = new Date().toISOString();
  const result = await database().prepare(
    "UPDATE households SET state_json = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE id = ? AND revision = ?"
  ).bind(stateJson, updatedAt, user.id, user.householdId, baseRevision).run();

  if (!result.meta.changes) {
    const latest = await readCanonicalHousehold(user);
    return json(conflictPayload(latest, user), 409);
  }

  return json({
    ok: true,
    revision: baseRevision + 1,
    updatedAt,
    user: publicUser(user, current.binding, current.bindings),
  });
}

const claimSchema = z.object({
  memberId: z.string().min(1).max(64),
}).strict();

export async function PATCH(request: Request) {
  const user = await currentUser();
  if (!user) return json({ error: "Sign in required." }, 401);
  if (user.role !== "owner") return json({ error: "Only the owner can choose a basket without an invite." }, 403);
  if (!sameOrigin(request)) return json({ error: "Invalid request origin." }, 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "JSON body required." }, 415);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > 1_024) return json({ error: "Request is too large." }, 413);
  let body: z.infer<typeof claimSchema>;
  try { body = claimSchema.parse(JSON.parse(text)); }
  catch { return json({ error: "Choose a valid household member." }, 400); }

  const current = await readCanonicalHousehold(user);
  if (current.binding) {
    if (current.binding.memberId === body.memberId) {
      return json({
        ok: true,
        revision: current.revision,
        updatedAt: current.updatedAt,
        state: current.state,
        user: publicUser(user, current.binding, current.bindings),
      });
    }
    return json({ error: "This account is already linked to another basket." }, 409);
  }
  if (!memberCanBeClaimed(current.state, body.memberId, current.bindings)) {
    return json({ error: "That basket is already linked or cannot be claimed." }, 409);
  }
  const binding = await ensureUserBinding(user, current.state, body.memberId);
  if (!binding) return json({ error: "That basket was claimed by another account." }, 409);
  const linked = await readCanonicalHousehold(user);
  return json({
    ok: true,
    revision: linked.revision,
    updatedAt: linked.updatedAt,
    state: linked.state,
    user: publicUser(user, linked.binding, linked.bindings),
  });
}

export async function DELETE(request: Request) {
  const user = await currentUser();
  if (!user) return json({ error: "Sign in required." }, 401);
  if (!sameOrigin(request)) return json({ error: "Invalid request origin." }, 403);
  const query = new URL(request.url).searchParams;
  if (query.size) {
    const receiptId = query.get("receiptId") || "";
    const revision = Number(query.get("revision"));
    if (query.size !== 2 || !RECEIPT_ID_PATTERN.test(receiptId) || !Number.isSafeInteger(revision) || revision < 1) {
      return json({ error: "Choose a valid receipt from the synced workspace." }, 400);
    }
    return deleteReceipt(user, receiptId, revision);
  }
  if (user.role !== "owner") return json({ error: "Only the household owner can clear the workspace." }, 403);
  const current = await readCanonicalHousehold(user);

  const mediaBucket = bucket();
  const prefix = `household/${user.householdId}/media/`;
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

  const resetBase = sanitizeSharedState({
    ...emptyState,
    members: current.state.members,
  });
  const resetState = canonicalState(resetBase, current.bindings).state;
  const revision = current.revision + 1;
  const updatedAt = new Date().toISOString();
  await database().prepare(
    "UPDATE households SET state_json = ?, revision = ?, updated_at = ?, updated_by = ? WHERE id = ?"
  ).bind(JSON.stringify(resetState), revision, updatedAt, user.id, user.householdId).run();
  return json({
    ok: true,
    revision,
    updatedAt,
    state: resetState,
    user: publicUser(user, current.binding, current.bindings),
  });
}

async function deleteReceipt(user: User, receiptId: string, revision: number) {
  const current = await readCanonicalHousehold(user);
  const responseUser = publicUser(user, current.binding, current.bindings);
  const receipt = current.state.receipts.find((entry) => entry.id === receiptId);
  if (!receipt) {
    return json({ ok: true, revision: current.revision, state: current.state, user: responseUser });
  }
  if (revision !== current.revision) return json(conflictPayload(current, user), 409);

  const receipts = current.state.receipts.filter((entry) => entry.id !== receiptId);
  const state = { ...current.state, receipts };
  const updatedAt = new Date().toISOString();
  const result = await database().prepare(
    "UPDATE households SET state_json = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE id = ? AND revision = ?"
  ).bind(JSON.stringify(state), updatedAt, user.id, user.householdId, revision).run();
  if (!result.meta.changes) return json(conflictPayload(await readCanonicalHousehold(user), user), 409);

  let photoRemoved = true;
  const imageKey = typeof receipt.imageKey === "string" ? receipt.imageKey : "";
  if (RECEIPT_IMAGE_KEY_PATTERN.test(imageKey) && !receipts.some((entry) => entry.imageKey === imageKey)) {
    try {
      await bucket().delete(`household/${user.householdId}/media/${imageKey}`);
    } catch {
      photoRemoved = false;
    }
  }
  return json({ ok: true, revision: revision + 1, state, user: responseUser, photoRemoved });
}
