const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const salesTrnSchema = new mongoose.Schema({
  invoiceNumber: { type: String, required: true, unique: true, trim: true },
  documentType: {
    type: String,
    required: true,
    enum: ["Sales Invoice", "Sales Order", "Sales Challan", "Sales Return", "Replacement"],
    index: true,
  },
  transactionDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument", unique: true, sparse: true },
  transactionReturn: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionReturn", unique: true, sparse: true },
  posSale: { type: mongoose.Schema.Types.ObjectId, ref: "PosSale", unique: true, sparse: true },
  sourceDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument" },
  sourceSale: { type: mongoose.Schema.Types.ObjectId, ref: "PosSale" },
  invoice: { type: mongoose.Schema.Types.ObjectId },
  invoiceModel: { type: String, enum: ["PurchaseTrn", "SalesTrn"] },
  order: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
  customer: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  customerName: { type: String, trim: true, default: "Walk-in Customer" },
  location: { type: mongoose.Schema.Types.ObjectId, ref: "StoreLocation", required: true, index: true },
  documentDate: { type: Date, required: true },
  referenceNumber: { type: String, trim: true, default: "" },
  notes: { type: String, trim: true, default: "" },
  status: {
    type: String,
    enum: ["Open", "Challan created", "Posted", "Fulfilled", "Invoiced", "Completed", "Cancelled"],
  },
  lineCount: { type: Number, min: 0, default: 0 },
  subtotal: { type: Number, min: 0, default: 0 },
  itemDiscount: { type: Number, min: 0, default: 0 },
  promotionDiscount: { type: Number, min: 0, default: 0 },
  discount: { type: Number, min: 0, default: 0 },
  delivery: { type: Number, min: 0, default: 0 },
  taxRate: { type: Number, min: 0, default: 0 },
  tax: { type: Number, min: 0, default: 0 },
  total: { type: Number, min: 0, default: 0 },
  paidAmount: { type: Number, min: 0, default: 0 },
  paymentMode: { type: String, trim: true, default: "" },
  paymentStatus: { type: String, enum: ["Paid", "Partially paid", "Pending"], default: "Pending" },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true, collection: "Sales_Trn" });

salesTrnSchema.index({ location: 1, documentType: 1, documentDate: -1 });

module.exports = createTenantModel("SalesTrn", salesTrnSchema);
