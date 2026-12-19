const mongoose = require("mongoose");
const { createTenantModel } = require("../utils/tenantDatabase");

const vendorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, trim: true, default: "" },
    email: { type: String, trim: true, lowercase: true, default: "" },
    address: { type: String, trim: true, default: "" },
    creditDays: { type: Number, min: 0, default: 30 },
    creditAmount: { type: Number, min: 0, default: 0 },
    overdueDays: { type: Number, min: 0, default: 0 },
    pendingAmount: { type: Number, min: 0, default: 0 },
  },
  { timestamps: true },
);

module.exports = createTenantModel("Vendor", vendorSchema);
