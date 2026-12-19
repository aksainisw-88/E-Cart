const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const PurchaseDtl = require("../models/PurchaseDtl");
const PurchaseTrn = require("../models/PurchaseTrn");
const SalesDtl = require("../models/SalesDtl");
const SalesTrn = require("../models/SalesTrn");
const { ensureSalesLedgerCollections } = require("./ledgerCollections");
const { purchaseDetailFields, salesDetailFields } = require("./transactionLedger");

test("purchase and sales documents use separate header and detail collections", () => {
  assert.equal(PurchaseTrn.collection.collectionName, "Purchase_Trn");
  assert.equal(PurchaseDtl.collection.collectionName, "Purchase_Dtl");
  assert.equal(SalesTrn.collection.collectionName, "Sales_Trn");
  assert.equal(SalesDtl.collection.collectionName, "Sales_Dtl");
  assert.deepEqual(PurchaseTrn.schema.path("documentType").enumValues, [
    "Purchase Invoice",
    "Purchase Order",
    "Purchase Challan",
    "Purchase Return",
  ]);
  assert.deepEqual(SalesTrn.schema.path("documentType").enumValues, [
    "Sales Invoice",
    "Sales Order",
    "Sales Challan",
    "Sales Return",
    "Replacement",
  ]);
});

test("purchase document detail rows do not require stock-batch references", () => {
  const detail = purchaseDetailFields("header-1", "Purchase Order", {
    product: "product-1",
    productName: "Item",
    rate: 12,
    quantity: 2,
    amount: 24,
    taxAmount: 3,
    total: 27,
  }, 0);

  assert.equal(detail.purchaseTrn, "header-1");
  assert.equal(detail.documentType, "Purchase Order");
  assert.equal(detail.purchase, undefined);
  assert.equal(detail.sourceItemIndex, 0);
  assert.equal(detail.total, 27);
});

test("sales detail mapping supports free-only invoice lines", async () => {
  const salesTrn = new mongoose.Types.ObjectId();
  const detail = salesDetailFields(salesTrn, "Sales Invoice", {
    product: new mongoose.Types.ObjectId(),
    productName: "Item",
    unitPrice: 12,
    quantity: 0,
    freeQuantity: 2,
    amount: 0,
    taxAmount: 0,
  }, 0);
  const validation = await new SalesDtl(detail).validate();

  assert.equal(validation, undefined);
  assert.equal(detail.salesTrn.toString(), salesTrn.toString());
  assert.equal(detail.quantity, 0);
  assert.equal(detail.freeQuantity, 2);
});

test("signup collection initialization creates empty sales ledger collections", async () => {
  const createdCollections = [];
  const indexedCollections = [];
  const connection = {
    models: {},
    model: (...args) => {
      const [name, schema, collectionName] = args;
      assert.equal(typeof name, "string");
      assert.ok(schema);
      return {
        collection: { collectionName },
        createIndexes: async () => indexedCollections.push(collectionName),
      };
    },
    db: {
      listCollections: () => ({ toArray: async () => [] }),
      createCollection: async (name) => createdCollections.push(name),
    },
  };

  await ensureSalesLedgerCollections(connection);

  assert.deepEqual(createdCollections, ["Sales_Trn", "Sales_Dtl"]);
  assert.deepEqual(indexedCollections, ["Sales_Trn", "Sales_Dtl"]);
});
