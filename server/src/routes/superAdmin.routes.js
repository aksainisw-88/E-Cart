const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const express = require("express");
const jwt = require("jsonwebtoken");
const { z } = require("zod");

const Subscription = require("../models/Subscription");
const SubscriptionPlan = require("../models/SubscriptionPlan");
const SubscriptionRequest = require("../models/SubscriptionRequest");
const BusinessSegment = require("../models/BusinessSegment");
const SuperAdmin = require("../models/SuperAdmin");
const SuperAdminPasswordReset = require("../models/SuperAdminPasswordReset");
const { createTenantForSubscription } = require("../utils/tenantProvisioning");
const { requireAuth, requireRole } = require("../middleware/auth");
const { requireSuperAdminDatabase } = require("../config/superAdminDatabase");
const {
  addBillingPeriod,
  getBillingDays,
  getSubscriptionValidTill,
  isExpiredTrialSubscription,
  today,
} = require("../utils/subscription");
const { isEmailConfigured, sendPasswordResetLink } = require("../utils/email");
const Tenant = require("../models/Tenant");
const PendingTenantRegistration = require("../models/PendingTenantRegistration");

const router = express.Router();
router.use(requireSuperAdminDatabase);

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
});
const forgotPasswordSchema = z.object({ email: z.string().trim().email() });
const resetPasswordSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  password: z.string().min(8).max(128),
});
const hashResetToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const createSubscriptionSchema = z.object({
  name: z.string().trim().min(2).max(80),
  business: z.string().trim().min(2).max(120),
  email: z.string().email(),
  phone: z.string().trim().max(30).default(""),
  amount: z.coerce.number().min(0),
  paid: z.coerce.number().min(0),
  plan: z.string().trim().min(1).max(40).default("Annual"),
}).superRefine((value, context) => {
  if (value.paid > value.amount) {
    context.addIssue({ code: "custom", path: ["paid"], message: "Paid amount cannot exceed the subscription amount." });
  }
});
const renewalSchema = z.object({
  amount: z.coerce.number().min(0),
  paidNow: z.coerce.number().min(0),
}).superRefine((value, context) => {
  if (value.paidNow > value.amount) {
    context.addIssue({ code: "custom", path: ["paidNow"], message: "Payment cannot exceed the renewal amount." });
  }
});
const planSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(""),
  billingDays: z.coerce.number().int().min(1).max(36500).optional(),
  billingInterval: z.enum(["monthly", "yearly"]).optional(),
  price: z.coerce.number().min(0),
  active: z.boolean().default(true),
  featured: z.boolean().default(false),
});
const createPlanSchema = planSchema.refine((value) => value.billingDays !== undefined || value.billingInterval !== undefined, {
  message: "Enter the billing interval in days.",
  path: ["billingDays"],
});
const updatePlanSchema = planSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: "Update at least one plan field.",
});
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Enter a valid date.");
const updateSubscriptionSchema = z.object({
  name: z.string().trim().min(2).max(80),
  business: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30),
  plan: z.string().trim().min(1).max(80),
  billingDays: z.coerce.number().int().min(1).max(36500).optional(),
  billingInterval: z.enum(["monthly", "yearly"]).optional(),
  amount: z.coerce.number().min(0),
  paid: z.coerce.number().min(0),
  validFrom: isoDateSchema,
  validTill: isoDateSchema,
}).superRefine((value, context) => {
  if (value.paid > value.amount) {
    context.addIssue({ code: "custom", path: ["paid"], message: "Paid amount cannot exceed the subscription amount." });
  }
  if (value.validTill < value.validFrom) {
    context.addIssue({ code: "custom", path: ["validTill"], message: "Valid until date must be on or after the valid from date." });
  }
  if (value.billingDays === undefined && value.billingInterval === undefined) {
    context.addIssue({ code: "custom", path: ["billingDays"], message: "Enter the billing interval in days." });
  }
});
const createBusinessSegmentSchema = z.object({
  name: z.string().trim().min(2).max(80),
  code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,39}$/),
  description: z.string().trim().max(300).default(""),
  baseProfile: z.enum(["pharmacy", "garments", "footwear", "supermarket", "grocery", "electronics", "beauty", "home_living", "furniture", "jewelry", "toys", "books_stationery", "sports", "pet_supplies", "general"]).default("general"),
  enabled: z.boolean().default(true),
});
const updateBusinessSegmentSchema = createBusinessSegmentSchema.omit({ code: true }).partial().refine((value) => Object.keys(value).length > 0, {
  message: "Update at least one business segment field.",
});

const publicSubscription = (subscription) => {
  const currentDate = today();
  return {
    id: subscription._id.toString(),
    name: subscription.name,
    business: subscription.business,
    email: subscription.email,
    tenantId: subscription.tenantId || "",
    phone: subscription.phone,
    registrationNumber: subscription.registrationNumber,
    registeredAt: subscription.registeredAt,
    activatedAt: subscription.activatedAt,
    validFrom: subscription.validFrom,
    validTill: subscription.validTill,
    amount: subscription.amount,
    paid: subscription.paid,
    paymentStatus: subscription.paymentStatus,
    status: subscription.status === "Active" && subscription.validTill < currentDate ? "Expired" : subscription.status,
    plan: subscription.plan,
    isTrial: Boolean(subscription.isTrial),
    billingDays: getBillingDays(subscription.billingDays, subscription.billingInterval),
    billingInterval: subscription.billingInterval || "yearly",
    history: subscription.history,
  };
};
const publicPlan = (plan) => ({
  id: plan._id.toString(),
  name: plan.name,
  description: plan.description,
  billingDays: getBillingDays(plan.billingDays, plan.billingInterval),
  billingInterval: plan.billingInterval,
  price: plan.price,
  active: plan.active,
  featured: plan.featured,
});
const publicBusinessSegment = (segment) => ({
  id: segment._id.toString(),
  segmentId: segment.segmentId,
  name: segment.name,
  code: segment.code,
  description: segment.description,
  baseProfile: segment.baseProfile,
  enabled: segment.enabled,
});
const publicSubscriptionRequest = (purchaseRequest) => ({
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
  billingInterval: purchaseRequest.billingInterval || "yearly",
  planPrice: purchaseRequest.planPrice,
  notes: purchaseRequest.notes,
  status: purchaseRequest.status,
  requestedAt: purchaseRequest.requestedAt,
  reviewedAt: purchaseRequest.reviewedAt,
});

const makeLicenseKey = () => {
  const randomPart = () => crypto.randomBytes(3).toString("hex").toUpperCase();
  return `ECAR-${randomPart()}-${randomPart()}-${randomPart()}-${randomPart()}`;
};

const makeCredentials = () => {
  return {
    registrationNumber: `EC-${new Date().getUTCFullYear()}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`,
    licenseKey: makeLicenseKey(),
  };
};

router.post("/forgot-password", async (request, response, next) => {
  try {
    const parsed = forgotPasswordSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Enter a valid email address." });

    const env = request.app.locals.env;
    const genericResponse = {
      success: true,
      message: "If a super-admin account exists for that email, a reset link will be sent.",
    };
    if (env.NODE_ENV === "production" && !isEmailConfigured(env)) {
      return response.status(503).json({ success: false, message: "Password reset email delivery is not configured." });
    }
    if (!env.SUPER_ADMIN_PANEL_URL) {
      return response.status(503).json({ success: false, message: "The super-admin panel URL is not configured." });
    }

    const user = await SuperAdmin.findOne({ email: parsed.data.email.toLowerCase() }).select("_id email");
    if (!user) return response.json(genericResponse);

    const existingReset = await SuperAdminPasswordReset.findOne({ superAdmin: user._id });
    if (existingReset && Date.now() - existingReset.createdAt.getTime() < 60_000) {
      return response.json(genericResponse);
    }

    const token = crypto.randomBytes(32).toString("hex");
    const resetUrl = new URL("/", env.SUPER_ADMIN_PANEL_URL);
    resetUrl.searchParams.set("token", token);
    await SuperAdminPasswordReset.findOneAndUpdate(
      { superAdmin: user._id },
      { tokenHash: hashResetToken(token), expiresAt: new Date(Date.now() + 60 * 60_000) },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    try {
      const sent = await sendPasswordResetLink(user.email, resetUrl.toString(), env);
      return response.json({ ...genericResponse, ...(!sent ? { developmentResetUrl: resetUrl.toString() } : {}) });
    } catch (error) {
      await SuperAdminPasswordReset.deleteOne({ superAdmin: user._id, tokenHash: hashResetToken(token) });
      throw error;
    }
  } catch (error) {
    if (error.message === "Email delivery is not configured.") {
      return response.status(503).json({ success: false, message: "Password reset email delivery is not configured." });
    }
    return next(error);
  }
});

router.post("/reset-password", async (request, response, next) => {
  try {
    const parsed = resetPasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      return response.status(400).json({ success: false, message: "Enter a valid reset link and a password of at least 8 characters." });
    }

    const reset = await SuperAdminPasswordReset.findOne({
      tokenHash: hashResetToken(parsed.data.token),
      expiresAt: { $gt: new Date() },
    });
    if (!reset) {
      return response.status(400).json({ success: false, message: "This reset link is invalid or expired. Request a new one." });
    }

    const user = await SuperAdmin.findById(reset.superAdmin);
    if (!user) {
      await reset.deleteOne();
      return response.status(400).json({ success: false, message: "This reset link is invalid or expired. Request a new one." });
    }

    const claimedReset = await SuperAdminPasswordReset.findOneAndDelete({
      _id: reset._id,
      expiresAt: { $gt: new Date() },
    });
    if (!claimedReset) {
      return response.status(400).json({ success: false, message: "This reset link is invalid or expired. Request a new one." });
    }

    user.password = await bcrypt.hash(parsed.data.password, 12);
    await user.save();
    const env = request.app.locals.env;
    response.clearCookie("accessToken", {
      httpOnly: true,
      sameSite: env.NODE_ENV === "production" ? "none" : "lax",
      secure: env.NODE_ENV === "production",
    });
    return response.json({ success: true, message: "Password updated. Sign in with your new password." });
  } catch (error) {
    return next(error);
  }
});

router.post("/login", async (request, response, next) => {
  try {
    const parsed = credentialsSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Enter a valid email and password." });
    const user = await SuperAdmin.findOne({ email: parsed.data.email.toLowerCase() }).select("+password");
    if (!user || !(await bcrypt.compare(parsed.data.password, user.password)) || user.status === "Blocked") {
      return response.status(401).json({ success: false, message: "Invalid email or password." });
    }
    const env = request.app.locals.env;
    const token = jwt.sign({ id: user._id.toString(), role: user.role }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN });
    response.cookie("accessToken", token, {
      httpOnly: true,
      sameSite: env.NODE_ENV === "production" ? "none" : "lax",
      secure: env.NODE_ENV === "production",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    return response.json({ success: true, user: { id: user._id, name: user.name, email: user.email } });
  } catch (error) {
    return next(error);
  }
});

router.post("/logout", (request, response) => {
  const env = request.app.locals.env;
  response.clearCookie("accessToken", { httpOnly: true, sameSite: env.NODE_ENV === "production" ? "none" : "lax", secure: env.NODE_ENV === "production" });
  response.json({ success: true });
});

router.get("/me", requireAuth, requireRole("super_admin"), async (request, response, next) => {
  try {
    const user = await SuperAdmin.findById(request.user.id).select("name email role");
    if (!user) return response.status(401).json({ success: false, message: "Super-admin account no longer exists." });
    return response.json({ success: true, user: { id: user._id, name: user.name, email: user.email } });
  } catch (error) {
    return next(error);
  }
});

router.use(requireAuth, requireRole("super_admin"));

router.get("/business-segments", async (request, response, next) => {
  try {
    const segments = await BusinessSegment.find().sort({ createdAt: 1 }).lean();
    return response.json({ success: true, data: segments.map(publicBusinessSegment) });
  } catch (error) {
    return next(error);
  }
});

router.post("/business-segments", async (request, response, next) => {
  try {
    const parsed = createBusinessSegmentSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the business segment details." });
    const segment = await BusinessSegment.create({
      ...parsed.data,
      segmentId: `SEG-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
    });
    return response.status(201).json({ success: true, data: publicBusinessSegment(segment) });
  } catch (error) {
    if (error.code === 11000) return response.status(409).json({ success: false, message: "A segment with this code already exists." });
    return next(error);
  }
});

router.patch("/business-segments/:id", async (request, response, next) => {
  try {
    const parsed = updateBusinessSegmentSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the business segment details." });
    const segment = await BusinessSegment.findByIdAndUpdate(request.params.id, parsed.data, { new: true, runValidators: true });
    if (!segment) return response.status(404).json({ success: false, message: "Business segment not found." });
    return response.json({ success: true, data: publicBusinessSegment(segment) });
  } catch (error) {
    return next(error);
  }
});

router.get("/plans", async (request, response, next) => {
  try {
    const plans = await SubscriptionPlan.find().sort({ createdAt: -1 }).lean();
    return response.json({ success: true, data: plans.map(publicPlan) });
  } catch (error) {
    return next(error);
  }
});

router.post("/plans", async (request, response, next) => {
  try {
    const parsed = createPlanSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the plan details." });
    const billingDays = getBillingDays(parsed.data.billingDays, parsed.data.billingInterval);
    const plan = await SubscriptionPlan.create({
      ...parsed.data,
      billingDays,
      billingInterval: parsed.data.billingDays !== undefined
        ? billingDays === 30 ? "monthly" : "yearly"
        : parsed.data.billingInterval || "yearly",
      nameKey: parsed.data.name.toLowerCase(),
    });
    return response.status(201).json({ success: true, data: publicPlan(plan) });
  } catch (error) {
    if (error.code === 11000) return response.status(409).json({ success: false, message: "A plan with this name and billing duration already exists." });
    return next(error);
  }
});

router.patch("/plans/:id", async (request, response, next) => {
  try {
    const parsed = updatePlanSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the plan details." });
    const updates = { ...parsed.data };
    if (updates.billingDays !== undefined) {
      updates.billingInterval = updates.billingDays === 30 ? "monthly" : "yearly";
    } else if (updates.billingInterval) {
      updates.billingDays = getBillingDays(undefined, updates.billingInterval);
    }
    if (updates.name) updates.nameKey = updates.name.toLowerCase();
    const plan = await SubscriptionPlan.findByIdAndUpdate(request.params.id, updates, { new: true, runValidators: true });
    if (!plan) return response.status(404).json({ success: false, message: "Subscription plan not found." });
    return response.json({ success: true, data: publicPlan(plan) });
  } catch (error) {
    if (error.code === 11000) return response.status(409).json({ success: false, message: "A plan with this name and billing duration already exists." });
    return next(error);
  }
});

router.get("/requests", async (request, response, next) => {
  try {
    const requests = await SubscriptionRequest.find().sort({ createdAt: -1 }).lean();
    return response.json({ success: true, data: requests.map(publicSubscriptionRequest) });
  } catch (error) {
    return next(error);
  }
});

router.patch("/requests/:id/status", async (request, response, next) => {
  try {
    const parsed = z.object({ status: z.literal("Rejected") }).safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Requests can only be rejected from this action." });
    const purchaseRequest = await SubscriptionRequest.findOneAndUpdate(
      { _id: request.params.id, status: "Pending" },
      {
        $set: { status: "Rejected", reviewedAt: today(), reviewedBy: request.user.id },
        $unset: { activeRequestEmail: "" },
      },
      { new: true, runValidators: true },
    );
    if (!purchaseRequest) {
      return response.status(409).json({ success: false, message: "This request is no longer pending. Refresh the requests list." });
    }
    return response.json({ success: true, data: publicSubscriptionRequest(purchaseRequest.toObject()), message: "Subscription request rejected." });
  } catch (error) {
    return next(error);
  }
});

router.post("/requests/:id/approve", async (request, response, next) => {
  const parsed = z.object({
    amount: z.coerce.number().min(0),
    paidNow: z.coerce.number().min(0),
  }).superRefine((value, context) => {
    if (value.paidNow > value.amount) {
      context.addIssue({ code: "custom", path: ["paidNow"], message: "Paid amount cannot exceed the subscription amount." });
    }
  }).safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the subscription amount." });
  }

  let purchaseRequest;
  let subscriptionCreated = false;
  let subscriptionUpdated = false;
  let previousSubscription;
  let subscription;
  let tenant;
  try {
    purchaseRequest = await SubscriptionRequest.findOneAndUpdate(
      { _id: request.params.id, status: "Pending" },
      { $set: { status: "Processing" } },
      { new: true, runValidators: true },
    );
    if (!purchaseRequest) {
      return response.status(409).json({ success: false, message: "This request is no longer pending. Refresh the requests list." });
    }

    if (purchaseRequest.isTrial && (parsed.data.amount !== 0 || parsed.data.paidNow !== 0)) {
      await SubscriptionRequest.updateOne(
        { _id: purchaseRequest._id, status: "Processing" },
        { $set: { status: "Pending" } },
      );
      return response.status(400).json({ success: false, message: "A free-trial request must be approved with a zero amount and zero payment." });
    }

    const currentDate = today();
    const existingSubscription = await Subscription.findOne({ email: purchaseRequest.email }).select("+licenseKeyHash");
    const expiredTrial = isExpiredTrialSubscription(existingSubscription, currentDate);
    if (existingSubscription && (!expiredTrial || purchaseRequest.isTrial)) {
      await SubscriptionRequest.updateOne(
        { _id: purchaseRequest._id, status: "Processing" },
        { $set: { status: "Pending" } },
      );
      return response.status(409).json({
        success: false,
        message: expiredTrial
          ? "A free trial can only be issued once per admin email. Approve a monthly or yearly plan instead."
          : "A subscription already exists for this admin email. Renew or manage the existing license instead.",
      });
    }
    if (existingSubscription
      && (existingSubscription.tenantId || purchaseRequest.tenantId)
      && existingSubscription.tenantId !== purchaseRequest.tenantId) {
      await SubscriptionRequest.updateOne(
        { _id: purchaseRequest._id, status: "Processing" },
        { $set: { status: "Pending" } },
      );
      return response.status(409).json({ success: false, message: "This paid-plan request does not match the tenant assigned to the expired trial." });
    }

    const billingDays = getBillingDays(purchaseRequest.billingDays, purchaseRequest.billingInterval);
    const billingInterval = purchaseRequest.billingInterval || (billingDays === 30 ? "monthly" : "yearly");
    const validTillDate = getSubscriptionValidTill(currentDate, billingDays, purchaseRequest.isTrial);
    const credentials = makeCredentials();
    const { amount, paidNow } = parsed.data;
    const paymentStatus = purchaseRequest.isTrial
      ? "Trial"
      : paidNow >= amount ? "Paid" : paidNow > 0 ? "Partial" : "Unpaid";
    const subscriptionDetails = {
      name: purchaseRequest.name,
      business: purchaseRequest.business,
      email: purchaseRequest.email,
      phone: purchaseRequest.phone,
      plan: purchaseRequest.plan,
      isTrial: Boolean(purchaseRequest.isTrial),
      billingDays,
      billingInterval,
      amount,
      paid: paidNow,
      ...credentials,
      licenseKeyHash: crypto.createHash("sha256").update(credentials.licenseKey).digest("hex"),
      registeredAt: currentDate,
      activatedAt: currentDate,
      validFrom: currentDate,
      validTill: validTillDate,
      paymentStatus,
    };
    if (existingSubscription) {
      previousSubscription = existingSubscription.toObject();
      Object.assign(existingSubscription, subscriptionDetails, {
        registeredAt: existingSubscription.registeredAt || currentDate,
        status: "Active",
      });
      existingSubscription.history.push({
        date: currentDate,
        amount: paidNow,
        type: "Trial upgrade",
        status: paymentStatus,
      });
      subscription = await existingSubscription.save();
      subscriptionUpdated = true;
      tenant = existingSubscription.tenantId
        ? await Tenant.findOne({ tenantId: existingSubscription.tenantId })
        : null;
      if (existingSubscription.tenantId && !tenant) {
        const error = new Error("The tenant linked to this expired trial could not be found.");
        error.statusCode = 409;
        throw error;
      }
    } else {
      subscription = await Subscription.create({
        ...subscriptionDetails,
        history: [{ date: currentDate, amount: paidNow, type: "Initial license", status: paymentStatus }],
      });
      subscriptionCreated = true;
      tenant = await createTenantForSubscription(
        subscription,
        Boolean(request.app.locals.env.TENANT_MONGO_URI || request.app.locals.env.DIRECT_TENANT_DATABASES),
        purchaseRequest.tenantId,
        request.app.locals.env.DIRECT_TENANT_DATABASES,
      );
    }

    const approvalUpdate = await SubscriptionRequest.updateOne(
      { _id: purchaseRequest._id, status: "Processing" },
      {
        $set: { status: "Approved", reviewedAt: currentDate, reviewedBy: request.user.id, subscription: subscription._id },
        $unset: { activeRequestEmail: "" },
      },
    );
    if (!approvalUpdate.matchedCount) {
      const error = new Error("This subscription request could not be marked approved. Refresh the requests list.");
      error.statusCode = 409;
      throw error;
    }
    if (tenant && purchaseRequest.tenantId) {
      await PendingTenantRegistration.deleteOne({ tenantId: purchaseRequest.tenantId });
    }
    return response.status(201).json({
      success: true,
      data: { ...publicSubscription(subscription), tenantId: tenant?.tenantId || subscription.tenantId || "", licenseKey: credentials.licenseKey },
      message: purchaseRequest.isTrial
        ? tenant && purchaseRequest.tenantId
          ? "Free trial approved for 15 days. Save the tenant ID and license key; the license key will not be shown again."
          : "Free trial approved for 15 days. Copy the license key now; it will not be shown again."
        : tenant
        ? "Request approved. Save the tenant ID and license key; the license key will not be shown again."
        : "Request approved. Copy the license key now; it will not be shown again.",
    });
  } catch (error) {
    if (subscriptionCreated) {
      await Promise.all([
        Tenant.deleteOne({ subscription: subscription._id }),
        Subscription.deleteOne({ _id: subscription._id }),
      ]);
    }
    if (subscriptionUpdated && previousSubscription) {
      await Subscription.replaceOne({ _id: previousSubscription._id }, previousSubscription, { runValidators: true });
    }
    if (purchaseRequest) {
      await SubscriptionRequest.updateOne(
        { _id: purchaseRequest._id, status: "Processing" },
        { $set: { status: "Pending" } },
      );
    }
    if (error.code === 11000) {
      return response.status(409).json({ success: false, message: "A subscription is already registered for this admin email." });
    }
    return next(error);
  }
});

router.get("/subscriptions", async (request, response, next) => {
  try {
    const subscriptions = await Subscription.find().sort({ createdAt: -1 }).lean();
    return response.json({ success: true, data: subscriptions.map(publicSubscription) });
  } catch (error) {
    return next(error);
  }
});

router.post("/subscriptions", async (request, response, next) => {
  let subscription;
  try {
    const parsed = createSubscriptionSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the client details." });
    const data = parsed.data;
    const email = data.email.toLowerCase();
    if (await Subscription.exists({ email })) {
      return response.status(409).json({ success: false, message: "A subscription is already registered for this admin email." });
    }

    const currentDate = today();
    const billingDays = 365;
    const validTillDate = addBillingPeriod(currentDate, billingDays);
    const credentials = makeCredentials();
    const paymentStatus = data.paid >= data.amount ? "Paid" : data.paid > 0 ? "Partial" : "Unpaid";
    subscription = await Subscription.create({
      ...data,
      email,
      billingDays,
      billingInterval: "yearly",
      ...credentials,
      licenseKeyHash: crypto.createHash("sha256").update(credentials.licenseKey).digest("hex"),
      registeredAt: currentDate,
      activatedAt: currentDate,
      validFrom: currentDate,
      validTill: validTillDate,
      paymentStatus,
      history: [{ date: currentDate, amount: data.paid, type: "Initial license", status: paymentStatus }],
    });
    const tenant = await createTenantForSubscription(
      subscription,
      Boolean(request.app.locals.env.TENANT_MONGO_URI || request.app.locals.env.DIRECT_TENANT_DATABASES),
      "",
      request.app.locals.env.DIRECT_TENANT_DATABASES,
    );
    return response.status(201).json({
      success: true,
      data: { ...publicSubscription(subscription), tenantId: tenant?.tenantId || "", licenseKey: credentials.licenseKey },
      message: tenant
        ? "Subscription created. Save the tenant ID and license key; the license key will not be shown again."
        : "Subscription created. Copy the license key now; it will not be shown again.",
    });
  } catch (error) {
    if (subscription) {
      await Promise.all([
        Tenant.deleteOne({ subscription: subscription._id }),
        Subscription.deleteOne({ _id: subscription._id }),
      ]);
    }
    if (error.code === 11000) {
      const message = error.keyPattern?.email
        ? "A subscription is already registered for this admin email."
        : "A subscription with this registration number already exists.";
      return response.status(409).json({ success: false, message });
    }
    return next(error);
  }
});

router.patch("/subscriptions/:id/status", async (request, response, next) => {
  try {
    const parsed = z.object({ status: z.enum(["Active", "Suspended"]) }).safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Choose Active or Suspended status." });
    const subscription = await Subscription.findByIdAndUpdate(request.params.id, parsed.data, { new: true, runValidators: true });
    if (!subscription) return response.status(404).json({ success: false, message: "Subscription not found." });
    if (subscription.tenantId) {
      const tenant = await Tenant.findOne({ tenantId: subscription.tenantId });
      if (tenant) {
        tenant.status = parsed.data.status === "Suspended"
          ? "Suspended"
          : tenant.status === "PendingActivation" ? "PendingActivation" : "Active";
        await tenant.save();
      }
    }
    return response.json({ success: true, data: publicSubscription(subscription) });
  } catch (error) {
    return next(error);
  }
});

router.patch("/subscriptions/:id", async (request, response, next) => {
  try {
    const parsed = updateSubscriptionSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the client details." });
    const subscription = await Subscription.findById(request.params.id);
    if (!subscription) return response.status(404).json({ success: false, message: "Subscription not found." });

    const paymentStatus = parsed.data.paid >= parsed.data.amount
      ? "Paid"
      : parsed.data.paid > 0 ? "Partial" : "Unpaid";
    const paidDelta = parsed.data.paid - subscription.paid;
    const financialDetailsChanged = parsed.data.amount !== subscription.amount || paidDelta !== 0;
    const updates = {
      ...parsed.data,
      billingDays: getBillingDays(parsed.data.billingDays, parsed.data.billingInterval),
    };
    updates.billingInterval = parsed.data.billingInterval
      || (updates.billingDays === 30 ? "monthly" : "yearly");
    Object.assign(subscription, updates, { paymentStatus });
    if (financialDetailsChanged) {
      subscription.history.push({
        date: today(),
        amount: Math.abs(paidDelta),
        type: paidDelta ? `Payment correction (${paidDelta > 0 ? "+" : "-"}${Math.abs(paidDelta)})` : "Subscription amount adjustment",
        status: paymentStatus,
      });
    }
    await subscription.save();
    return response.json({ success: true, data: publicSubscription(subscription), message: "Client details updated." });
  } catch (error) {
    return next(error);
  }
});

router.post("/subscriptions/:id/rotate-key", async (request, response, next) => {
  try {
    const licenseKey = makeLicenseKey();
    const subscription = await Subscription.findByIdAndUpdate(
      request.params.id,
      { licenseKeyHash: crypto.createHash("sha256").update(licenseKey).digest("hex") },
      { new: true, runValidators: true },
    );
    if (!subscription) return response.status(404).json({ success: false, message: "Subscription not found." });
    return response.json({
      success: true,
      data: { ...publicSubscription(subscription), licenseKey },
      message: "License key rotated. Copy the new key now; it will not be shown again.",
    });
  } catch (error) {
    return next(error);
  }
});

router.post("/subscriptions/:id/renew", async (request, response, next) => {
  try {
    const parsed = renewalSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the renewal details." });
    const subscription = await Subscription.findById(request.params.id);
    if (!subscription) return response.status(404).json({ success: false, message: "Subscription not found." });

    const currentDate = today();
    const startDate = subscription.validTill >= currentDate ? subscription.validTill : currentDate;
    const billingDays = getBillingDays(subscription.billingDays, subscription.billingInterval);
    const validTill = addBillingPeriod(startDate, billingDays);
    subscription.billingDays = billingDays;
    const paymentStatus = parsed.data.paidNow >= parsed.data.amount ? "Paid" : parsed.data.paidNow > 0 ? "Partial" : "Unpaid";
    subscription.validFrom = startDate;
    subscription.validTill = validTill;
    subscription.amount = parsed.data.amount;
    subscription.paid = parsed.data.paidNow;
    subscription.paymentStatus = paymentStatus;
    subscription.status = "Active";
    subscription.history.push({ date: currentDate, amount: parsed.data.paidNow, type: "License renewal", status: paymentStatus });
    await subscription.save();
    if (subscription.tenantId) {
      const tenant = await Tenant.findOne({ tenantId: subscription.tenantId });
      if (tenant && tenant.status !== "PendingActivation") {
        tenant.status = "Active";
        await tenant.save();
      }
    }
    return response.json({ success: true, data: publicSubscription(subscription) });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
