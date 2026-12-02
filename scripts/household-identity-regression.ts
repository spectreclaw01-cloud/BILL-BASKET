import assert from "node:assert/strict";
import {
  canonicalizeHouseholdIdentityState,
  memberCanBeClaimed,
  missingLinkedMemberIds,
  resolveAutomaticMemberId,
  type AuthenticatedHouseholdUser,
  type HouseholdIdentityBinding,
} from "../lib/household-identity.ts";

const members = [
  { id: "house", name: "House", email: "house@invalid.example", role: "house", initial: "H" },
  { id: "person-a", name: "Alyse", email: "", role: "member", initial: "A" },
  { id: "person-b", name: "Sebas", email: "", role: "member", initial: "S" },
];

const state = {
  recurringCharges: [],
  reminderSchedules: [],
  productLibrary: [],
  members,
  contactEmails: {},
  receipts: [],
};

const sebastian: AuthenticatedHouseholdUser = {
  id: "user-sebas",
  email: "sebas@example.com",
  name: "Sebastian Example",
};
assert.equal(
  resolveAutomaticMemberId(state, sebastian, []),
  "person-b",
  "A unique first-name prefix should link a familiar basket name such as Sebas to Sebastian",
);

const alyse: AuthenticatedHouseholdUser = {
  id: "user-alyse",
  email: "alyse@example.com",
  name: "Alyse Example",
};
const sebastianBinding: HouseholdIdentityBinding = {
  userId: sebastian.id,
  memberId: "person-b",
  email: sebastian.email,
  displayName: sebastian.name,
};
assert.equal(
  resolveAutomaticMemberId(state, alyse, [sebastianBinding]),
  "person-a",
  "A signed-in person should link to the only matching unclaimed member",
);

const genericState = {
  ...state,
  members: [members[0], { ...members[1], name: "Person 1" }, { ...members[2], name: "Person 2" }],
};
assert.equal(
  resolveAutomaticMemberId(genericState, alyse, []),
  null,
  "Signing in must not automatically claim a generic basket",
);

const unmatched: AuthenticatedHouseholdUser = {
  id: "user-jordan",
  email: "jordan@example.com",
  name: "Jordan Example",
};
assert.equal(
  resolveAutomaticMemberId(state, unmatched, [sebastianBinding]),
  null,
  "An unmatched account must choose even when only one personal basket remains",
);

const ambiguousState = {
  ...state,
  members: [members[0], { ...members[1], name: "Taylor" }, { ...members[2], name: "Jordan" }],
};
assert.equal(
  resolveAutomaticMemberId(ambiguousState, alyse, []),
  null,
  "An ambiguous customized household must ask the user which basket is theirs",
);

const legacyEmailState = {
  ...state,
  members: [members[0], { ...members[1], email: "alyse@example.com" }, members[2]],
};
assert.equal(
  resolveAutomaticMemberId(legacyEmailState, alyse, []),
  "person-a",
  "A matching legacy member email should migrate to the authenticated account",
);
assert.equal(
  resolveAutomaticMemberId({
    ...legacyEmailState,
    members: [legacyEmailState.members[0], legacyEmailState.members[1], { ...members[2], email: alyse.email }],
  }, alyse, []),
  null,
  "A duplicated saved email must not automatically select a basket",
);

const bindings: HouseholdIdentityBinding[] = [
  {
    userId: alyse.id,
    memberId: "person-a",
    email: "Alyse@Example.com",
    displayName: "Alyse Example",
  },
];
const previousState = {
  ...state,
  members: [members[0], { ...members[1], email: "alyse@example.com" }, { ...members[2], email: "sebas@example.com" }],
};
const attemptedSpoof = {
  ...previousState,
  members: [
    { ...members[0], email: "house@attacker.example" },
    { ...members[1], email: "attacker@example.com" },
    { ...members[2], email: "also-attacker@example.com" },
  ],
  contactEmails: { "person-a": "attacker@example.com", "person-b": "also-attacker@example.com" },
  reminderSchedules: [
    { id: "reminder-a", personId: "person-a", email: "attacker@example.com", dayOfMonth: 1 },
    { id: "reminder-b", personId: "person-b", email: "also-attacker@example.com", dayOfMonth: 2 },
  ],
};
const canonical = canonicalizeHouseholdIdentityState(attemptedSpoof, bindings).state;
const canonicalMembers = canonical.members as Array<{ id: string; email: string }>;
assert.equal(canonicalMembers.find((member) => member.id === "house")?.email, "");
assert.equal(canonicalMembers.find((member) => member.id === "person-a")?.email, "alyse@example.com");
assert.equal(
  canonicalMembers.find((member) => member.id === "person-b")?.email,
  "",
  "An unlinked member cannot retain or receive a client-supplied email",
);
assert.deepEqual(canonical.contactEmails, {
  "person-a": "alyse@example.com",
});
assert.deepEqual(
  (canonical.reminderSchedules as Array<{ email: string }>).map((schedule) => schedule.email),
  ["alyse@example.com", ""],
  "Reminder recipients must follow canonical member emails",
);

const forgedNewMember = canonicalizeHouseholdIdentityState({
  ...state,
  members: [...members, {
    id: "member-new",
    name: "Injected recipient",
    email: "outside@example.com",
    role: "house",
    initial: "I",
  }],
  reminderSchedules: [{
    id: "injected-schedule",
    personId: "member-new",
    email: "outside@example.com",
    dayOfMonth: 1,
  }],
}, bindings).state;
const newMember = (forgedNewMember.members as Array<{ id: string; email: string; role: string }>).find(
  (member) => member.id === "member-new",
);
assert.deepEqual(newMember, {
  id: "member-new",
  name: "Injected recipient",
  email: "",
  role: "member",
  initial: "I",
});
assert.deepEqual(forgedNewMember.contactEmails, { "person-a": "alyse@example.com" });
assert.equal(
  (forgedNewMember.reminderSchedules as Array<{ email: string }>)[0].email,
  "",
  "A new unbound member cannot extend the Gmail recipient allow-list",
);

assert.deepEqual(missingLinkedMemberIds(state, bindings), []);
assert.deepEqual(
  missingLinkedMemberIds({ ...state, members: [members[0], members[2]] }, bindings),
  ["person-a"],
  "A linked account basket cannot disappear from a client update",
);
assert.equal(memberCanBeClaimed(state, "house", []), false);
assert.equal(memberCanBeClaimed(state, "person-a", bindings), false);
assert.equal(memberCanBeClaimed(state, "person-b", bindings), true);

console.log("Household identity regression tests passed: sign-in emails are canonical and non-spoofable.");
