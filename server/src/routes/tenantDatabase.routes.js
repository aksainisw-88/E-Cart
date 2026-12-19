const express = require("express");
const mongoose = require("mongoose");
const { z } = require("zod");

const PendingTenantRegistration = require("../models/PendingTenantRegistration");
const StoreSettings = require("../models/StoreSettings");
const User = require("../models/User");
const { ensureDefaultLocation } = require("../utils/defaultStoreLocation");
const { requireAuth, requireRole } = require("../middleware/auth");
const { requireSuperAdminDatabase } = require("../config/superAdminDatabase");
const {
  cacheTenantDatabaseConnection,
  closeTenantDatabaseConnection,
  getCurrentTenant,
  getCurrentTenantId,
  runWithTenant,
} = require("../utils/tenantDatabase");
const { buildTenantAtlasUri, encryptTenantUri } = require("../utils/tenantDatabaseConfig");
const { getClientCredential } = require("../utils/clientCredentials");

const router = express.Router();
const isAtlasAuthorizationError = (error) => error.code === 13
  || error.code === 18
  || ["Unauthorized", "AuthenticationFailed"].includes(error.codeName);
const databaseSetupSchema = z.object({
  server: z.string("Enter the MongoDB Atlas server host.")
    .trim()
    .min(1, "Enter the MongoDB Atlas server host.")
    .max(253, "The MongoDB Atlas server host is too long."),
  username: z.string("Enter the MongoDB database username.")
    .trim()
    .min(1, "Enter the MongoDB database username.")
    .max(128, "The MongoDB database username is too long."),
  password: z.string("Enter the MongoDB database password.")
    .min(1, "Enter the MongoDB database password.")
    .max(256, "The MongoDB database password is too long."),
  databaseName: z.string("Enter the MongoDB database name.")
    .trim()
    .min(1, "Enter the MongoDB database name.")
    .regex(/^[a-zA-Z0-9_-]{1,63}$/, "Spaces are not supported in database names. Use letters, numbers, underscores, or hyphens (maximum 63 characters).")
    .max(63, "The MongoDB database name must be 63 characters or fewer."),
});
const databaseSetupInProgress = new Set();

router.use(requireSuperAdminDatabase, requireAuth, requireRole("admin"));

router.get("/status", (request, response) => {
  const tenant = getCurrentTenant();
  if (!tenant) {
    return response.json({ success: true, data: { configured: false, configurable: false, databaseName: "" } });
  }
  return response.json({
    success: true,
    data: {
      configured: Boolean(tenant.databaseConfig?.encryptedUri),
      configurable: tenant.status === "Pending" && !tenant.databaseConfig?.encryptedUri,
      databaseName: tenant.databaseConfig?.databaseName || "",
    },
  });
});

router.post("/", async (request, response, next) => {
  const tenant = getCurrentTenant();
  const tenantId = getCurrentTenantId();
  const env = request.app.locals.env;
  let targetConnection;
  let lockAcquired = false;
  try {
    if (!(env.TENANT_MONGO_URI || env.DIRECT_TENANT_DATABASES) || !tenant || tenant.status !== "Pending") {
      return response.status(403).json({ success: false, message: "Database details can only be configured during new shared-platform signup." });
    }
    if (tenant.databaseConfig?.encryptedUri) {
      return response.status(409).json({ success: false, message: "A database is already connected for this signup." });
    }
    const encryptionKey = env.CUSTOMER_DATABASE_ENCRYPTION_KEY;
    if (!encryptionKey) {
      return response.status(503).json({ success: false, message: "Secure database configuration is unavailable. Contact the platform administrator." });
    }
    if (databaseSetupInProgress.has(tenantId)) {
      return response.status(409).json({ success: false, message: "A database connection is already being configured." });
    }
    databaseSetupInProgress.add(tenantId);
    lockAcquired = true;

    const parsed = databaseSetupSchema.safeParse(request.body);
    if (!parsed.success) {
      return response.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the MongoDB connection details." });
    }
    const registration = await PendingTenantRegistration.findOne({
      tenantId,
      adminEmail: tenant.adminEmail,
      status: "Pending",
    });
    if (!registration?.storeProfile) {
      return response.status(409).json({ success: false, message: "Complete store setup before connecting a database." });
    }
    if (!registration.adminUserId) {
      return response.status(409).json({ success: false, message: "The signup account or store details could not be found." });
    }
    const credential = await getClientCredential(registration.adminEmail, env, tenantId);
    if (!credential) {
      return response.status(409).json({ success: false, message: "The signup account could not be verified. Restart signup or contact the platform administrator." });
    }

    let uri;
    try {
      uri = buildTenantAtlasUri(parsed.data);
    } catch (error) {
      return response.status(400).json({ success: false, message: error.message });
    }

    const connectionAttempt = mongoose.createConnection(uri, {
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000,
      });
    try {
      targetConnection = await connectionAttempt.asPromise();
    } catch {
      try { await connectionAttempt.close(); } catch { /* The initial connection did not open. */ }
      return response.status(400).json({
        success: false,
        message: "Could not connect to MongoDB Atlas. Check the server host, username, password, database permissions, and Atlas network access.",
      });
    }

    const collections = await targetConnection.db.listCollections({}, { nameOnly: true }).toArray();
    const customerCollections = collections.filter(({ name }) => !name.startsWith("system."));
    const allowedCollections = new Set(["users", "storesettings"]);
    if (customerCollections.some(({ name }) => !allowedCollections.has(name))) {
      await targetConnection.close();
      targetConnection = null;
      return response.status(409).json({ success: false, message: "Choose an empty MongoDB database. Existing data will not be overwritten." });
    }

    const TargetUser = targetConnection.model("User", User.schema);
    const TargetStoreSettings = targetConnection.model("StoreSettings", StoreSettings.schema);
    const [existingUsers, existingSettings] = await Promise.all([
      TargetUser.find().select("_id email role").limit(2).lean(),
      TargetStoreSettings.find().select("name email businessSegmentId").limit(2).lean(),
    ]);
    const expectedAdminExists = existingUsers.length === 1
      && existingUsers[0]._id.toString() === registration.adminUserId.toString()
      && existingUsers[0].email === registration.adminEmail
      && existingUsers[0].role === "admin";
    const expectedStoreExists = existingSettings.length === 1
      && existingSettings[0].name === registration.storeProfile.name
      && existingSettings[0].email === registration.storeProfile.email
      && existingSettings[0].businessSegmentId === registration.storeProfile.businessSegmentId;
    if ((existingUsers.length > 0 && !expectedAdminExists) || (existingSettings.length > 0 && !expectedStoreExists)) {
      await targetConnection.close();
      targetConnection = null;
      return response.status(409).json({ success: false, message: "Choose a new, empty MongoDB database. Existing data will not be overwritten." });
    }

    const probeCollectionName = `ecart_setup_${tenantId}`;
    try {
      const probeCollection = await targetConnection.db.createCollection(probeCollectionName);
      await probeCollection.createIndex({ setupProbe: 1 });
      await probeCollection.insertOne({ setupProbe: true });
      await targetConnection.db.dropCollection(probeCollectionName);
    } catch {
      try { await targetConnection.db.dropCollection(probeCollectionName); } catch { /* Best-effort removal of the temporary permission probe. */ }
      await targetConnection.close();
      targetConnection = null;
      return response.status(400).json({
        success: false,
        message: "The Atlas database user needs read/write access plus permission to create collections and indexes on this database.",
      });
    }

    await Promise.all([TargetUser.init(), TargetStoreSettings.init()]);
    if (!expectedAdminExists) {
      await TargetUser.create({
        _id: registration.adminUserId,
        name: registration.adminName,
        email: registration.adminEmail,
        phone: registration.ownerPhone,
        password: credential.passwordHash,
        role: "admin",
      });
    }
    if (!expectedStoreExists) {
      await TargetStoreSettings.create({ key: "default", ...registration.storeProfile.toObject() });
    }

    const databaseConfig = encryptTenantUri(uri, encryptionKey, parsed.data.databaseName);
    registration.databaseConfig = databaseConfig;
    await registration.save();
    cacheTenantDatabaseConnection(tenantId, targetConnection);
    targetConnection = null;
    await runWithTenant(registration, ensureDefaultLocation);

    return response.status(201).json({
      success: true,
      data: { configured: true, databaseName: parsed.data.databaseName },
      message: "MongoDB connected. Your admin account and store profile are ready in the selected database.",
    });
  } catch (error) {
    if (targetConnection) {
      try { await targetConnection.close(); } catch { /* Keep connection errors out of responses. */ }
    }
    if (lockAcquired) {
      try { await closeTenantDatabaseConnection(tenantId); } catch { /* Best-effort cleanup after a failed setup. */ }
    }
    if (isAtlasAuthorizationError(error)) {
      return response.status(400).json({
        success: false,
        message: "Atlas rejected these credentials or permissions. Verify the database username and password, and grant read/write access to the selected database.",
      });
    }
    return next(error);
  } finally {
    if (lockAcquired) databaseSetupInProgress.delete(tenantId);
  }
});

module.exports = router;
