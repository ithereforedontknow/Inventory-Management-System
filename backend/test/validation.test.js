const test = require("node:test");
const assert = require("node:assert/strict");
const {
  inventoryItemSchema,
  isValidCalendarDate,
  paginationSchema,
  safeParseWithResponse,
  transactionSchema,
} = require("../src/validation");

test("inventory schema coerces numeric strings and rejects invalid ranges", () => {
  const valid = safeParseWithResponse(inventoryItemSchema, {
    name: "  Widget  ",
    price: "12.50",
    count_beginning: "4",
    lead_time: "3",
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.data, {
    name: "Widget",
    price: 12.5,
    count_beginning: 4,
    lead_time: 3,
  });

  const invalid = safeParseWithResponse(inventoryItemSchema, {
    name: "",
    price: -1,
    count_beginning: 1.5,
    lead_time: 0,
  });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.name);
  assert.ok(invalid.errors.price);
  assert.ok(invalid.errors.count_beginning);
  assert.ok(invalid.errors.lead_time);
});

test("transaction schema validates calendar dates and supplier requirements", () => {
  const missingSupplier = safeParseWithResponse(transactionSchema, {
    inventory_id: "1",
    transaction_type: "Purchased",
    date: "2026-02-28",
    quantity: "2",
  });
  assert.equal(missingSupplier.ok, false);
  assert.ok(missingSupplier.errors.supplier_name);

  const badDate = safeParseWithResponse(transactionSchema, {
    inventory_id: "1",
    transaction_type: "Sold",
    date: "2026-02-31",
    quantity: "1",
  });
  assert.equal(badDate.ok, false);
  assert.ok(badDate.errors.date);

  const valid = safeParseWithResponse(transactionSchema, {
    inventory_id: "1",
    transaction_type: "Purchased",
    date: "2026-02-28",
    quantity: "2",
    supplier_name: "Acme",
    invoice_number: null,
    notes: null,
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.data.inventory_id, 1);
  assert.equal(valid.data.quantity, 2);
});

test("calendar date validator rejects non-existent dates", () => {
  assert.equal(isValidCalendarDate("2024-02-29"), true);
  assert.equal(isValidCalendarDate("2026-02-29"), false);
  assert.equal(isValidCalendarDate("2026-13-01"), false);
  assert.equal(isValidCalendarDate("not-a-date"), false);
});

test("pagination schema applies defaults and caps the maximum limit", () => {
  const defaults = safeParseWithResponse(paginationSchema, {});
  assert.equal(defaults.ok, true);
  assert.deepEqual(defaults.data, { page: 1, limit: 15 });

  const tooLarge = safeParseWithResponse(paginationSchema, { page: "1", limit: "1000" });
  assert.equal(tooLarge.ok, false);
  assert.ok(tooLarge.errors.limit);
});
