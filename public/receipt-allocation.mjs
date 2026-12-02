/** @param {unknown} value */
function cents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? Math.round((amount + Number.EPSILON) * 100) : 0;
}

/**
 * @param {{ items?: unknown, total?: unknown }} receipt
 * @param {string[]} [knownBaskets]
 */
export function allocateReceipt(receipt, knownBaskets) {
  const groups = new Map([['', { itemCents: 0, extraCents: 0 }]]);
  const known = knownBaskets && new Set(knownBaskets);
  for (const item of Array.isArray(receipt.items) ? receipt.items : []) {
    const assignedTo = String(item?.assignedTo || '');
    const basketId = known && !known.has(assignedTo) ? '' : assignedTo;
    const entry = groups.get(basketId) || { itemCents: 0, extraCents: 0 };
    entry.itemCents += cents(item?.price);
    groups.set(basketId, entry);
  }
  const itemCents = [...groups.values()].reduce((sum, entry) => sum + entry.itemCents, 0);
  const receiptCents = cents(receipt.total) || itemCents;
  const extraCents = Math.max(0, receiptCents - itemCents);
  if (itemCents && extraCents) {
    let remainder = extraCents;
    const shares = [...groups].map(([id, entry]) => {
      const numerator = entry.itemCents * extraCents;
      entry.extraCents = Math.floor(numerator / itemCents);
      remainder -= entry.extraCents;
      return { id, entry, fraction: numerator % itemCents };
    }).sort((left, right) => right.fraction - left.fraction || left.id.localeCompare(right.id));
    for (const share of shares.slice(0, remainder)) share.entry.extraCents += 1;
  } else if (extraCents) {
    const unassigned = groups.get('');
    if (unassigned) unassigned.extraCents = extraCents;
  }
  return { itemCents, receiptCents, extraCents, groups };
}

/**
 * @param {{items?: unknown, total?: unknown, paidBy?: unknown, houseSplitMembers?: unknown }} receipt
 * @param {string[]} members
 */
export function settleReceipt(receipt, members) {
  const ids = new Set(members);
  const payer = String(receipt.paidBy || '');
  if (!ids.has(payer)) return { reason: 'payer' };
  const { groups, itemCents, receiptCents } = allocateReceipt(receipt, ['house', ...members]);
  const unassigned = groups.get('');
  if (itemCents > receiptCents || (unassigned && unassigned.itemCents + unassigned.extraCents)) return { reason: 'allocation' };

  const amounts = new Map(members.map((id) => {
    const group = groups.get(id);
    return [id, group ? group.itemCents + group.extraCents : 0];
  }));
  const house = groups.get('house');
  const houseCents = house ? house.itemCents + house.extraCents : 0;
  if (houseCents) {
    const selected = Array.isArray(receipt.houseSplitMembers)
      ? [...new Set(receipt.houseSplitMembers.map(String))].sort() : [];
    if (!selected.length || selected.some((id) => !ids.has(id))) return { reason: 'house' };
    const each = Math.floor(houseCents / selected.length);
    selected.forEach((id, index) => {
      const previous = amounts.get(id) || 0;
      amounts.set(id, previous + each + (index < houseCents % selected.length ? 1 : 0));
    });
  }
  return { payer, receiptCents, amounts };
}
