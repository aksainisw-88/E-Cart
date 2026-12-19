const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const vendorPaymentSchema = new mongoose.Schema(
  {
    paymentNumber: { type: String, trim: true, default: "" },
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: "Vendor", required: true },
    purchase: { type: mongoose.Schema.Types.ObjectId, ref: "Purchase" },
    purchaseTrn: { type: mongoose.Schema.Types.ObjectId, ref: "PurchaseTrn" },
    settlementEntry: { type: mongoose.Schema.Types.ObjectId, ref: "SettlementEntry" },
    location: { type: mongoose.Schema.Types.ObjectId, ref: "StoreLocation" },
    amount: { type: Number, required: true, min: 0.01 },
    paymentMode: { type: String, enum: ["Cash", "UPI", "Card", "Bank transfer", "Cheque"], default: "Cash" },
    paymentDate: { type: Date, required: true },
    notes: { type: String, trim: true, default: "" },
  },
  { timestamps: true },
);

module.exports = createTenantModel("VendorPayment", vendorPaymentSchema);
