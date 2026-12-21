const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const stockTransferDtlSchema = new mongoose.Schema({
  transfer: { type: mongoose.Schema.Types.ObjectId, ref: "StockTransfer", required: true, index: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true, index: true },
  productName: { type: String, required: true, trim: true },
  variant: { type: String, trim: true, default: "" },
  quantity: { type: Number, required: true, min: 1 },
}, { timestamps: true, collection: "StockTransfer_Dtl" });

module.exports = createTenantModel("StockTransferDtl", stockTransferDtlSchema);
