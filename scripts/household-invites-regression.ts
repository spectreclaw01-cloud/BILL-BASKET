import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as invites from "../lib/household-identity.ts";

assert.equal(typeof Reflect.get(invites, "createHouseholdInvite"), "function", "Owners need a way to issue an invite");
assert.equal(typeof Reflect.get(invites, "redeemHouseholdInvite"), "function", "Invited accounts need a way to join once");

const { createHouseholdInvite, redeemHouseholdInvite, findHouseholdAccess } = invites;
const sql = new DatabaseSync(":memory:");
const migrations = new URL("../drizzle/", import.meta.url);
for (const file of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
  sql.exec(readFileSync(new URL(file, migrations), "utf8"));
}

function prepare(query: string) {
  const statement = sql.prepare(query);
  return {
    bind: (...values: string[]) => ({
      first: async () => statement.get(...values) ?? null,
      run: () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
    }),
  };
}
const db = {
  prepare,
  batch: async (statements: Array<ReturnType<ReturnType<typeof prepare>["bind"]>>) => {
    sql.exec("BEGIN");
    try {
      const results = statements.map((statement) => statement.run());
      sql.exec("COMMIT");
      return results;
    } catch (error) {
      sql.exec("ROLLBACK");
      throw error;
    }
  },
} as unknown as D1Database;
const owner = { id: "owner", email: "owner@example.com", name: "Owner" };
const guest = { id: "guest", email: "guest@example.com", name: "Guest" };
const outsider = { id: "outsider", email: "outsider@example.com", name: "Outsider" };
const now = "2026-12-01T20:00:00.000Z";
const members = [{ id: "house", role: "house" }, { id: "person-a", role: "member" }, { id: "person-b", role: "member" }];
sql.prepare("INSERT INTO google_household_owner VALUES (?, ?)").run("primary", owner.id);
sql.prepare("INSERT INTO households VALUES ('primary', ?, 1, ?, 'seed')").run(JSON.stringify({ members }), now);

assert.equal((await findHouseholdAccess(db, owner.id))?.role, "owner");
assert.equal(await findHouseholdAccess(db, guest.id), null);
assert.equal(await createHouseholdInvite(db, "primary", guest.id, "person-a", guest.email, now), null);
assert.equal(await createHouseholdInvite(db, "primary", owner.id, "house", guest.email, now), null);

const code = await createHouseholdInvite(db, "primary", owner.id, "person-a", guest.email, now);
assert.ok(code);
assert.match(code, /^[a-f0-9]{32}$/u);
assert.ok(!JSON.stringify(sql.prepare("SELECT * FROM household_invites").all()).includes(code));
assert.equal(await redeemHouseholdInvite(db, outsider, code, now), false);
assert.equal(await findHouseholdAccess(db, outsider.id), null);
assert.equal(await redeemHouseholdInvite(db, guest, code, now), true);
assert.deepEqual(await findHouseholdAccess(db, guest.id), { householdId: "primary", role: "member" });
assert.equal(sql.prepare("SELECT revision FROM households WHERE id = 'primary'").get()?.revision, 2);

assert.deepEqual({ ...sql.prepare("SELECT member_id, email FROM household_identity_bindings WHERE user_id = ?").get(guest.id) }, {
  member_id: "person-a", email: "guest@example.com",
});
assert.equal(await redeemHouseholdInvite(db, { ...guest, id: "other-id" }, code, now), false);
assert.equal(sql.prepare("SELECT redeemed_at FROM household_invites WHERE member_id = 'person-a'").get()?.redeemed_at, now);
assert.equal(await createHouseholdInvite(db, "primary", owner.id, "person-a", outsider.email, now), null);

const oldCode = await createHouseholdInvite(db, "primary", owner.id, "person-b", outsider.email, now);
const newCode = await createHouseholdInvite(db, "primary", owner.id, "person-b", outsider.email, now);
assert.ok(oldCode && newCode && oldCode !== newCode);
assert.equal(await redeemHouseholdInvite(db, outsider, oldCode, now), false);
assert.equal(await redeemHouseholdInvite(db, outsider, newCode, "2026-12-03T20:00:00.000Z"), false);
assert.equal(await findHouseholdAccess(db, outsider.id), null);
sql.close();
console.log("Household invitation regression tests passed.");
