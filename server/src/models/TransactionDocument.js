const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const allocationSchema = new mongoose.Schema({
  purchase: { type: mongoose.Schema.Types.ObjectId, ref: "Purchase", required: true },
  quantity: { type: Number, required: true, min: 1 },
}, { _id: false });

const itemSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  productName: { type: String, required: true, trim: true },
  variant: { type: String, trim: true, default: "" },
  batchNumber: { type: String, trim: true, default: "" },
  expiryDate: { type: Date },
  mrp: { type: Number, min: 0, default: 0 },
  quantity: { type: Number, required: true, min: 1 },
  freeQuantity: { type: Number, min: 0, default: 0 },
  rate: { type: Number, required: true, min: 0 },
  discount: { type: Number, min: 0, default: 0 },
  taxCode: { type: String, trim: true, default: "" },
  taxRate: { type: Number, min: 0, max: 100, default: 0 },
  taxAmount: { type: Number, min: 0, default: 0 },
  amount: { type: Number, min: 0, default: 0 },
  total: { type: Number, min: 0, default: 0 },
  purchaseBatches: { type: [allocationSchema], default: [] },
}, { _id: true });

const transactionDocumentSchema = new mongoose.Schema({
  documentNumber: { type: String, required: true, unique: true, trim: true },
  documentType: {
    type: String,
    required: true,
    enum: ["Purchase Order", "Purchase Challan", "Sales Order", "Sales Challan"],
    index: true,
  },
  location: { type: mongoose.Schema.Types.ObjectId, ref: "StoreLocation", required: true, index: true },
  vendor: { type: mongoose.Schema.Types.ObjectId, ref: "Vendor" },
  vendorInvoiceNumber: { type: String, trim: true, maxlength: 120, default: "" },
  customer: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  partyName: { type: String, trim: true, default: "" },
  documentDate: { type: Date, required: true },
  referenceNumber: { type: String, trim: true, default: "" },
  notes: { type: String, trim: true, default: "" },
  items: { type: [itemSchema], required: true, validate: [(items) => items.length > 0, "At least one item is required."] },
  status: {
    type: String,
    enum: ["Open", "Challan created", "Posted", "Fulfilled", "Invoiced", "Cancelled"],
    default: "Open",
    index: true,
  },
  sourceDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument" },
  convertedDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument" },
  invoice: { type: mongoose.Schema.Types.ObjectId, refPath: "invoiceModel" },
  invoiceModel: { type: String, enum: ["PurchaseTrn", "PosSale"] },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true });

transactionDocumentSchema.index({ location: 1, documentType: 1, createdAt: -1 });
transactionDocumentSchema.index({ sourceDocument: 1, documentType: 1 }, { unique: true, sparse: true });

module.exports = createTenantModel("TransactionDocument", transactionDocumentSchema);
