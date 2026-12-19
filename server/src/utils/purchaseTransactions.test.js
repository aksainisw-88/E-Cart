const assert = require("node:assert/strict");
const test = require("node:test");
const PurchaseTrn = require("../models/PurchaseTrn");
const PurchaseDtl = require("../models/PurchaseDtl");
const { getPurchaseTransactionSummary, samePurchaseInvoiceHeader } = require("./purchaseTransactions");

test("purchase header and detail use the requested collections and references", () => {
  assert.equal(PurchaseTrn.collection.collectionName, "Purchase_Trn");
  assert.equal(PurchaseDtl.collection.collectionName, "Purchase_Dtl");
  assert.equal(PurchaseDtl.schema.path("purchaseTrn").options.ref, "PurchaseTrn");
  assert.equal(PurchaseDtl.schema.path("purchase").options.ref, "Purchase");
});

test("purchase transaction summary aggregates lines and payment state", () => {
  const summary = getPurchaseTransactionSummary([
    { amount: 100.01, taxAmount: 5, total: 105.01, paidAmount: 50 },
    { amount: 50, taxAmount: 2.5, total: 52.5, paidAmount: 52.5 },
  ]);

  assert.deepEqual(summary, {
    lineCount: 2,
    amount: 150.01,
    taxAmount: 7.5,
    total: 157.51,
    paidAmount: 102.5,
    paymentStatus: "Partially paid",
  });
});

test("purchase lines in one invoice must share the same header", () => {
  const first = {
    data: { vendorInvoiceNumber: "INV-1", referenceNumber: "REF-1", purchaseDate: new Date("2026-03-01T10:00:00Z") },
    vendor: { _id: "vendor-1" },
    location: { _id: "location-1" },
  };
  const second = {
    ...first,
    data: { ...first.data, purchaseDate: new Date("2026-03-01T18:00:00Z") },
  };

  assert.equal(samePurchaseInvoiceHeader([first, second]), true);
  assert.equal(samePurchaseInvoiceHeader([first, { ...second, data: { ...second.data, vendorInvoiceNumber: "INV-2" } }]), false);
});
