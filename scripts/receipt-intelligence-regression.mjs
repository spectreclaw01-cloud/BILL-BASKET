import assert from 'node:assert/strict';

await import(new URL('../public/receipt-intelligence.js', import.meta.url));

const intelligence = globalThis.BillBasketReceiptIntelligence;
assert.ok(intelligence, 'Receipt intelligence module did not initialize');
assert.ok(intelligence.STARTER_PRODUCTS.length >= 100, 'Starter product library unexpectedly shrank');

const photoWidth = 100;
const photoHeight = 130;
const photo = new Uint8ClampedArray(photoWidth * photoHeight * 4);
function paintPhotoRect(left, top, right, bottom, [red, green, blue]) {
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      photo.set([red, green, blue, 255], (y * photoWidth + x) * 4);
    }
  }
}

paintPhotoRect(0, 0, photoWidth, photoHeight, [173, 112, 81]);
paintPhotoRect(24, 8, 88, 122, [148, 128, 103]);
paintPhotoRect(24, 35, 52, 117, [191, 182, 174]);
assert.deepEqual(intelligence.findReceiptPhotoBounds(photo, photoWidth, photoHeight), {
  horizontalRun: { start: 24, end: 87 },
  verticalRun: { start: 8, end: 121 },
  shaded: true,
}, 'The paper crop must include the shaded price column on a warm background');

paintPhotoRect(0, 0, photoWidth, photoHeight, [149, 127, 105]);
paintPhotoRect(24, 8, 88, 122, [230, 230, 223]);
assert.deepEqual(intelligence.findReceiptPhotoBounds(photo, photoWidth, photoHeight), {
  horizontalRun: { start: 24, end: 87 },
  verticalRun: { start: 8, end: 121 },
}, 'A pale background must not expand the crop of a well-lit sheet');

const box = (text, left, top, width, height = 16) => ({
  text,
  poly: [[left, top], [left + width, top], [left + width, top + height], [left, top + height]],
});
const boxedText = intelligence.receiptTextFromBoxes([
  box('4.99', 300, 103, 48),
  box('BROWN RICE', 20, 100, 110),
  box('GRANOLA', 20, 126, 100),
  box('3.79', 300, 121, 48),
  box('TOTAL', 20, 157, 50),
  box('$8.78', 300, 161, 48),
]);
assert.equal(boxedText, 'BROWN RICE 4.99\nGRANOLA 3.79\nTOTAL $8.78');
assert.deepEqual(intelligence.parseOcrLineItems(boxedText, { total: 8.78 }).items
  .map((item) => [item.rawName, item.price]), [['BROWN RICE', 4.99], ['GRANOLA', 3.79]]);

assert.equal(intelligence.receiptTextFromBoxes([
  box('DAIRY', 20, 14, 36),
  box('VANILLA', 24, 30, 63),
  box('OATMILK', 78, 24, 65),
  box('5.49', 300, 32, 48),
]), 'DAIRY\nVANILLA OATMILK 5.49', 'A product fragment must not attach to a nearby category heading');

assert.equal(intelligence.similarity('Organic XRolled Oats', 'Organic Rolled Oats'), 0.91);
assert.ok(intelligence.similarity('Sparkling Water 10', 'Sparkling Water 100') < 0.86);

assert.equal(intelligence.identifyStore("TRADER JOE'S #123")?.id, 'trader-joes');
assert.equal(intelligence.identifyStore('TRADEK')?.id, 'trader-joes', 'Common OCR damage to the Trader Joe’s logo should still identify the store');
assert.equal(intelligence.identifyStore('WHOLE FOODS MARKET')?.id, 'whole-foods');
assert.equal(intelligence.identifyStore('SPROUTS FARMERS MARKET')?.id, 'sprouts');
assert.equal(intelligence.identifyStore('PROUTS')?.id, 'sprouts', 'A missing first logo letter should still identify Sprouts');
assert.equal(intelligence.identifyStore('GROCERY OUTLET BARGAIN MARKET')?.id, 'grocery-outlet');
assert.equal(intelligence.nameNeedsAction('E.lance Due'), true, 'Damaged BALANCE DUE text must never become a product');

const syntheticSproutsPaddleText = `SPROUTS
Total:
USD$ 10.47
GROCERY
1.29
ORG CANELLINI BEANS
2 F0R3.00
ROTIS CHICKEN
6.49
DAIRY
SFM ORG WHOLE MILK
2.69
10.47
E.LANCE DUE
$10.47`;
const syntheticSproutsLines = intelligence.parseOcrLineItems(syntheticSproutsPaddleText, { total: 10.47, confidence: 96 });
assert.deepEqual(
  syntheticSproutsLines.items.map((item) => [item.rawName, item.price]),
  [
    ['ORG CANELLINI BEANS', 1.29],
    ['ROTIS CHICKEN', 6.49],
    ['SFM ORG WHOLE MILK', 2.69],
  ],
  'Sprouts OCR output must preserve products and ignore total/promotion lines',
);
assert.equal(syntheticSproutsLines.items.reduce((sum, item) => sum + item.price, 0), 10.47);

const ordinaryReceiptLines = intelligence.parseOcrLineItems(`MARKET
APPLES 2.49
BREAD
3.50
TOTAL
5.99`, { total: 5.99, confidence: 94 });
assert.deepEqual(ordinaryReceiptLines.items.map((item) => item.price), [2.49, 3.5]);

const traderJoesLines = intelligence.parseOcrLineItems(`TRADER JOE'S
BANANA EACH $1.61
7 @ $0.23
BAREBELLS CHOCOLATE DOUG $2.29
BAREBELLS CHOCOLATE DOUG $2.29
BAREBELLS CARAMEL CASHEW $4.58
2 @ $2.29
BOTTLE DEPOSIT $0.40
8 @ $0.05
BAG FEE $0.25
BAG FEE $0.25
Tax: $7.89 @ 8.625% $0.68
Balance to pay $9.56`, { total: 9.56, confidence: 95 });
assert.deepEqual(
  traderJoesLines.items.map((item) => [item.rawName, item.price]),
  [
    ['BANANA EACH', 1.61],
    ['BAREBELLS CHOCOLATE DOUG', 2.29],
    ['BAREBELLS CHOCOLATE DOUG', 2.29],
    ['BAREBELLS CARAMEL CASHEW', 4.58],
    ['BOTTLE DEPOSIT', 0.4],
    ['BAG FEE', 0.25],
    ['BAG FEE', 0.25],
  ],
  'Quantity and tax detail rows must not become duplicate products',
);
assert.deepEqual(traderJoesLines.items.map((item) => item.qty), [7, 1, 1, 2, 8, 1, 1]);

const produceQuantityLines = intelligence.parseOcrLineItems(`SPROUTS
ORANGE YAM-POTATO
1.58
1.79 lb @ $0.88 / lb
ORG YELLOW ONIONS
0.72
0.48 lb @ $1.49 / lb
JUMBO HASS AVOCADOS
7.50
3@2 FOR5.00
LIMES
0.75
3@4FOR1.00
PREMIUM COCONUT MILK
3.98
2 1.99
TOTAL 14.53`, { total: 14.53, confidence: 95 });
assert.deepEqual(
  produceQuantityLines.items.map((item) => [item.rawName, item.price, item.qty]),
  [
    ['ORANGE YAM-POTATO', 1.58, 1.79],
    ['ORG YELLOW ONIONS', 0.72, 0.48],
    ['JUMBO HASS AVOCADOS', 7.5, 3],
    ['LIMES', 0.75, 3],
    ['PREMIUM COCONUT MILK', 3.98, 2],
  ],
  'Weight and multi-buy rows should become quantities, never separate products',
);

const dedupedTiles = intelligence.parseOcrLineItems(`BREAD $3.50
BREAD $3.50`, { total: 3.5, dedupeRepeatedLines: true });
assert.equal(dedupedTiles.items.length, 1, 'Overlapping OCR tiles should deduplicate repeated lines');

const splitPriceLines = intelligence.parseOcrLineItems(`BAREBELLS CHOCOLATE DOUG
$2.
29
BAREBELLS CREAMY CRISP
$2.29
MILK ORGANIC GALLON
N WHOL
$6.79`, { total: 11.37, confidence: 95 });
assert.deepEqual(
  splitPriceLines.items.map((item) => [item.rawName, item.price]),
  [
    ['BAREBELLS CHOCOLATE DOUG', 2.29],
    ['BAREBELLS CREAMY CRISP', 2.29],
    ['MILK ORGANIC GALLON N WHOL', 6.79],
  ],
  'Split decimal prices and wrapped product names should be reconstructed without merging neighboring products',
);

const summaryRows = intelligence.parseOcrLineItems(`WHOLE FOODS MARKET
365 WHOLE MILK $4.09
365 CHUNKY SALSA $2.69
Net Sales: $6.78
Tax $0.61
Total $7.39
Paid VISA $7.39`, { total: 7.39, confidence: 95 });
assert.deepEqual(summaryRows.items.map((item) => item.price), [4.09, 2.69], 'Summary and payment rows must never become products');

const syntheticWholeFoodsPaddleText = `WHOLE
FOODS
MARKET
365 WHLMLK
$4.19F
365 SAITED CORH CHIPS
$3.19F
365CIUKY SALSA
$2.99F
LACRXGRAPEFRUII
$6.49FT
BOTTLFDEIUSI
$0.25
Subtotai:
$17.11
NetSales:
$17.11
Tax
$1.48
iotal:
$18.59
Sold Items:
4
Paid:
VISA
$18.59`;
const syntheticWholeFoodsLines = intelligence.parseOcrLineItems(syntheticWholeFoodsPaddleText, { total: 18.59, confidence: 96 });
assert.equal(syntheticWholeFoodsLines.items.length, 5, 'Whole Foods OCR must preserve all synthetic product lines');
assert.equal(
  Number(syntheticWholeFoodsLines.items.reduce((sum, item) => sum + item.price, 0).toFixed(2)),
  17.11,
  'Damaged subtotal/payment labels must never be counted as products',
);
assert.deepEqual(
  syntheticWholeFoodsLines.items.slice(0, 2).map((item) => [item.rawName, item.price]),
  [['365 WHLMLK', 4.19], ['365 SAITED CORH CHIPS', 3.19]],
  'Tax-flag OCR suffixes must not hide real products',
);
const enrichedWholeFoods = intelligence.enrichReceipt({
  merchant: 'WHOLE FOODS MARKET',
  total: 18.59,
  subtotal: 17.11,
  tax: 1.48,
  items: syntheticWholeFoodsLines.items,
}, { rawText: syntheticWholeFoodsPaddleText, createId: () => 'unused', imageForName: () => '' });
assert.equal(enrichedWholeFoods.items.every((item) => !item.needsAction), true, 'Known Whole Foods aliases should resolve without manual cleanup');
assert.deepEqual(
  enrichedWholeFoods.items.map((item) => item.name),
  [
    '365 Whole Milk', '365 Salted Corn Chips', '365 Chunky Salsa', 'LaCroix Grapefruit', 'Bottle Deposit',
  ],
);

const unknownKnownStoreItem = intelligence.enrichReceipt({
  merchant: 'Sprouts Farmers Market',
  total: 4.99,
  items: [{ id: 'unknown', name: 'NEW BRAND CRUNCH', rawName: 'NEW BRAND CRUNCH', price: 4.99, confidence: 98 }],
}, { rawText: 'SPROUTS', createId: () => 'unused', imageForName: () => '' });
assert.equal(unknownKnownStoreItem.items[0].needsAction, true, 'An unmatched supported-store item must never be silently accepted');
assert.match(unknownKnownStoreItem.items[0].reviewReason, /no exact/i);

const starterMatch = intelligence.matchProduct('ORG BANANAS', 'Sprouts Farmers Market', []);
assert.equal(starterMatch?.product.name, 'Bananas');
assert.ok(starterMatch.score >= 0.9);

const balanced = intelligence.enrichReceipt({
  merchant: 'SPROUTS FARMERS MARKET',
  total: 10.75,
  subtotal: 10,
  tax: 0.75,
  items: [
    { id: 'one', name: 'ORG BANANAS', rawName: 'ORG BANANAS', price: 4, confidence: 96 },
    { id: 'two', name: 'GREEK YOGURT', rawName: 'GREEK YOGURT', price: 6, confidence: 96 },
  ],
}, { createId: () => 'inferred', imageForName: () => '' });
assert.equal(balanced.merchant, 'Sprouts Farmers Market');
assert.deepEqual(balanced.items.map((item) => item.name), ['Bananas', 'Greek Yogurt']);
assert.equal(balanced.reconciliation.status, 'balanced');
assert.equal(balanced.reconciliation.needsAction, false);

const inferred = intelligence.reconcileReceipt({
  merchant: "Trader Joe's",
  total: 13,
  subtotal: 12,
  tax: 1,
  unpricedCandidates: ['Organic Apples'],
  items: [{ id: 'one', name: 'Bread', price: 7, confidence: 95 }],
}, { createId: () => 'missing-line', imageForName: () => 'assets/products/tomatoes.jpg' });
assert.equal(inferred.items.length, 2);
assert.equal(inferred.items[1].id, 'missing-line');
assert.equal(inferred.items[1].name, 'Organic Apples');
assert.equal(inferred.items[1].price, 5);
assert.equal(inferred.items[1].needsAction, true);
assert.equal(inferred.reconciliation.status, 'inferred');

const noUnsafeGuess = intelligence.reconcileReceipt({
  total: 20,
  items: [{ id: 'one', name: 'Readable item', price: 7 }],
}, { createId: () => 'should-not-exist' });
assert.equal(noUnsafeGuess.items.length, 1, 'A missing line must not be invented without a printed subtotal');
assert.equal(noUnsafeGuess.reconciliation.status, 'incomplete');
assert.equal(noUnsafeGuess.reconciliation.needsAction, true);

const likelyFees = intelligence.reconcileReceipt({
  total: 10.8,
  items: [{ id: 'one', name: 'Readable item', price: 10 }],
});
assert.equal(likelyFees.items.length, 1);
assert.equal(likelyFees.reconciliation.status, 'incomplete');
assert.equal(likelyFees.reconciliation.needsAction, true, 'Unverified fees must require review');

const demoOverage = intelligence.reconcileReceipt({ total: 199.65, items: [{ name: 'Test items', price: 202 }] });
assert.equal(demoOverage.reconciliation.status, 'conflict');
assert.equal(demoOverage.reconciliation.needsAction, true);
assert.equal(demoOverage.reconciliation.difference, -2.35);
const printedConflict = intelligence.reconcileReceipt({ total: 199.65, subtotal: 202, tax: 0, items: [{ name: 'Test items', price: 202 }] });
assert.equal(printedConflict.reconciliation.needsAction, true);
const pennyGap = intelligence.reconcileReceipt({ total: 199.65, items: [{ name: 'Test items', price: 199.64 }] });
assert.equal(pennyGap.reconciliation.needsAction, true);

const unexplainedGap = intelligence.reconcileReceipt({
  total: 40,
  items: [{ id: 'one', name: 'Readable items', price: 34 }],
});
assert.equal(unexplainedGap.reconciliation.status, 'incomplete');
assert.equal(unexplainedGap.reconciliation.needsAction, true, 'A large unexplained gap must never be silently treated as fees');

let library = intelligence.learnProduct([], {
  id: 'product-kettle-chips',
  merchant: 'Sprouts Farmers Market',
  date: '2026-12-01',
  item: {
    name: 'Kettle Sea Salt Potato Chips',
    rawName: 'KT CHPS SEA SLT',
    price: 4.99,
    category: 'snacks',
    barcode: '084114115482',
    image: '/api/products/084114115482/image',
    needsAction: false,
  },
});
assert.equal(library.length, 1);
assert.equal(library[0].barcode, '084114115482');
assert.equal(library[0].lastPrice, 4.99);

const learnedMatch = intelligence.matchProduct('KT CHPS SEA SLT', 'Sprouts Farmers Market', library);
assert.equal(learnedMatch?.product.name, 'Kettle Sea Salt Potato Chips');
assert.equal(learnedMatch?.product.source, 'household');
assert.ok(learnedMatch.score >= 0.99);

library = intelligence.learnProduct(library, {
  merchant: 'Sprouts Farmers Market',
  date: '2026-12-15',
  item: {
    name: 'Kettle Sea Salt Potato Chips',
    rawName: 'KETTLE CHIPS SS',
    price: 5.49,
    category: 'snacks',
    needsAction: false,
  },
});
assert.equal(library.length, 1);
assert.equal(library[0].timesConfirmed, 2);
assert.equal(library[0].lastPrice, 5.49);
assert.ok(library[0].aliases.includes('KETTLE CHIPS SS'));

const weakItem = intelligence.enrichReceipt({
  merchant: 'Grocery Outlet',
  total: 9,
  items: [{ id: 'bad', name: '1T#?', rawName: '1T#?', price: 9, confidence: 63 }],
}, { createId: () => 'unused' });
assert.equal(weakItem.items[0].needsAction, true);
assert.match(weakItem.items[0].reviewReason, /not clear|confidence/i);

console.log('Receipt intelligence regression tests passed.');


const scanWithConflictingTotal = {
  total: 13.75, subtotal: 12.50, tax: 1.25,
  items: [{ name: 'Milk', rawName: 'MILK', price: 4.99, confidence: 92 }],
};
const disputedScan = intelligence.retainItemsWithUncertainTotal(scanWithConflictingTotal, [
  scanWithConflictingTotal,
  { ...scanWithConflictingTotal, total: 18.75 },
]);
const disputedReceipt = intelligence.enrichReceipt(disputedScan);
assert.equal(disputedReceipt.total, 0, 'Do not choose an unverified total automatically');
assert.deepEqual(disputedReceipt.items.map(({ name, price }) => [name, price]), [['Milk', 4.99]]);
assert.equal(disputedReceipt.reconciliation.status, 'ocr-total-conflict');
assert.equal(disputedReceipt.reconciliation.needsAction, true);
assert.equal(intelligence.retainItemsWithUncertainTotal(scanWithConflictingTotal, [
  scanWithConflictingTotal, { ...scanWithConflictingTotal, total: 13.77 },
]), scanWithConflictingTotal, 'Allow a two-cent rounding difference');

const { allocateReceipt, settleReceipt } = await import('../public/receipt-allocation.mjs');
const members = ['member-one', 'member-two'];
const line = (price, assignedTo) => ({ price, assignedTo });
const oddCent = allocateReceipt({
  total: 30.02,
  items: [line(10, 'house'), line(10, 'member-one'), line(10, '')],
}, ['house', ...members]);
assert.equal([...oddCent.groups.values()].reduce((sum, part) => sum + part.itemCents + part.extraCents, 0), 3002);
assert.equal(oddCent.groups.get('').extraCents, 1);
assert.equal(oddCent.groups.get('house').extraCents, 1);
assert.equal(oddCent.groups.get('member-one').extraCents, 0);
const dated = { items: [line(10, 'house')], total: 10.01 };
assert.deepEqual(settleReceipt(dated, members), { reason: 'payer' });
assert.deepEqual(settleReceipt({ ...dated, paidBy: 'member-one' }, members), { reason: 'house' });
const split = settleReceipt({ ...dated, paidBy: 'member-one', houseSplitMembers: ['member-two', 'member-one'] }, members);
assert.deepEqual([...split.amounts], [['member-one', 501], ['member-two', 500]]);
const purchases = [
  { total: 108, paidBy: 'member-one', items: [line(84, 'house'), line(12, 'member-one'), line(12, 'member-two')] },
  { total: 48, paidBy: 'member-two', items: [line(36, 'house'), line(12, 'member-two')] },
].map((receipt) => settleReceipt({ ...receipt, houseSplitMembers: members }, members));
assert.equal(purchases[0].receiptCents - purchases.reduce((sum, result) => sum + result.amounts.get('member-one'), 0), 3600);
assert.equal(purchases[1].receiptCents - purchases.reduce((sum, result) => sum + result.amounts.get('member-two'), 0), -3600);
const { retailerProductByBarcode, retailerProductForItem } = await import('../public/retailer-products.mjs');
assert.equal(retailerProductForItem('sprouts', 'Super Basic Oatmilk').name, 'Oatly Super Basic Oatmilk');
assert.equal(retailerProductForItem('sprouts', 'Super'), undefined);
assert.equal(retailerProductForItem('whole-foods', 'Super Basic Oatmilk'), undefined);
assert.equal(retailerProductByBarcode('190646631529').name, 'Oatly Super Basic Oatmilk');
