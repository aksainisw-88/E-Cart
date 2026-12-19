const crypto = require("crypto");
const express = require("express");
const { z } = require("zod");

const Subscription = require("../models/Subscription");
const SubscriptionPlan = require("../models/SubscriptionPlan");
const SubscriptionRequest = require("../models/SubscriptionRequest");
const User = require("../models/User");
const StoreSettings = require("../models/StoreSettings");
const PendingTenantRegistration = require("../models/PendingTenantRegistration");
const Tenant = require("../models/Tenant");
const { requireAuth, requireRole } = require("../middleware/auth");
const { requireSuperAdminDatabase } = require("../config/superAdminDatabase");
const {
  getBillingDays,
  getSubscriptionForUser,
  isExpiredTrialSubscription,
  today,
} = require("../utils/subscription");
const { getClientDeploymentId } = require("../utils/clientCredentials");
const { getCurrentTenantId } = require("../utils/tenantDatabase");

const router = express.Router();
router.use(requireSuperAdminDatabase);
const freeTrialPlanId = "free-trial";
const freeTrialPlan = {
  id: freeTrialPlanId,
  name: "15-Day Free Trial",
  description: "Try E-Cart free for 15 days. Super Admin approval is required.",
  billingDays: 15,
  billingInterval: "yearly",
  price: 0,
  featured: false,
  isTrial: true,
};
const activationSchema = z.object({
  registrationNumber: z.string().trim().min(5).max(40),
  licenseKey: z.string().trim().min(8).max(80),
});
const purchaseRequestSchema = z.object({
  name: z.string().trim().min(2).max(80),
  business: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30).default(""),
  planId: z.union([z.literal(freeTrialPlanId), z.string().regex(/^[a-f\d]{24}$/i)]).optional(),
  plan: z.string().trim().min(1).max(80).default("Annual"),
  notes: z.string().trim().max(500).default(""),
});
const publicPlan = (plan) => ({
  id: plan._id.toString(),
  name: plan.name,
  description: plan.description,
  billingDays: getBillingDays(plan.billingDays, plan.billingInterval),
  billingInterval: plan.billingInterval,
  price: plan.price,
  featured: plan.featured,
  isTrial: Boolean(plan.isTrial),
});
const publicPurchaseRequest = (purchaseRequest) => ({
  id: purchaseRequest._id.toString(),
  name: purchaseRequest.name,
  business: purchaseRequest.business,
  email: purchaseRequest.email,
  ownerPhone: purchaseRequest.ownerPhone,
  phone: purchaseRequest.phone,
  storeEmail: purchaseRequest.storeEmail,
  businessType: purchaseRequest.businessType,
  address: purchaseRequest.address,
  city: purchaseRequest.city,
  storeLogo: purchaseRequest.storeLogo,
  theme: purchaseRequest.theme,
  plan: purchaseRequest.plan,
  isTrial: Boolean(purchaseRequest.isTrial),
  planId: purchaseRequest.planId?.toString() || "",
  billingDays: getBillingDays(purchaseRequest.billingDays, purchaseRequest.billingInterval),
  billingInterval: purchaseRequest.billingInterval,
  planPrice: purchaseRequest.planPrice,
  notes: purchaseRequest.notes,
  status: purchaseRequest.status,
  requestedAt: purchaseRequest.requestedAt,
  reviewedAt: purchaseRequest.reviewedAt,
});

router.get("/status", requireAuth, async (request, response, next) => {
  try {
    const user = await User.findById(request.user.id).select("role email subscriptionOwner").lean();
    if (!user || !["admin", "manager", "user"].includes(user.role)) {
      return response.status(403).json({ success: false, message: "An admin account is required to view subscription status." });
    }
    return response.json({ success: true, data: await getSubscriptionForUser(user) });
  } catch (error) {
    return next(error);
  }
});

router.get("/plans", requireAuth, requireRole("admin"), async (request, response, next) => {
  try {
    const user = await User.findById(request.user.id).select("email").lean();
    if (!user) return response.status(403).json({ success: false, message: "An active customer admin account is required." });
    const [plans, existingSubscription] = await Promise.all([
      SubscriptionPlan.find({ active: true })
      .sort({ featured: -1, price: 1, name: 1 })
        .lean(),
      Subscription.exists({ email: user.email }),
    ]);
    const data = plans.map(publicPlan);
    if (!existingSubscription) data.push(freeTrialPlan);
    return response.json({ success: true, data });
  } catch (error) {
    return next(error);
  }
});

router.get("/request", requireAuth, requireRole("admin"), async (request, response, next) => {
  try {
    const user = await User.findById(request.user.id).select("name email phone role status").lean();
    if (!user || user.status === "Blocked") {
      return response.status(403).json({ success: false, message: "An active customer admin account is required." });
    }
    const purchaseRequest = await SubscriptionRequest.findOne({ email: user.email }).sort({ createdAt: -1 }).lean();
    const store = await StoreSettings.findOne({ key: "default" }).select("name phone").lean();
    return response.json({
      success: true,
      data: purchaseRequest ? publicPurchaseRequest(purchaseRequest) : null,
      store: store ? { name: store.name, phone: store.phone } : null,
    });
  } catch (error) {
    return next(error);
  }
});

router.post("/request", requireAuth, requireRole("admin"), async (request, response, next) => {
  let adminEmail = "";
  try {
    const parsed = purchaseRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the purchase request details." });
    }
    const user = await User.findById(request.user.id).select("name email phone role status").lean();
    if (!user || user.status === "Blocked") {
      return response.status(403).json({ success: false, message: "An active customer admin account is required." });
    }
    adminEmail = user.email;
    const existingSubscription = await Subscription.findOne({ email: user.email }).lean();
    const expiredTrial = isExpiredTrialSubscription(existingSubscription);
    if (existingSubscription && !expiredTrial) {
      return response.status(409).json({ success: false, message: "A subscription already exists for this admin email. Contact the platform administrator for renewal or license support." });
    }
    if (expiredTrial && !parsed.data.planId) {
      return response.status(400).json({ success: false, message: "Select an active monthly or yearly plan to continue after your free trial." });
    }
    if (expiredTrial && (parsed.data.planId === freeTrialPlanId || parsed.data.plan === freeTrialPlan.name)) {
      return response.status(409).json({ success: false, message: "Your free trial has ended. Select a monthly or yearly plan to continue." });
    }
    const tenantId = getCurrentTenantId();
    const pendingTenant = tenantId
      ? await PendingTenantRegistration.findOne({ tenantId, adminEmail: user.email, status: "Pending" })
      : null;
    const existingTenant = tenantId
      ? await Tenant.findOne({ tenantId, adminEmail: user.email })
      : null;
    const store = tenantId ? await StoreSettings.findOne({ key: "default" }).lean() : null;
    if (existingSubscription
      && (existingSubscription.tenantId || tenantId)
      && existingSubscription.tenantId !== tenantId) {
      return response.status(409).json({ success: false, message: "This account does not match the tenant assigned to its expired trial." });
    }
    if (tenantId && (!store || !(existingTenant || pendingTenant?.databaseConfig?.encryptedUri))) {
      return response.status(400).json({ success: false, message: "Complete store and database setup before requesting subscription approval." });
    }
    let planDetails = {
      plan: parsed.data.plan,
      planId: null,
      billingDays: 365,
      billingInterval: "yearly",
      planPrice: null,
      isTrial: false,
    };
    if (parsed.data.planId === freeTrialPlanId) {
      if (parsed.data.plan !== freeTrialPlan.name) {
        return response.status(400).json({ success: false, message: "Refresh the available plans and select the free trial option." });
      }
      planDetails = {
        plan: freeTrialPlan.name,
        planId: null,
        billingDays: freeTrialPlan.billingDays,
        billingInterval: freeTrialPlan.billingInterval,
        planPrice: 0,
        isTrial: true,
      };
    } else if (parsed.data.planId) {
      const plan = await SubscriptionPlan.findOne({ _id: parsed.data.planId, active: true }).lean();
      if (!plan) {
        return response.status(400).json({ success: false, message: "That subscription plan is no longer available. Refresh the plans and choose an active plan." });
      }
      planDetails = {
        plan: plan.name,
        planId: plan._id,
        billingDays: getBillingDays(plan.billingDays, plan.billingInterval),
        billingInterval: plan.billingInterval,
        planPrice: plan.price,
        isTrial: false,
      };
    } else if (parsed.data.plan === freeTrialPlan.name) {
      return response.status(400).json({ success: false, message: "Refresh the available plans and select the free trial option." });
    }
    const pending = await SubscriptionRequest.findOne({ email: user.email, status: { $in: ["Pending", "Processing"] } });
    if (pending) {
      return response.json({ success: true, data: publicPurchaseRequest(pending), message: "Your subscription request is already awaiting review." });
    }
    const purchaseRequest = await SubscriptionRequest.create({
      ...parsed.data,
      ...planDetails,
      ...(tenantId ? {
        business: store.name,
        phone: store.phone,
        tenantId,
        ownerPhone: user.phone,
        storeEmail: store.email,
        businessType: pendingTenant?.businessType || existingTenant?.businessType || "",
        address: store.address,
        city: store.city,
        storeLogo: store.logo,
        theme: store.theme,
      } : {}),
      email: user.email,
      activeRequestEmail: user.email,
      requestedAt: today(),
    });
    return response.status(201).json({
      success: true,
      data: publicPurchaseRequest(purchaseRequest),
      message: "Subscription request sent. The platform administrator will review it and issue your license.",
    });
  } catch (error) {
    if (error.code === 11000) {
      const pending = await SubscriptionRequest.findOne({ email: adminEmail, status: { $in: ["Pending", "Processing"] } });
      if (pending) return response.json({ success: true, data: publicPurchaseRequest(pending), message: "Your subscription request is already awaiting review." });
    }
    return next(error);
  }
});

router.post("/activate", requireAuth, requireRole("admin"), async (request, response, next) => {
  try {
    const parsed = activationSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Enter both your registration number and license key." });
    const user = await User.findById(request.user.id).select("email role status +subscriptionKeyHash");
    if (!user || user.status === "Blocked") {
      return response.status(403).json({ success: false, message: "An active admin account is required to activate a subscription." });
    }

    const registrationNumber = parsed.data.registrationNumber.toUpperCase();
    const subscription = await Subscription.findOne({ registrationNumber, email: user.email }).select("+licenseKeyHash");
    const submittedHash = crypto.createHash("sha256").update(parsed.data.licenseKey.toUpperCase()).digest();
    const storedHash = typeof subscription?.licenseKeyHash === "string"
      ? Buffer.from(subscription.licenseKeyHash, "hex")
      : Buffer.alloc(0);
    const validKey = storedHash.length === submittedHash.length && crypto.timingSafeEqual(storedHash, submittedHash);
    if (!subscription || !validKey) {
      return response.status(403).json({ success: false, message: "Registration number or license key does not match this admin email." });
    }
    if (subscription.tenantId && subscription.tenantId !== getCurrentTenantId()) {
      return response.status(403).json({ success: false, message: "This license is not assigned to the selected store." });
    }

    const currentDate = today();
    if (subscription.status !== "Active") {
      return response.status(403).json({ success: false, message: "This subscription is suspended. Contact the platform administrator." });
    }
    if (subscription.validFrom > currentDate || subscription.validTill < currentDate) {
      return response.status(403).json({ success: false, message: "This subscription is not currently within its valid dates." });
    }

    const deploymentId = getClientDeploymentId(request.app.locals.env);
    if (subscription.clientDeploymentId && subscription.clientDeploymentId !== deploymentId) {
      return response.status(409).json({ success: false, message: "This subscription is assigned to another customer API." });
    }
    const claimedSubscription = await Subscription.findOneAndUpdate(
      {
        _id: subscription._id,
        $or: [{ clientDeploymentId: { $in: ["", null] } }, { clientDeploymentId: deploymentId }],
      },
      { $set: { clientDeploymentId: deploymentId } },
      { new: true },
    ).select("+licenseKeyHash");
    if (!claimedSubscription) {
      return response.status(409).json({ success: false, message: "This subscription was assigned to another customer API." });
    }

    user.subscriptionRegistrationNumber = claimedSubscription.registrationNumber;
    user.subscriptionKeyHash = claimedSubscription.licenseKeyHash;
    await user.save();
    if (claimedSubscription.tenantId) {
      const tenant = await Tenant.findOne({ tenantId: claimedSubscription.tenantId });
      if (!tenant || tenant.status === "Suspended") {
        return response.status(409).json({ success: false, message: "The tenant is not awaiting license activation. Contact the platform administrator." });
      }
      if (tenant.status === "PendingActivation") {
        tenant.status = "Active";
        await tenant.save();
      }
    }
    return response.json({
      success: true,
      message: "Subscription verified. Admin access is active.",
      data: await getSubscriptionForUser(user),
    });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
