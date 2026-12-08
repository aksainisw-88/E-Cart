const mongoose = require("mongoose");
const { connection } = require("../config/superAdminDatabase");

const databaseConfigSchema = new mongoose.Schema({
  encryptedUri: { type: String, required: true },
  iv: { type: String, required: true },
  authTag: { type: String, required: true },
  databaseName: { type: String, required: true, trim: true },
}, { _id: false });

const tenantSchema = new mongoose.Schema({
  tenantId: { type: String, required: true, unique: true, trim: true, lowercase: true },
  slug: { type: String, trim: true, lowercase: true, default: undefined },
  databaseName: { type: String, required: true, unique: true, trim: true },
  businessName: { type: String, required: true, trim: true, maxlength: 120 },
  businessType: { type: String, trim: true, default: "" },
  adminEmail: { type: String, required: true, lowercase: true, trim: true },
  databaseConfig: { type: databaseConfigSchema, default: null },
  subscription: { type: mongoose.Schema.Types.ObjectId, ref: "Subscription", required: true, unique: true },
  status: { type: String, enum: ["PendingActivation", "Active", "Suspended"], default: "Active" },
}, { timestamps: true, collection: "tenants" });

tenantSchema.index({ adminEmail: 1, tenantId: 1 }, { unique: true });
tenantSchema.index({ slug: 1 }, { unique: true, sparse: true });

module.exports = connection.model("Tenant", tenantSchema);
