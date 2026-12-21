const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const definitions = {
  "Purchase Order": ["PurchaseOrder_Trn", "PurchaseOrder_Dtl", "PurchaseOrderTrn", "PurchaseOrderDtl"],
  "Purchase Challan": ["PurchaseChallan_Trn", "PurchaseChallan_Dtl", "PurchaseChallanTrn", "PurchaseChallanDtl"],
  "Purchase Return": ["PurchaseReturn_Trn", "PurchaseReturn_Dtl", "PurchaseReturnTrn", "PurchaseReturnDtl"],
  "Sales Order": ["SalesOrder_Trn", "SalesOrder_Dtl", "SalesOrderTrn", "SalesOrderDtl"],
  "Sales Challan": ["SalesChallan_Trn", "SalesChallan_Dtl", "SalesChallanTrn", "SalesChallanDtl"],
  "Sales Return": ["SalesReturn_Trn", "SalesReturn_Dtl", "SalesReturnTrn", "SalesReturnDtl"],
  Replacement: ["Replacement_Trn", "Replacement_Dtl", "ReplacementTrn", "ReplacementDtl"],
};

const headerSchema = new mongoose.Schema({
  documentNumber: { type: String, required: true, trim: true, unique: true },
  documentType: { type: String, required: true, index: true },
  transactionDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument", unique: true, sparse: true },
  transactionReturn: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionReturn", unique: true, sparse: true },
  sourceDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument" },
  convertedDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument" },
  vendor: { type: mongoose.Schema.Types.ObjectId, ref: "Vendor" },
  customer: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  partyName: { type: String, trim: true, default: "" },
  location: { type: mongoose.Schema.Types.ObjectId, ref: "StoreLocation", required: true, index: true },
  documentDate: { type: Date, required: true },
  referenceNumber: { type: String, trim: true, default: "" },
  notes: { type: String, trim: true, default: "" },
  status: { type: String, default: "Open", index: true },
  lineCount: { type: Number, min: 0, default: 0 },
  subtotal: { type: Number, min: 0, default: 0 },
  discount: { type: Number, min: 0, default: 0 },
  tax: { type: Number, min: 0, default: 0 },
  total: { type: Number, min: 0, default: 0 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true, strict: false });

const detailSchema = new mongoose.Schema({
  transaction: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  transactionDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument" },
  sourceItemIndex: { type: Number, min: 0 },
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  productName: { type: String, required: true, trim: true },
  variant: { type: String, trim: true, default: "" },
  batchNumber: { type: String, trim: true, default: "" },
  expiryDate: { type: Date },
  mrp: { type: Number, min: 0, default: 0 },
  quantity: { type: Number, required: true, min: 0 },
  freeQuantity: { type: Number, min: 0, default: 0 },
  rate: { type: Number, min: 0, default: 0 },
  unitPrice: { type: Number, min: 0, default: 0 },
  discount: { type: Number, min: 0, default: 0 },
  taxCode: { type: String, trim: true, default: "" },
  taxRate: { type: Number, min: 0, max: 100, default: 0 },
  taxAmount: { type: Number, min: 0, default: 0 },
  amount: { type: Number, min: 0, default: 0 },
  total: { type: Number, min: 0, default: 0 },
}, { timestamps: true, strict: false });
detailSchema.index({ transaction: 1, sourceItemIndex: 1 }, { unique: true, sparse: true });

const models = Object.fromEntries(Object.entries(definitions).map(([type, [headerCollection, detailCollection, headerName, detailName]]) => [type, {
  Header: createTenantModel(headerName, headerSchema.clone().set("collection", headerCollection)),
  Detail: createTenantModel(detailName, detailSchema.clone().set("collection", detailCollection)),
}]));

const getDocumentTransactionModels = (type) => models[type] || null;
module.exports = { getDocumentTransactionModels };
