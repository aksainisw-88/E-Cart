const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const documentTypes = [
  "Purchase Invoice",
  "Purchase Challan",
  "Purchase Order",
  "Purchase Return",
  "Payment Entry",
  "Customer Order",
  "Sales Invoice",
  "Sales Challan",
  "Sales Order",
  "Sales Return",
  "Receipt Entry",
  "Replacement",
];

const transactionSeriesSchema = new mongoose.Schema({
  location: { type: mongoose.Schema.Types.ObjectId, ref: "StoreLocation", required: true },
  documentType: { type: String, enum: documentTypes, required: true },
  financialYear: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
  prefix: { type: String, required: true, trim: true, uppercase: true, minlength: 1, maxlength: 32 },
  nextNumber: { type: Number, required: true, min: 1, default: 1 },
  numberPadding: { type: Number, required: true, min: 1, max: 12, default: 6 },
  active: { type: Boolean, default: true },
}, { timestamps: true });

transactionSeriesSchema.index({ location: 1, documentType: 1, financialYear: 1 }, { unique: true });
transactionSeriesSchema.index({ financialYear: 1, prefix: 1 }, { unique: true });

module.exports = createTenantModel("TransactionSeries", transactionSeriesSchema);
