const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const express = require("express");
const fs = require("fs/promises");
const mongoose = require("mongoose");
const path = require("path");
const { z } = require("zod");
const User = require("../models/User");
const Product = require("../models/Product");
const ProductCategory = require("../models/ProductCategory");
const Order = require("../models/Order");
const PosSale = require("../models/PosSale");
const Purchase = require("../models/Purchase");
const PurchaseTrn = require("../models/PurchaseTrn");
const PurchaseDtl = require("../models/PurchaseDtl");
const SalesTrn = require("../models/SalesTrn");
const SalesDtl = require("../models/SalesDtl");
const PurchaseAdjustment = require("../models/PurchaseAdjustment");
const Vendor = require("../models/Vendor");
const VendorPayment = require("../models/VendorPayment");
const Offer = require("../models/Offer");
const StoreLocation = require("../models/StoreLocation");
const StoreSettings = require("../models/StoreSettings");
const Subscription = require("../models/Subscription");
const SupportTicket = require("../models/SupportTicket");
const SignupOtp = require("../models/SignupOtp");
const PasswordReset = require("../models/PasswordReset");
const InventoryResetOtp = require("../models/InventoryResetOtp");
const StoreResetOtp = require("../models/StoreResetOtp");
const { sendInventoryResetCode, sendStoreResetCode } = require("../utils/email");
const { createClientCredential, deleteClientCredential, renameClientCredential } = require("../utils/clientCredentials");
const { getCurrentTenantId } = require("../utils/tenantDatabase");

const router = express.Router();
const menuPermissionSchema = z.array(z.enum([
  "/admin",
  "/admin/reports",
  "/admin/sales-transactions",
  "/admin/products",
  "/admin/inventory",
  "/admin/stock-transfers",
  "/admin/categories",
  "/admin/tax-categories",
  "/admin/users",
  "/admin/customers",
  "/admin/orders",
  "/admin/returns",
  "/admin/pos",
  "/admin/purchase-entry",
  "/admin/transaction-series",
  "/admin/vendors",
  "/admin/payments",
  "/admin/store",
  "/admin/testimonials",
  "/admin/hero-slider",
  "/admin/store/delivery",
  "/admin/offers",
  "/admin/support",
  "/admin/settings",
  "/admin/stores",
  "/admin/transaction-returns",
])).max(25);
const adminOnlyMenus = ["/admin", "/admin/tax-categories", "/admin/transaction-series", "/admin/users", "/admin/store", "/admin/stores", "/admin/testimonials", "/admin/hero-slider", "/admin/store/delivery", "/admin/offers", "/admin/support", "/admin/settings"];
const withRoleMenuValidation = (schema) => schema.superRefine((data, context) => {
  if (data.role === "admin") return;
  if (data.role === "user" && !data.locationId) {
    context.addIssue({ code: "custom", path: ["locationId"], message: "Assign a store location to this staff user." });
  }
  data.menuPermissions.forEach((permission, index) => {
    if (adminOnlyMenus.includes(permission)) {
      context.addIssue({ code: "custom", path: ["menuPermissions", index], message: "This menu is only available to admin users." });
    }
  });
});
const userLocationSchema = z.string().regex(/^[a-f\d]{24}$/i).or(z.literal("")).default("");
const userSchema = withRoleMenuValidation(z.object({ name: z.string().trim().min(2).max(80), email: z.string().email(), password: z.string().min(8).max(128), role: z.enum(["admin", "manager", "user"]), locationId: userLocationSchema, menuPermissions: menuPermissionSchema }));
const editSchema = withRoleMenuValidation(z.object({ name: z.string().trim().min(2).max(80), email: z.string().email(), role: z.enum(["admin", "manager", "user"]), locationId: userLocationSchema, menuPermissions: menuPermissionSchema }));
const inventoryResetConfirmSchema = z.object({ otp: z.string().regex(/^\d{6}$/) });
const storeResetConfirmSchema = z.object({ otp: z.string().regex(/^\d{6}$/) });
const hashInventoryResetOtp = (userId, otp, secret) => crypto.createHmac("sha256", secret).update(`${userId}:${otp}`).digest("hex");
const hashStoreResetOtp = (userId, otp, secret) => crypto.createHmac("sha256", secret).update(`store:${userId}:${otp}`).digest("hex");
const maskEmail = (email) => {
  const [name, domain] = String(email || "").split("@");
  return name && domain ? `${name.slice(0, 1)}${"*".repeat(Math.max(2, name.length - 1))}@${domain}` : "your admin email";
};
const isLocalDevelopmentOrigin = (origin) => /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(origin || "");
const clearUploadDirectory = async (directory) => {
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  await Promise.all(entries.map((entry) => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? fs.rm(target, { recursive: true, force: true }) : fs.unlink(target);
  }));
};
const zeroInventoryStock = async () => {
  const products = await Product.updateMany({}, [{ $set: {
    stock: 0,
    locationStock: { $map: { input: { $ifNull: ["$locationStock", []] }, as: "location", in: { $mergeObjects: ["$$location", { quantity: 0 }] } } },
    variants: { $map: { input: { $ifNull: ["$variants", []] }, as: "variant", in: { $mergeObjects: ["$$variant", { locationStock: { $map: { input: { $ifNull: ["$$variant.locationStock", []] }, as: "stock", in: { $mergeObjects: ["$$stock", { quantity: 0 }] } } } }] } } },
  } }]);
  const batches = await Purchase.updateMany({ remainingQuantity: { $ne: 0 } }, { $set: { remainingQuantity: 0 } });
  return { products: products.matchedCount, batches: batches.modifiedCount };
};

router.post("/inventory-reset/otp", async (request, response, next) => {
  try {
    const admin = await User.findOne({ _id: request.user.id, role: "admin" }).select("email status");
    if (!admin?.email || admin.status === "Blocked") return response.status(403).json({ success: false, message: "An active admin account is required to reset inventory." });
    const existing = await InventoryResetOtp.findOne({ user: admin._id }).select("createdAt").lean();
    if (existing && Date.now() - new Date(existing.createdAt).getTime() < 60_000) {
      return response.status(429).json({ success: false, message: "Wait one minute before requesting another reset code." });
    }
    const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    const env = request.app.locals.env;
    const sent = await sendInventoryResetCode(admin.email, otp, env, { allowFallback: true });
    await InventoryResetOtp.findOneAndUpdate(
      { user: admin._id },
      { otpHash: hashInventoryResetOtp(admin._id, otp, env.JWT_SECRET), attempts: 0, expiresAt: new Date(Date.now() + 10 * 60_000) },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    response.json({
      success: true,
      message: sent ? `Reset code sent to ${maskEmail(admin.email)}. It expires in 10 minutes.` : "Email is not configured. Use the one-time fallback code shown below; it expires in 10 minutes.",
      ...(!sent ? { fallbackOtp: otp } : {}),
    });
  } catch (error) {
    if (error.message === "Email delivery is not configured.") return response.status(503).json({ success: false, message: "Admin email delivery is not configured. Set SMTP_HOST, SMTP_USER, SMTP_PASS, and SMTP_FROM (or use SMTP_USER as the sender) in the Render API environment, then redeploy." });
    next(error);
  }
});

router.post("/inventory-reset/confirm", async (request, response, next) => {
  try {
    const parsed = inventoryResetConfirmSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Enter the 6-digit reset code." });
    const admin = await User.findOne({ _id: request.user.id, role: "admin" }).select("_id status");
    if (!admin || admin.status === "Blocked") return response.status(403).json({ success: false, message: "An active admin account is required to reset inventory." });
    const challenge = await InventoryResetOtp.findOne({ user: admin._id, expiresAt: { $gt: new Date() } });
    if (!challenge) return response.status(400).json({ success: false, message: "Reset code is invalid or expired. Request a new code." });
    if (challenge.attempts >= 5) {
      await challenge.deleteOne();
      return response.status(429).json({ success: false, message: "Too many incorrect codes. Request a new code." });
    }
    const expected = Buffer.from(challenge.otpHash, "hex");
    const submitted = Buffer.from(hashInventoryResetOtp(admin._id, parsed.data.otp, request.app.locals.env.JWT_SECRET), "hex");
    if (submitted.length !== expected.length || !crypto.timingSafeEqual(submitted, expected)) {
      challenge.attempts += 1;
      await challenge.save();
      if (challenge.attempts >= 5) await challenge.deleteOne();
      return response.status(400).json({ success: false, message: "The reset code is incorrect." });
    }

    let resultCounts;
    try {
      const currentChallenge = await InventoryResetOtp.findOne({ _id: challenge._id, user: admin._id, expiresAt: { $gt: new Date() } }).select("otpHash").lean();
      if (!currentChallenge || currentChallenge.otpHash !== challenge.otpHash) {
        return response.status(400).json({ success: false, message: "Reset code was already used or expired. Request a new code." });
      }

      // Setting quantities to zero is idempotent, so an interrupted reset can safely be retried.
      // Keep the OTP until both stock updates finish; this also works on MongoDB standalone deployments.
      resultCounts = await zeroInventoryStock();
      await InventoryResetOtp.deleteOne({ _id: challenge._id, user: admin._id, otpHash: challenge.otpHash });
    } catch (error) {
      console.error("Inventory reset failed:", error);
      return response.status(503).json({
        success: false,
        message: "Inventory reset could not finish because a database update failed. Any completed stock updates are safe to retry; use this code again, or request a new one if it has expired or was consumed.",
      });
    }
    response.json({ success: true, message: "Inventory quantities were reset to zero. Store records and transaction history were preserved.", data: resultCounts });
  } catch (error) { next(error); }
});

router.post("/store-reset/otp", async (request, response, next) => {
  try {
    const admin = await User.findOne({ _id: request.user.id, role: "admin" }).select("email status");
    if (!admin?.email || admin.status === "Blocked") return response.status(403).json({ success: false, message: "An active admin account is required to reset store data." });
    const existing = await StoreResetOtp.findOne({ user: admin._id }).select("createdAt").lean();
    if (existing && Date.now() - new Date(existing.createdAt).getTime() < 60_000) {
      return response.status(429).json({ success: false, message: "Wait one minute before requesting another store reset code." });
    }
    const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    const sent = await sendStoreResetCode(admin.email, otp, request.app.locals.env, { allowDevelopmentFallback: isLocalDevelopmentOrigin(request.get("origin")) });
    await StoreResetOtp.findOneAndUpdate(
      { user: admin._id },
      { otpHash: hashStoreResetOtp(admin._id, otp, request.app.locals.env.JWT_SECRET), attempts: 0, expiresAt: new Date(Date.now() + 10 * 60_000) },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    response.json({ success: true, message: `Store reset code sent to ${maskEmail(admin.email)}. It expires in 10 minutes.`, ...(!sent ? { developmentOtp: otp } : {}) });
  } catch (error) {
    if (error.message === "Email delivery is not configured.") return response.status(503).json({ success: false, message: "Admin email delivery is not configured. Set SMTP_HOST, SMTP_USER, SMTP_PASS, and SMTP_FROM (or use SMTP_USER as the sender) in the Render API environment, then redeploy." });
    next(error);
  }
});

router.post("/store-reset/confirm", async (request, response, next) => {
  try {
    const parsed = storeResetConfirmSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Enter the 6-digit store reset code." });
    const admin = await User.findOne({ _id: request.user.id, role: "admin" }).select("_id status");
    if (!admin || admin.status === "Blocked") return response.status(403).json({ success: false, message: "An active admin account is required to reset store data." });
    const challenge = await StoreResetOtp.findOne({ user: admin._id, expiresAt: { $gt: new Date() } });
    if (!challenge) return response.status(400).json({ success: false, message: "Store reset code is invalid or expired. Request a new code." });
    if (challenge.attempts >= 5) {
      await challenge.deleteOne();
      return response.status(429).json({ success: false, message: "Too many incorrect codes. Request a new store reset code." });
    }
    const expected = Buffer.from(challenge.otpHash, "hex");
    const submitted = Buffer.from(hashStoreResetOtp(admin._id, parsed.data.otp, request.app.locals.env.JWT_SECRET), "hex");
    if (submitted.length !== expected.length || !crypto.timingSafeEqual(submitted, expected)) {
      challenge.attempts += 1;
      await challenge.save();
      if (challenge.attempts >= 5) await challenge.deleteOne();
      return response.status(400).json({ success: false, message: "The store reset code is incorrect." });
    }

    const session = await mongoose.startSession();
    let resetCounts;
    try {
      await session.withTransaction(async () => {
        const currentChallenge = await StoreResetOtp.findOne({ _id: challenge._id, user: admin._id, expiresAt: { $gt: new Date() } }).session(session);
        if (!currentChallenge || currentChallenge.otpHash !== challenge.otpHash) {
          throw Object.assign(new Error("Store reset code was already used or expired. Request a new code."), { statusCode: 400 });
        }
        await StoreResetOtp.deleteMany({}, { session });
        await InventoryResetOtp.deleteMany({}, { session });
        const customers = await User.deleteMany({ role: "customer" }, { session });
        const orders = await Order.deleteMany({}, { session });
        const posSales = await PosSale.deleteMany({}, { session });
        const purchaseDetails = await PurchaseDtl.deleteMany({}, { session });
        const purchaseTransactions = await PurchaseTrn.deleteMany({}, { session });
        const salesDetails = await SalesDtl.deleteMany({}, { session });
        const salesTransactions = await SalesTrn.deleteMany({}, { session });
        const purchases = await Purchase.deleteMany({}, { session });
        const purchaseAdjustments = await PurchaseAdjustment.deleteMany({}, { session });
        const vendors = await Vendor.deleteMany({}, { session });
        const vendorPayments = await VendorPayment.deleteMany({}, { session });
        const products = await Product.deleteMany({}, { session });
        const categories = await ProductCategory.deleteMany({}, { session });
        const offers = await Offer.deleteMany({}, { session });
        const storeLocations = await StoreLocation.deleteMany({}, { session });
        const storeSettings = await StoreSettings.deleteMany({}, { session });
        const supportTickets = await SupportTicket.deleteMany({}, { session });
        await SignupOtp.deleteMany({}, { session });
        await PasswordReset.deleteMany({}, { session });
        resetCounts = {
          customers: customers.deletedCount,
          orders: orders.deletedCount,
          posSales: posSales.deletedCount,
          purchaseTransactions: purchaseTransactions.deletedCount,
          purchaseDetails: purchaseDetails.deletedCount,
          salesTransactions: salesTransactions.deletedCount,
          salesDetails: salesDetails.deletedCount,
          purchases: purchases.deletedCount,
          purchaseAdjustments: purchaseAdjustments.deletedCount,
          vendors: vendors.deletedCount,
          vendorPayments: vendorPayments.deletedCount,
          products: products.deletedCount,
          categories: categories.deletedCount,
          offers: offers.deletedCount,
          storeLocations: storeLocations.deletedCount,
          storeSettings: storeSettings.deletedCount,
          supportTickets: supportTickets.deletedCount,
        };
      });
    } catch (error) {
      const transactionUnsupported = error.code === 20 || error.codeName === "IllegalOperation" || /transactions are not supported|replica set/i.test(error.message || "");
      if (transactionUnsupported) return response.status(503).json({ success: false, message: "Store reset requires MongoDB transaction support. Configure MongoDB as a replica set and try again." });
      if (error.statusCode) return response.status(error.statusCode).json({ success: false, message: error.message });
      return next(error);
    } finally {
      await session.endSession();
    }

    let mediaCleared = true;
    try {
      await Promise.all([
        clearUploadDirectory(path.join(__dirname, "../../uploads/products")),
        clearUploadDirectory(path.join(__dirname, "../../uploads/store")),
      ]);
    } catch {
      mediaCleared = false;
    }
    response.json({
      success: true,
      message: mediaCleared
        ? "Store business data and uploaded product/store media were reset. Admin and staff accounts were preserved."
        : "Store records were reset, but some uploaded files could not be removed.",
      data: { ...resetCounts, mediaCleared },
    });
  } catch (error) { next(error); }
});

router.get("/", async (request, response, next) => {
  try {
    const users = await User.find({ role: { $in: ["admin", "manager", "user"] } }).select("name email role status menuPermissions location createdAt updatedAt").populate("location", "name city").sort({ createdAt: -1 });
    response.json({ success: true, data: users });
  } catch (error) { next(error); }
});

router.post("/", async (request, response, next) => {
  try {
    const parsed = userSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the user details and menu access." });
    const data = parsed.data;
    const email = data.email.toLowerCase();
    if (await User.exists({ email })) return response.status(409).json({ success: false, message: "A user with this email already exists." });
    const location = data.locationId ? await StoreLocation.findOne({ _id: data.locationId, active: true }).select("_id").lean() : null;
    if (data.locationId && !location) return response.status(400).json({ success: false, message: "Select an active store location." });
    const passwordHash = await bcrypt.hash(data.password, 12);
    const user = await User.create({
      name: data.name,
      email,
      password: passwordHash,
      role: data.role,
      location: location?._id || null,
      menuPermissions: data.menuPermissions,
      subscriptionOwner: data.role === "admin" ? null : request.user.id,
    });
    try {
      await createClientCredential(email, passwordHash, request.app.locals.env);
    } catch (error) {
      await User.deleteOne({ _id: user._id });
      throw error;
    }
    await user.populate("location", "name city");
    response.status(201).json({ success: true, data: { _id: user._id, name: user.name, email: user.email, role: user.role, status: user.status, menuPermissions: user.menuPermissions, location: user.location } });
  } catch (error) { next(error); }
});

router.put("/:id", async (request, response, next) => {
  try {
    const parsed = editSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the user details and menu access." });
    const data = parsed.data;
    const location = data.locationId ? await StoreLocation.findOne({ _id: data.locationId, active: true }).select("_id").lean() : null;
    if (data.locationId && !location) return response.status(400).json({ success: false, message: "Select an active store location." });
    const user = await User.findOne({ _id: request.params.id, role: { $in: ["admin", "manager", "user"] } });
    if (!user) return response.status(404).json({ success: false, message: "Admin user not found" });
    if (user.email !== data.email.toLowerCase() && await Subscription.exists({ email: user.email })) {
      return response.status(409).json({ success: false, message: "This admin email is bound to a subscription. Contact the platform administrator to transfer the license before changing it." });
    }
    const newEmail = data.email.toLowerCase();
    if (user.email !== newEmail) {
      const previousEmail = user.email;
      await renameClientCredential(previousEmail, newEmail, request.app.locals.env, getCurrentTenantId());
      try {
        Object.assign(user, { name: data.name, email: newEmail, role: data.role, location: location?._id || null, menuPermissions: data.menuPermissions });
        user.subscriptionOwner = data.role === "admin" ? null : (user.subscriptionOwner || request.user.id);
        await user.save();
      } catch (error) {
        await renameClientCredential(newEmail, previousEmail, request.app.locals.env, getCurrentTenantId());
        throw error;
      }
    } else {
      Object.assign(user, { name: data.name, role: data.role, location: location?._id || null, menuPermissions: data.menuPermissions });
      user.subscriptionOwner = data.role === "admin" ? null : (user.subscriptionOwner || request.user.id);
      await user.save();
    }
    await user.populate("location", "name city");
    response.json({ success: true, data: user });
  } catch (error) { next(error); }
});

router.patch("/:id/status", async (request, response, next) => {
  try {
    const user = await User.findOneAndUpdate({ _id: request.params.id, role: { $in: ["admin", "manager", "user"] } }, { status: request.body.status }, { new: true, runValidators: true }).select("name email role status");
    if (!user) return response.status(404).json({ success: false, message: "Admin user not found" });
    response.json({ success: true, data: user });
  } catch (error) { next(error); }
});

router.delete("/:id", async (request, response, next) => {
  try {
    if (request.params.id === request.user.id) return response.status(400).json({ success: false, message: "You cannot delete your own admin account." });
    const user = await User.findOneAndDelete({ _id: request.params.id, role: { $in: ["admin", "manager", "user"] } });
    if (!user) return response.status(404).json({ success: false, message: "Admin user not found" });
    await deleteClientCredential(user.email, request.app.locals.env, getCurrentTenantId());
    response.json({ success: true, message: "Admin user deleted" });
  } catch (error) { next(error); }
});

module.exports = router;
