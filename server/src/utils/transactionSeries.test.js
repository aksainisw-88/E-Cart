const assert = require("node:assert/strict");
const test = require("node:test");
const { getFinancialYear } = require("./transactionSeries");

test("financial-year series follows the India April-to-March boundary", () => {
  assert.equal(getFinancialYear("2026-03-31T18:28:59.000Z"), "2025-26");
  assert.equal(getFinancialYear("2026-03-31T18:30:00.000Z"), "2026-27");
  assert.equal(getFinancialYear("2027-03-31T18:30:00.000Z"), "2027-28");
});
