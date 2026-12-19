const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const purchaseTrnSchema = new mongoose.Schema(
  {
    invoiceNumber: { type: String, required: true, unique: true, trim: true },
    invoiceGroupId: { type: String, required: true, unique: true, trim: true },
    documentType: {
      type: String,
      enum: ["Purchase Invoice", "Purchase Order", "Purchase Challan", "Purchase Return"],
      default: "Purchase Invoice",
      index: true,
    },
    transactionDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument", unique: true, sparse: true },
    transactionReturn: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionReturn", unique: true, sparse: true },
    sourceDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument" },
    convertedDocument: { type: mongoose.Schema.Types.ObjectId, ref: "TransactionDocument" },
    invoice: { type: mongoose.Schema.Types.ObjectId },
    invoiceModel: { type: String, enum: ["PurchaseTrn", "SalesTrn"] },
    status: {
      type: String,
      enum: ["Open", "Challan created", "Posted", "Fulfilled", "Invoiced", "Completed", "Cancelled"],
    },
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: "Vendor", required: true },
    vendorInvoiceNumber: { type: String, trim: true, default: "" },
    referenceNumber: { type: String, trim: true, default: "" },
    location: { type: mongoose.Schema.Types.ObjectId, ref: "StoreLocation" },
    purchaseDate: { type: Date, required: true },
    creditDueDate: { type: Date },
    lineCount: { type: Number, min: 0, default: 0 },
    amount: { type: Number, min: 0, default: 0 },
    taxAmount: { type: Number, min: 0, default: 0 },
    total: { type: Number, min: 0, default: 0 },
    paidAmount: { type: Number, min: 0, default: 0 },
    paymentStatus: { type: String, enum: ["Pending", "Partially paid", "Paid"], default: "Pending" },
  },
  { timestamps: true, collection: "Purchase_Trn" },
);

module.exports = createTenantModel("PurchaseTrn", purchaseTrnSchema);
