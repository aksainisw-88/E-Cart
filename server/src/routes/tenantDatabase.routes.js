const express = require("express");
const mongoose = require("mongoose");
const { z } = require("zod");

const PendingTenantRegistration = require("../models/PendingTenantRegistration");
const StoreSettings = require("../models/StoreSettings");
const User = require("../models/User");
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

const router = express.Router();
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
    .regex(/^[a-zA-Z0-9_-]{1,63}$/, "Use a database name containing only letters, numbers, underscores, or hyphen (maximum 63 characters).")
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
  let targetConnection;
  let lockAcquired = false;
  try {
    if (!request.app.locals.env.TENANT_MONGO_URI || !tenant || tenant.status !== "Pending") {
      return response.status(403).json({ success: false, message: "Database details can only be configured during new shared-platform signup." });
    }
    if (tenant.databaseConfig?.encryptedUri) {
      return response.status(409).json({ success: false, message: "A database is already connected for this signup." });
    }
    const encryptionKey = request.app.locals.env.CUSTOMER_DATABASE_ENCRYPTION_KEY;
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
    if (!await StoreSettings.exists({ key: "default" })) {
      return response.status(409).json({ success: false, message: "Complete store setup before connecting a database." });
    }
    const sourceAdmin = await User.findOne({ role: "admin", email: tenant.adminEmail }).select("+password").lean();
    const sourceSettings = await StoreSettings.findOne({ key: "default" }).lean();
    if (!sourceAdmin || !sourceSettings) {
      return response.status(409).json({ success: false, message: "The signup account or store details could not be found." });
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
    if (collections.some(({ name }) => !name.startsWith("system."))) {
      await targetConnection.close();
      targetConnection = null;
      return response.status(409).json({ success: false, message: "Choose an empty MongoDB database. Existing data will not be overwritten." });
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

    const databaseConfig = encryptTenantUri(uri, encryptionKey, parsed.data.databaseName);
    cacheTenantDatabaseConnection(tenantId, targetConnection);
    targetConnection = null;
    await runWithTenant({ ...tenant, databaseConfig }, async () => {
      await User.create(sourceAdmin);
      await StoreSettings.create(sourceSettings);
    });

    const registration = await PendingTenantRegistration.findOne({ tenantId, adminEmail: tenant.adminEmail, status: "Pending" });
    if (!registration) {
      throw new Error("The pending signup could not be found after the database was prepared.");
    }
    registration.databaseConfig = databaseConfig;
    await registration.save();
    try {
      await Promise.all([
        User.deleteOne({ _id: sourceAdmin._id }),
        StoreSettings.deleteOne({ key: "default" }),
      ]);
    } catch {
      console.error(`Temporary signup data cleanup failed for tenant ${tenantId}.`);
    }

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
    return next(error);
  } finally {
    if (lockAcquired) databaseSetupInProgress.delete(tenantId);
  }
});

module.exports = router;
