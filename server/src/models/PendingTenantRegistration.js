const mongoose = require("mongoose");
const { connection } = require("../config/superAdminDatabase");

const databaseConfigSchema = new mongoose.Schema({
  encryptedUri: { type: String, required: true },
  iv: { type: String, required: true },
  authTag: { type: String, required: true },
  databaseName: { type: String, required: true, trim: true },
}, { _id: false });

const storeProfileSchema = new mongoose.Schema({
  businessType: { type: String, trim: true, default: "general" },
  businessSegmentId: { type: String, trim: true, uppercase: true, default: "" },
  businessSegmentCode: { type: String, trim: true, uppercase: true, default: "" },
  name: { type: String, trim: true, maxlength: 100, default: "" },
  tagline: { type: String, trim: true, maxlength: 160, default: "" },
  description: { type: String, trim: true, maxlength: 500, default: "" },
  logo: { type: String, trim: true, default: "" },
  phone: { type: String, trim: true, maxlength: 30, default: "" },
  email: { type: String, lowercase: true, trim: true, default: "" },
  address: { type: String, trim: true, maxlength: 200, default: "" },
  city: { type: String, trim: true, maxlength: 80, default: "" },
  deliveryPincode: { type: String, trim: true, maxlength: 6, default: "" },
  deliveryFee: { type: Number, min: 0, default: 49 },
  freeDeliveryAbove: { type: Number, min: 0, default: 999 },
  theme: { type: String, enum: ["teal", "blue", "emerald", "amber"], default: "teal" },
}, { _id: false });

const pendingTenantRegistrationSchema = new mongoose.Schema({
  tenantId: { type: String, required: true, unique: true, trim: true, lowercase: true },
  leadId: { type: String, trim: true, default: "" },
  slug: { type: String, trim: true, lowercase: true, default: undefined },
  databaseName: { type: String, required: true, unique: true, trim: true },
  businessName: { type: String, required: true, trim: true, maxlength: 120 },
  businessType: { type: String, trim: true, default: "" },
  adminName: { type: String, required: true, trim: true, maxlength: 80 },
  adminEmail: { type: String, required: true, lowercase: true, trim: true },
  adminUserId: { type: mongoose.Schema.Types.ObjectId, default: null },
  storeProfile: { type: storeProfileSchema, default: null },
  databaseConfig: { type: databaseConfigSchema, default: null },
  ownerPhone: { type: String, trim: true, maxlength: 30, default: "" },
  phone: { type: String, trim: true, maxlength: 30, default: "" },
  storeEmail: { type: String, lowercase: true, trim: true, default: "" },
  address: { type: String, trim: true, maxlength: 200, default: "" },
  city: { type: String, trim: true, maxlength: 80, default: "" },
  storeLogo: { type: String, trim: true, default: "" },
  theme: { type: String, trim: true, default: "teal" },
  status: { type: String, enum: ["Pending"], default: "Pending" },
}, { timestamps: true, collection: "pendingtenantregistrations" });

pendingTenantRegistrationSchema.index({ adminEmail: 1 }, { unique: true });
pendingTenantRegistrationSchema.index({ slug: 1 }, { unique: true, sparse: true });

module.exports = connection.model("PendingTenantRegistration", pendingTenantRegistrationSchema);
