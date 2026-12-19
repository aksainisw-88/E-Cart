const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const salesDtlSchema = new mongoose.Schema({
  salesTrn: { type: mongoose.Schema.Types.ObjectId, ref: "SalesTrn", required: true, index: true },
  documentType: {
    type: String,
    required: true,
    enum: ["Sales Invoice", "Sales Order", "Sales Challan", "Sales Return", "Replacement"],
    index: true,
  },
  sourceItemIndex: { type: Number, min: 0 },
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  purchase: { type: mongoose.Schema.Types.ObjectId, ref: "Purchase" },
  productName: { type: String, required: true, trim: true },
  variant: { type: String, trim: true, default: "" },
  batchNumber: { type: String, trim: true, default: "" },
  expiryDate: { type: Date },
  mrp: { type: Number, min: 0, default: 0 },
  unit: { type: String, trim: true, default: "unit" },
  unitPrice: { type: Number, required: true, min: 0 },
  taxCode: { type: String, trim: true, default: "" },
  taxRate: { type: Number, min: 0, max: 100, default: 0 },
  taxAmount: { type: Number, min: 0, default: 0 },
  quantity: { type: Number, required: true, min: 0 },
  freeQuantity: { type: Number, min: 0, default: 0 },
  discount: { type: Number, min: 0, default: 0 },
  amount: { type: Number, min: 0, default: 0 },
  total: { type: Number, min: 0, default: 0 },
}, { timestamps: true, collection: "Sales_Dtl" });

salesDtlSchema.index({ salesTrn: 1, createdAt: 1 });
salesDtlSchema.index({ product: 1, createdAt: -1 });

module.exports = createTenantModel("SalesDtl", salesDtlSchema);
