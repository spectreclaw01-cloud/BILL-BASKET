import assert from "node:assert/strict";
import {
  base64UrlDecode,
  buildRawMessage,
  createOAuthState,
  decryptRefreshToken,
  encryptRefreshToken,
  verifyOAuthState,
} from "../lib/gmail.ts";
import {
  allowedRecipientEmails,
  dueReminderSchedules,
  normalizedEmail,
  pendingBalanceFor,
  reminderDraft,
} from "../lib/reminder-engine.ts";

const secret = "test-only-secret-that-is-long-enough-for-regression";
const now = Date.UTC(2026, 11, 1, 18, 0, 0);
const oauthState = await createOAuthState(secret, {
  userId: "user-1",
  returnTo: "/",
  nonce: "nonce-1",
  exp: now + 5 * 60 * 1000,
});
assert.equal((await verifyOAuthState(secret, oauthState, now))?.userId, "user-1");
assert.equal(await verifyOAuthState(secret, `${oauthState}x`, now), null);
assert.equal(await verifyOAuthState(secret, oauthState, now + 6 * 60 * 1000), null);

const encrypted = await encryptRefreshToken("refresh-token-value", secret, "primary:user-1");
assert.notEqual(encrypted.ciphertext, "refresh-token-value");
assert.equal(
  await decryptRefreshToken(encrypted.ciphertext, encrypted.iv, secret, "primary:user-1"),
  "refresh-token-value",
);
await assert.rejects(() => decryptRefreshToken(encrypted.ciphertext, encrypted.iv, secret, "primary:other"));

const raw = buildRawMessage({
  fromEmail: "sender@example.com",
  toEmail: "recipient@example.com\r\nBcc: attacker@example.com",
  subject: "Monthly reminder\r\nBcc: attacker@example.com",
  message: "Hello household",
});
const mime = new TextDecoder().decode(base64UrlDecode(raw));
assert.match(mime, /^From: Bill Basket <sender@example\.com>\r\nTo: recipient@example\.com Bcc: attacker@example\.com\r\n/u);
assert.equal((mime.match(/\r\nBcc:/gu) || []).length, 0, "Header injection must not create a Bcc header");

assert.equal(normalizedEmail(" Roomie+Bills@Example.COM "), "roomie+bills@example.com");
assert.equal(normalizedEmail("missing-domain@example"), "");
assert.equal(normalizedEmail("double..dot@example.com"), "");
assert.equal(normalizedEmail(`a${".a".repeat(20_000)}@example.com`), "", "Oversized input must fail before parsing");

const state = {
  members: [
    { id: "house", name: "House", email: "house-should-not-send@example.com", role: "house" },
    { id: "person-a", name: "Roomie", email: "roomie@example.com", role: "member" },
  ],
  contactEmails: { "person-a": "stale-contact@example.com" },
  receipts: [
    {
      status: "complete",
      merchant: "Sprouts",
      date: "2026-11-24",
      total: 10.8,
      items: [{ name: "Beans", price: 10, assignedTo: "person-a" }],
      paymentStatus: { "person-a": "pending" },
    },
    {
      status: "review",
      merchant: "Unconfirmed receipt",
      date: "2026-11-30",
      total: 999,
      items: [{ name: "Unknown", price: 999, assignedTo: "person-a" }],
      paymentStatus: { "person-a": "pending" },
    },
  ],
  recurringCharges: [
    {
      id: "rent",
      name: "Parking",
      amount: 25,
      basketId: "person-a",
      firstDueDate: "2026-12-01",
      frequency: "monthly",
      paidDates: [],
      active: true,
    },
  ],
  reminderSchedules: [
    {
      id: "schedule-a",
      personId: "person-a",
      email: "stale-schedule@example.com",
      dayOfMonth: 1,
      active: true,
    },
    {
      id: "duplicate-schedule-a",
      personId: "person-a",
      email: "attacker@example.com",
      dayOfMonth: 1,
      active: true,
    },
    {
      id: "house-schedule",
      personId: "house",
      email: "house-should-not-send@example.com",
      dayOfMonth: 1,
      active: true,
    },
  ],
};

const pending = pendingBalanceFor(state, "person-a", "2026-12-01");
assert.equal(pending.receipts, 1, "Only finalized receipts may enter automatic reminders");
assert.equal(pending.recurring, 1);
assert.equal(pending.total, 35.8);
const due = dueReminderSchedules(state, new Date(now));
assert.equal(due.length, 1, "Only one automatic delivery is allowed per person each month");
assert.equal(due[0].email, "roomie@example.com", "Automatic delivery must use the current member email");
assert.equal(due[0].deliveryId, "member:person-a", "Delivery identity must not depend on a user-controlled schedule ID");
assert.equal(due[0].scheduleId, "schedule-a");
assert.deepEqual([...allowedRecipientEmails(state)], ["roomie@example.com"]);
const draft = reminderDraft({ state, personId: "person-a", monthKey: "2026-12-01", appUrl: "https://example.com" });
assert.match(draft.subject, /\$35\.80 pending/u);
assert.doesNotMatch(draft.message, /Unconfirmed receipt/u, "Unfinalized receipt data must stay out of reminders");

console.log("Gmail and automatic reminder regression tests passed.");
