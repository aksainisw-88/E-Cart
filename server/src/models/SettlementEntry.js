const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const allocationSchema = new mongoose.Schema({
  purchaseTrn: { type: mongoose.Schema.Types.ObjectId, ref: "PurchaseTrn" },
  posSale: { type: mongoose.Schema.Types.ObjectId, ref: "PosSale" },
  invoiceNumber: { type: String, required: true, trim: true },
  amount: { type: Number, required: true, min: 0.01 },
}, { _id: false });

const settlementEntrySchema = new mongoose.Schema({
  documentNumber: { type: String, required: true, unique: true, trim: true },
  documentType: { type: String, required: true, enum: ["Payment Entry", "Receipt Entry"], index: true },
  location: { type: mongoose.Schema.Types.ObjectId, ref: "StoreLocation", required: true, index: true },
  vendor: { type: mongoose.Schema.Types.ObjectId, ref: "Vendor" },
  customer: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  partyName: { type: String, trim: true, default: "" },
  paymentMode: { type: String, enum: ["Cash", "UPI", "Card", "Bank transfer", "Cheque", "Online"], required: true },
  entryDate: { type: Date, required: true },
  amount: { type: Number, required: true, min: 0.01 },
  notes: { type: String, trim: true, maxlength: 500, default: "" },
  allocations: { type: [allocationSchema], required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true });

settlementEntrySchema.index({ location: 1, documentType: 1, entryDate: -1 });

module.exports = createTenantModel("SettlementEntry", settlementEntrySchema);
