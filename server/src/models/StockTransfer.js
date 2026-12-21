const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const stockTransferSchema = new mongoose.Schema({
  transferNumber: { type: String, required: true, unique: true, trim: true },
  sourceLocation: { type: mongoose.Schema.Types.ObjectId, ref: "StoreLocation", required: true, index: true },
  destinationLocation: { type: mongoose.Schema.Types.ObjectId, ref: "StoreLocation", required: true, index: true },
  transferDate: { type: Date, required: true, default: Date.now },
  notes: { type: String, trim: true, maxlength: 500, default: "" },
  status: { type: String, enum: ["Completed", "Cancelled"], default: "Completed", index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  lineCount: { type: Number, min: 1, required: true },
}, { timestamps: true, collection: "StockTransfer_Trn" });

stockTransferSchema.index({ transferDate: -1, createdAt: -1 });
module.exports = createTenantModel("StockTransfer", stockTransferSchema);
