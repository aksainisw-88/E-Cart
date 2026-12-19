const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const purchaseDtlSchema = new mongoose.Schema(
  {
    purchaseTrn: { type: mongoose.Schema.Types.ObjectId, ref: "PurchaseTrn", required: true, index: true },
    documentType: {
      type: String,
      enum: ["Purchase Invoice", "Purchase Order", "Purchase Challan", "Purchase Return"],
      default: "Purchase Invoice",
      index: true,
    },
    purchase: { type: mongoose.Schema.Types.ObjectId, ref: "Purchase" },
    sourcePurchase: { type: mongoose.Schema.Types.ObjectId, ref: "Purchase" },
    sourceItemIndex: { type: Number, min: 0 },
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
    productName: { type: String, required: true, trim: true },
    variant: { type: String, trim: true, default: "" },
    batchNumber: { type: String, trim: true, default: "" },
    expiryDate: { type: Date },
    mrp: { type: Number, min: 0, default: 0 },
    rate: { type: Number, min: 0, default: 0 },
    quantity: { type: Number, required: true, min: 1 },
    freeQuantity: { type: Number, min: 0, default: 0 },
    unitCost: { type: Number, required: true, min: 0 },
    discount: { type: Number, min: 0, default: 0 },
    taxCode: { type: String, trim: true, default: "" },
    taxRate: { type: Number, min: 0, max: 100, default: 0 },
    taxAmount: { type: Number, min: 0, default: 0 },
    amount: { type: Number, min: 0, default: 0 },
    total: { type: Number, required: true, min: 0 },
    paidAmount: { type: Number, min: 0, default: 0 },
    paymentStatus: { type: String, enum: ["Pending", "Partially paid", "Paid"], default: "Pending" },
  },
  { timestamps: true, collection: "Purchase_Dtl", autoIndex: false },
);

purchaseDtlSchema.index({ purchase: 1 }, { unique: true, sparse: true });

module.exports = createTenantModel("PurchaseDtl", purchaseDtlSchema);
