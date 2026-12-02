export const HOUSEHOLD_TIME_ZONE = "America/Los_Angeles";

type HouseholdMember = { id?: unknown; name?: unknown; email?: unknown; role?: unknown };
type ReceiptItem = { price?: unknown; assignedTo?: unknown };
type Receipt = {
  status?: unknown;
  merchant?: unknown;
  date?: unknown;
  total?: unknown;
  items?: unknown;
  paymentStatus?: unknown;
};
type RecurringCharge = {
  id?: unknown;
  name?: unknown;
  amount?: unknown;
  basketId?: unknown;
  firstDueDate?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  frequency?: unknown;
  paidDates?: unknown;
  active?: unknown;
};
export type ReminderSchedule = {
  id?: unknown;
  personId?: unknown;
  email?: unknown;
  dayOfMonth?: unknown;
  active?: unknown;
  lastSentMonth?: unknown;
};
export type HouseholdState = {
  receipts?: unknown;
  recurringCharges?: unknown;
  reminderSchedules?: unknown;
  members?: unknown;
  contactEmails?: unknown;
};

export type PendingBalance = {
  receipts: number;
  recurring: number;
  total: number;
  lines: string[];
};

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function validIsoDate(value: unknown): string {
  const source = String(value || "");
  return /^\d{4}-\d{2}-\d{2}$/u.test(source) ? source : "";
}

function parseUtcDate(iso: string): Date {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, Math.max(0, month - 1), day, 12));
}

function utcIso(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function addUtcDays(date: Date, amount: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + amount);
  return result;
}

function daysInUtcMonth(year: number, zeroBasedMonth: number): number {
  return new Date(Date.UTC(year, zeroBasedMonth + 1, 0, 12)).getUTCDate();
}

export function zonedToday(now = new Date(), timeZone = HOUSEHOLD_TIME_ZONE): {
  iso: string;
  monthKey: string;
  day: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value || "";
  const iso = `${part("year")}-${part("month")}-${part("day")}`;
  return { iso, monthKey: `${part("year")}-${part("month")}-01`, day: Number(part("day")) };
}

function monthEnd(monthKey: string): string {
  const first = parseUtcDate(monthKey);
  return utcIso(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0, 12)));
}

function occurrenceDate(charge: RecurringCharge, index: number): Date {
  const firstIso = validIsoDate(charge.firstDueDate) || validIsoDate(charge.startDate);
  const first = parseUtcDate(firstIso);
  const frequency = String(charge.frequency || "monthly");
  if (frequency === "weekly") return addUtcDays(first, index * 7);
  if (frequency === "biweekly") return addUtcDays(first, index * 14);
  const steps = frequency === "quarterly" ? 3 : frequency === "yearly" ? 12 : 1;
  const target = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + index * steps, 1, 12));
  target.setUTCDate(Math.min(first.getUTCDate(), daysInUtcMonth(target.getUTCFullYear(), target.getUTCMonth())));
  return target;
}

function recurringOccurrences(charge: RecurringCharge, startIso: string, endIso: string): string[] {
  const firstIso = validIsoDate(charge.firstDueDate) || validIsoDate(charge.startDate);
  if (!firstIso || charge.active === false) return [];
  const start = parseUtcDate(startIso);
  const end = parseUtcDate(endIso);
  const configuredEnd = validIsoDate(charge.endDate) ? parseUtcDate(String(charge.endDate)) : null;
  const hardEnd = configuredEnd && configuredEnd < end ? configuredEnd : end;
  const dates: string[] = [];
  for (let index = 0; index < 1000; index += 1) {
    const date = occurrenceDate(charge, index);
    if (date > hardEnd) break;
    if (date >= start) dates.push(utcIso(date));
  }
  return dates;
}

function currency(value: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

function shortDate(iso: string): string {
  const valid = validIsoDate(iso);
  if (!valid) return "unknown date";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(parseUtcDate(valid));
}

function items(receipt: Receipt): ReceiptItem[] {
  return Array.isArray(receipt.items) ? receipt.items as ReceiptItem[] : [];
}

function receiptShare(receipt: Receipt, personId: string): number {
  const receiptItems = items(receipt);
  const itemSubtotal = roundMoney(receiptItems.reduce((sum, item) => sum + Math.max(0, Number(item.price) || 0), 0));
  const assignedSubtotal = roundMoney(receiptItems
    .filter((item) => String(item.assignedTo || "") === personId)
    .reduce((sum, item) => sum + Math.max(0, Number(item.price) || 0), 0));
  if (!assignedSubtotal) return 0;
  const total = Math.max(itemSubtotal, Number(receipt.total) || itemSubtotal);
  const extras = Math.max(0, roundMoney(total - itemSubtotal));
  const extrasShare = itemSubtotal ? roundMoney(extras * (assignedSubtotal / itemSubtotal)) : 0;
  return roundMoney(assignedSubtotal + extrasShare);
}

export function pendingBalanceFor(
  state: HouseholdState,
  personId: string,
  monthKey: string,
): PendingBalance {
  const pending: PendingBalance = { receipts: 0, recurring: 0, total: 0, lines: [] };
  const receipts = Array.isArray(state.receipts) ? state.receipts as Receipt[] : [];
  for (const receipt of receipts) {
    if (receipt.status !== "complete") continue;
    const statuses = receipt.paymentStatus && typeof receipt.paymentStatus === "object"
      ? receipt.paymentStatus as Record<string, unknown>
      : {};
    if (statuses[personId] === "paid") continue;
    const share = receiptShare(receipt, personId);
    if (!share) continue;
    pending.receipts += 1;
    pending.total += share;
    pending.lines.push(`${String(receipt.merchant || "Receipt").slice(0, 120)} (${shortDate(String(receipt.date || ""))}): ${currency(share)}`);
  }

  const charges = Array.isArray(state.recurringCharges) ? state.recurringCharges as RecurringCharge[] : [];
  for (const charge of charges) {
    if (String(charge.basketId || "") !== personId) continue;
    const paidDates = new Set(Array.isArray(charge.paidDates) ? charge.paidDates.map(String) : []);
    for (const date of recurringOccurrences(charge, monthKey, monthEnd(monthKey))) {
      if (paidDates.has(date)) continue;
      const amount = Math.max(0, Number(charge.amount) || 0);
      if (!amount) continue;
      pending.recurring += 1;
      pending.total += amount;
      pending.lines.push(`${String(charge.name || "Recurring bill").slice(0, 120)} due ${shortDate(date)}: ${currency(amount)}`);
    }
  }
  pending.total = roundMoney(pending.total);
  return pending;
}

export function memberName(state: HouseholdState, personId: string): string {
  const members = Array.isArray(state.members) ? state.members as HouseholdMember[] : [];
  return String(members.find((member) => String(member.id || "") === personId)?.name || "Household member").slice(0, 64);
}

export function reminderDraft(options: {
  state: HouseholdState;
  personId: string;
  monthKey: string;
  appUrl?: string;
}): { subject: string; message: string; pending: PendingBalance } {
  const pending = pendingBalanceFor(options.state, options.personId, options.monthKey);
  const name = memberName(options.state, options.personId);
  const lines = pending.lines.length ? pending.lines.join("\n") : "Nothing is pending right now.";
  const updateLine = options.appUrl ? `\n\nUpdate it here: ${options.appUrl}` : "";
  return {
    pending,
    subject: `Monthly Bill Basket nudge — ${currency(pending.total)} pending`,
    message: `Hi ${name},\n\nYour monthly, extremely low-stakes Bill Basket reminder is here. Current pending amount: ${currency(pending.total)}.\n\n${lines}\n\nNo sirens, no dramatic music. If everything is handled, you can ignore this tiny financial paper airplane. If not, a quick payment and a Paid tap will make the spreadsheet very happy.${updateLine}\n\nThanks!`,
  };
}

export function normalizedEmail(value: unknown): string {
  const email = String(value || "").trim().toLowerCase();
  if (!email || email.length > 254) return "";

  const at = email.indexOf("@");
  if (at <= 0 || at > 64 || at !== email.lastIndexOf("@") || at === email.length - 1) return "";

  for (let index = 0; index < email.length; index += 1) {
    const code = email.charCodeAt(index);
    if (code <= 32 || code === 127) return "";
  }

  const local = email.slice(0, at);
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return "";

  const domain = email.slice(at + 1);
  if (domain.length > 253 || domain.startsWith(".") || domain.endsWith(".")) return "";
  const labels = domain.split(".");
  if (labels.length < 2) return "";

  for (const label of labels) {
    if (!label || label.length > 63 || label.startsWith("-") || label.endsWith("-")) return "";
    for (let index = 0; index < label.length; index += 1) {
      const code = label.charCodeAt(index);
      const isNumber = code >= 48 && code <= 57;
      const isLowercaseLetter = code >= 97 && code <= 122;
      if (!isNumber && !isLowercaseLetter && code !== 45) return "";
    }
  }

  return email;
}

export function allowedRecipientEmails(state: HouseholdState): Set<string> {
  const allowed = new Set<string>();
  const members = Array.isArray(state.members) ? state.members as HouseholdMember[] : [];
  for (const member of members) {
    if (String(member.role || "") === "house" || String(member.id || "") === "house") continue;
    const email = normalizedEmail(member.email);
    if (email) allowed.add(email);
  }
  return allowed;
}

export function dueReminderSchedules(state: HouseholdState, now = new Date()): Array<{
  schedule: ReminderSchedule;
  deliveryId: string;
  scheduleId: string;
  personId: string;
  email: string;
  monthKey: string;
}> {
  const today = zonedToday(now);
  const members = Array.isArray(state.members) ? state.members as HouseholdMember[] : [];
  const schedules = Array.isArray(state.reminderSchedules) ? state.reminderSchedules as ReminderSchedule[] : [];
  const seenPeople = new Set<string>();
  const due: Array<{
    schedule: ReminderSchedule;
    deliveryId: string;
    scheduleId: string;
    personId: string;
    email: string;
    monthKey: string;
  }> = [];
  for (const schedule of schedules) {
    const scheduleId = String(schedule.id || "").slice(0, 100);
    const personId = String(schedule.personId || "").slice(0, 80);
    const member = members.find((entry) => String(entry.id || "") === personId);
    const isHouseBasket = !member || String(member.role || "") === "house" || String(member.id || "") === "house";
    const email = isHouseBasket ? "" : normalizedEmail(member.email);
    const day = Math.max(1, Math.min(31, Number(schedule.dayOfMonth) || 1));
    if (!scheduleId || !personId || !email || seenPeople.has(personId)
      || schedule.active === false || day > today.day || schedule.lastSentMonth === today.monthKey) continue;
    seenPeople.add(personId);
    due.push({
      schedule,
      deliveryId: `member:${personId}`,
      scheduleId,
      personId,
      email,
      monthKey: today.monthKey,
    });
  }
  return due;
}
