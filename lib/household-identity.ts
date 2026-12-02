import { normalizedEmail } from "./reminder-engine.ts";

export const ORIGINAL_HOUSEHOLD_ID = "primary";
const INVITE_DURATION_MS = 48 * 60 * 60 * 1000;

export type HouseholdAccess = { householdId: string; role: "owner" | "member" };

export async function findHouseholdAccess(db: D1Database, accountId: string): Promise<HouseholdAccess | null> {
  const row = await db.prepare(`
    SELECT household_id, 'owner' AS role FROM google_household_owner WHERE account_id = ?
    UNION ALL
    SELECT binding.household_id, 'member' AS role FROM household_identity_bindings AS binding
    JOIN google_household_owner AS owner ON owner.household_id = binding.household_id
    WHERE binding.user_id = ? AND binding.member_id <> 'house'
    ORDER BY role DESC
    LIMIT 1
  `).bind(accountId, accountId).first<{ household_id: string; role: HouseholdAccess["role"] }>();
  return row ? { householdId: row.household_id, role: row.role } : null;
}

export async function createPersonalHousehold(db: D1Database, accountId: string): Promise<void> {
  await db.prepare(`INSERT INTO google_household_owner (household_id, account_id)
    SELECT ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM google_household_owner WHERE account_id = ?)
      AND NOT EXISTS (SELECT 1 FROM household_identity_bindings WHERE user_id = ?)`)
    .bind(crypto.randomUUID(), accountId, accountId, accountId).run();
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function inviteCodeHash(code: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code))));
}

// The basket must still exist and be unlinked when either statement runs.
const AVAILABLE_BASKET = `EXISTS (
  SELECT 1 FROM json_each(h.state_json, '$.members') AS member
  WHERE json_extract(member.value, '$.id') = target.member_id
    AND json_extract(member.value, '$.role') <> 'house'
) AND target.member_id <> 'house' AND NOT EXISTS (
  SELECT 1 FROM household_identity_bindings AS linked
  WHERE linked.household_id = h.id AND linked.member_id = target.member_id
)`;

export async function createHouseholdInvite(
  db: D1Database,
  householdId: string,
  ownerId: string,
  memberId: string,
  inviteEmail: string,
  now = new Date().toISOString(),
): Promise<string | null> {
  const email = normalizedEmail(inviteEmail);
  if (!ownerId || !email || email.length > 160 || !memberId || memberId.length > 64) return null;

  const code = hex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await inviteCodeHash(code);
  const expiresAt = new Date(Date.parse(now) + INVITE_DURATION_MS).toISOString();
  const inserted = await db.prepare(`INSERT INTO household_invites
    (household_id, member_id, invite_email, code_hash, expires_at, redeemed_at)
    SELECT h.id, target.member_id, ?, ?, ?, NULL
    FROM households AS h CROSS JOIN (SELECT ? AS member_id) AS target
    WHERE h.id = ? AND EXISTS (SELECT 1 FROM google_household_owner WHERE household_id = h.id AND account_id = ?)
      AND ${AVAILABLE_BASKET}
    ON CONFLICT (household_id, member_id) DO UPDATE SET
      invite_email = excluded.invite_email, code_hash = excluded.code_hash,
      expires_at = excluded.expires_at, redeemed_at = NULL`)
    .bind(email, hash, expiresAt, memberId, householdId, ownerId).run();
  return inserted.meta.changes ? code : null;
}

export async function findActiveInviteCode(
  db: D1Database,
  householdId: string,
  memberId: string,
  email: string,
  code: string,
  now = new Date().toISOString(),
): Promise<string | null> {
  const row = await db.prepare(`SELECT 1 FROM household_invites AS target
    JOIN households AS h ON h.id = target.household_id
    WHERE h.id = ? AND target.member_id = ? AND target.invite_email = ? AND target.code_hash = ?
      AND target.redeemed_at IS NULL AND target.expires_at > ? AND ${AVAILABLE_BASKET}`)
    .bind(householdId, memberId, email, await inviteCodeHash(code), now).first();
  return row ? code : null;
}

export async function redeemHouseholdInvite(
  db: D1Database,
  user: AuthenticatedHouseholdUser,
  rawCode: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const code = rawCode.trim().toLowerCase().replaceAll("-", "");
  const email = normalizedEmail(user.email);
  if (!/^[a-f0-9]{32}$/u.test(code) || !email || email.length > 160 || !user.id) return false;
  const hash = await inviteCodeHash(code);
  const [binding] = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO household_identity_bindings
      (household_id, user_id, member_id, email, display_name, joined_at, updated_at)
      SELECT h.id, ?, target.member_id, ?, ?, ?, ? FROM household_invites AS target
      JOIN households AS h ON h.id = target.household_id
      WHERE target.code_hash = ? AND target.invite_email = ?
        AND target.redeemed_at IS NULL AND target.expires_at > ?
        AND EXISTS (SELECT 1 FROM google_household_owner WHERE household_id = h.id)
        AND NOT EXISTS (SELECT 1 FROM google_household_owner WHERE account_id = ?)
        AND NOT EXISTS (SELECT 1 FROM household_identity_bindings WHERE user_id = ?)
        AND ${AVAILABLE_BASKET}`)
      .bind(user.id, email, user.name.slice(0, 160), now, now, hash, email, now, user.id, user.id),
    db.prepare(`UPDATE household_invites SET redeemed_at = ?
      WHERE code_hash = ? AND redeemed_at IS NULL AND changes() = 1`)
      .bind(now, hash),
    db.prepare(`UPDATE households SET revision = revision + 1, updated_at = ?, updated_by = ?
      WHERE id = (SELECT household_id FROM household_invites WHERE code_hash = ?) AND changes() = 1`)
      .bind(now, user.id, hash),
  ]);
  return Boolean(binding.meta.changes);
}

export type AuthenticatedHouseholdUser = {
  id: string;
  email: string;
  name: string;
};

export type HouseholdIdentityBinding = {
  userId: string;
  memberId: string;
  email: string;
  displayName: string;
};

type HouseholdMember = Record<string, unknown> & {
  id?: unknown;
  name?: unknown;
  email?: unknown;
  role?: unknown;
};

type HouseholdState = Record<string, unknown> & {
  members?: unknown;
  contactEmails?: unknown;
  reminderSchedules?: unknown;
};

function cleanText(value: unknown, maxLength: number): string {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]/gu, " ")
    .trim()
    .slice(0, maxLength);
}

function normalizedName(value: unknown): string {
  return cleanText(value, 160)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
}

function isHouseMember(member: HouseholdMember): boolean {
  return String(member.id || "") === "house" || String(member.role || "") === "house";
}

function isGenericMemberName(value: unknown): boolean {
  return /^(?:person|member|roommate)\s*(?:[a-z]|\d+)?$/iu.test(cleanText(value, 64));
}

function identityNameCandidates(user: AuthenticatedHouseholdUser): string[] {
  const localPart = user.email.split("@", 1)[0].replace(/[._+-]+/gu, " ");
  const fullName = normalizedName(user.name);
  const candidates = [fullName, normalizedName(localPart)];
  if (fullName) candidates.push(...fullName.split(" "));
  return [...new Set(candidates.filter(Boolean))];
}

function nameMatchesIdentity(memberName: unknown, user: AuthenticatedHouseholdUser): boolean {
  const member = normalizedName(memberName);
  if (!member || isGenericMemberName(memberName)) return false;
  return identityNameCandidates(user).some((candidate) => {
    if (candidate === member) return true;
    if (candidate.includes(" ")) return false;
    return candidate.length >= 4
      && member.length >= 4
      && (candidate.startsWith(member) || member.startsWith(candidate));
  });
}

function memberRecords(state: HouseholdState): HouseholdMember[] {
  return Array.isArray(state.members)
    ? state.members.filter((member): member is HouseholdMember => Boolean(member && typeof member === "object"))
    : [];
}

export function resolveAutomaticMemberId(
  state: HouseholdState,
  user: AuthenticatedHouseholdUser,
  bindings: HouseholdIdentityBinding[],
): string | null {
  const boundMemberIds = new Set(bindings.map((binding) => binding.memberId));
  const eligible = memberRecords(state).filter((member) => {
    const memberId = cleanText(member.id, 80);
    return memberId && !isHouseMember(member) && !boundMemberIds.has(memberId);
  });
  if (!eligible.length) return null;

  const email = normalizedEmail(user.email);
  const emailMatches = email
    ? eligible.filter((member) => normalizedEmail(member.email) === email)
    : [];
  if (emailMatches.length > 1) return null;
  if (emailMatches.length === 1) return cleanText(emailMatches[0].id, 80);

  const nameMatches = eligible.filter((member) => nameMatchesIdentity(member.name, user));
  return nameMatches.length === 1 ? cleanText(nameMatches[0].id, 80) : null;
}

function preferredAccountName(userName: unknown, email: string): string {
  const cleaned = cleanText(userName, 64);
  if (cleaned && normalizedName(cleaned) !== normalizedName(email)) return cleaned;
  const localPart = email.split("@", 1)[0].replace(/[._+-]+/gu, " ").trim();
  return localPart
    .split(/\s+/u)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ")
    .slice(0, 64) || "Household member";
}

export function canonicalizeHouseholdIdentityState(
  rawState: HouseholdState,
  bindings: HouseholdIdentityBinding[],
): { state: HouseholdState; changed: boolean } {
  const original = JSON.stringify(rawState);
  const bindingByMember = new Map(
    bindings.map((binding) => [binding.memberId, {
      ...binding,
      email: normalizedEmail(binding.email),
      displayName: cleanText(binding.displayName, 64),
    }]),
  );

  const members = memberRecords(rawState).map((member) => {
    const output = { ...member };
    const memberId = cleanText(output.id, 80);
    if (memberId === "house") {
      output.role = "house";
      output.email = "";
      return output;
    }

    output.role = "member";
    const binding = bindingByMember.get(memberId);
    if (binding?.email) {
      output.email = binding.email;
      if (isGenericMemberName(output.name)) {
        output.name = preferredAccountName(binding.displayName, binding.email);
        output.initial = String(output.name).charAt(0).toUpperCase();
      }
      return output;
    }

    output.email = "";
    return output;
  });

  const memberEmailById = new Map(
    members.map((member) => [cleanText(member.id, 80), normalizedEmail(member.email)]),
  );
  const contactEmails = Object.fromEntries(
    [...memberEmailById.entries()].filter(([memberId, email]) => memberId !== "house" && email),
  );
  const reminderSchedules = Array.isArray(rawState.reminderSchedules)
    ? rawState.reminderSchedules.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const schedule = { ...(entry as Record<string, unknown>) };
      schedule.email = memberEmailById.get(cleanText(schedule.personId, 80)) || "";
      return schedule;
    })
    : [];

  const state: HouseholdState = {
    ...rawState,
    members,
    contactEmails,
    reminderSchedules,
  };
  return { state, changed: JSON.stringify(state) !== original };
}

export function missingLinkedMemberIds(
  state: HouseholdState,
  bindings: HouseholdIdentityBinding[],
): string[] {
  const memberIds = new Set(memberRecords(state).map((member) => cleanText(member.id, 80)));
  return bindings
    .map((binding) => binding.memberId)
    .filter((memberId) => !memberIds.has(memberId));
}

export function memberCanBeClaimed(
  state: HouseholdState,
  memberId: string,
  bindings: HouseholdIdentityBinding[],
): boolean {
  const member = memberRecords(state).find((entry) => cleanText(entry.id, 80) === memberId);
  return Boolean(member && !isHouseMember(member) && !bindings.some((binding) => binding.memberId === memberId));
}
