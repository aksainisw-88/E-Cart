const assert = require("node:assert/strict");
const test = require("node:test");
const { assertCreditAllowed, createCreditDueDate } = require("./creditPolicy");

test("credit amount zero leaves the account without an amount cap", () => {
  assert.doesNotThrow(() => assertCreditAllowed({
    account: { name: "Customer", creditDays: 30, creditAmount: 0, overdueDays: 0 },
    accountType: "customer",
    invoices: [{ total: 500, paidAmount: 0, creditDueDate: new Date("2027-01-30T00:00:00.000Z") }],
    amount: 1000,
    now: new Date("2027-01-01T00:00:00.000Z"),
  }));
});

test("credit amount cap includes the existing outstanding balance", () => {
  assert.throws(() => assertCreditAllowed({
    account: { name: "Customer", creditDays: 30, creditAmount: 1000, overdueDays: 0 },
    accountType: "customer",
    invoices: [{ total: 600, paidAmount: 100 }],
    amount: 501,
  }), { statusCode: 409, message: /credit limit/i });
});

test("overdue grace days allow payment up to the configured grace deadline", () => {
  const account = { name: "Vendor", creditDays: 30, creditAmount: 0, overdueDays: 5 };
  const invoice = { total: 500, paidAmount: 0, creditDueDate: new Date("2027-01-30T00:00:00.000Z") };

  assert.doesNotThrow(() => assertCreditAllowed({
    account,
    accountType: "vendor",
    invoices: [invoice],
    amount: 100,
    now: new Date("2027-02-04T00:00:00.000Z"),
  }));
  assert.throws(() => assertCreditAllowed({
    account,
    accountType: "vendor",
    invoices: [invoice],
    amount: 100,
    now: new Date("2027-02-05T00:00:00.001Z"),
  }), { statusCode: 409, message: /overdue/i });
});

test("credit due date is calculated from invoice date and credit days", () => {
  assert.equal(
    createCreditDueDate(new Date("2027-01-01T12:00:00.000Z"), 30).toISOString(),
    "2027-01-31T12:00:00.000Z",
  );
});

test("legacy accounts without a configured credit term use the default 30 days", () => {
  assert.equal(
    createCreditDueDate(new Date("2027-01-01T12:00:00.000Z"), undefined).toISOString(),
    "2027-01-31T12:00:00.000Z",
  );
});
