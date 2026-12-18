const mongoose = require("mongoose");
const { connection } = require("../config/superAdminDatabase");

const superAdminPasswordResetSchema = new mongoose.Schema({
  superAdmin: { type: mongoose.Schema.Types.ObjectId, ref: "SuperAdmin", required: true, unique: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true, collection: "superadminpasswordresets" });

module.exports = connection.model("SuperAdminPasswordReset", superAdminPasswordResetSchema);
