const { AsyncLocalStorage } = require("async_hooks");
const mongoose = require("mongoose");
const crypto = require("crypto");
const Tenant = require("../models/Tenant");
const PendingTenantRegistration = require("../models/PendingTenantRegistration");
const { ensurePurchaseDetailIndexes } = require("./purchaseDetailIndexes");
const { ensureSalesLedgerCollections } = require("./ledgerCollections");

const tenantContext = new AsyncLocalStorage();
let tenantRootConnection;
const initializedDatabases = new Map();
const tenantConnections = new Map();
let tenantDatabaseEncryptionKey = "";

const initializeTenantDatabase = async (uri, encryptionKey = "") => {
  tenantDatabaseEncryptionKey = encryptionKey;
  if (!uri) return;
  if (tenantRootConnection?.readyState === 1) return;
  tenantRootConnection = await mongoose.createConnection(uri, {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
  }).asPromise();
};

const assertTenantDatabaseEmpty = async (databaseName) => {
  if (!tenantRootConnection || tenantRootConnection.readyState !== 1) {
    throw new Error("Tenant databases are not configured on this API.");
  }
  const tenantConnection = tenantRootConnection.useDb(databaseName, { useCache: true });
  const collections = await tenantConnection.db.listCollections({}, { nameOnly: true }).toArray();
  if (collections.some(({ name }) => !name.startsWith("system."))) {
    const error = new Error("The generated tenant database already contains data. No existing data was changed; retry tenant provisioning.");
    error.statusCode = 409;
    throw error;
  }
};

const getTenantModel = (modelName) => {
  const context = tenantContext.getStore();
  if (!context?.connection) return mongoose.model(modelName);
  if (context.connection.models[modelName]) return context.connection.models[modelName];
  const baseModel = mongoose.model(modelName);
  return context.connection.model(modelName, baseModel.schema, baseModel.collection.collectionName);
};

const decryptTenantUri = (config) => {
  if (!tenantDatabaseEncryptionKey) {
    throw new Error("Tenant database encryption is not configured on this API.");
  }
  const key = crypto.createHash("sha256").update(`tenant-database:${tenantDatabaseEncryptionKey}`).digest();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(config.iv, "base64"));
  decipher.setAuthTag(Buffer.from(config.authTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(config.encryptedUri, "base64")),
    decipher.final(),
  ]).toString("utf8");
};

const getTenantConnection = async (tenant) => {
  if (!tenant.databaseConfig?.encryptedUri) {
    if (!tenantRootConnection && tenant.status === "Pending") return null;
    return tenantRootConnection.useDb(tenant.databaseName, { useCache: true });
  }
  const current = tenantConnections.get(tenant.tenantId);
  if (current?.readyState === 1) return current;
  if (current?.then) return current;

  const uri = decryptTenantUri(tenant.databaseConfig);
  const connectionPromise = mongoose.createConnection(uri, {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
  }).asPromise();
  tenantConnections.set(tenant.tenantId, connectionPromise);
  try {
    const connection = await connectionPromise;
    tenantConnections.set(tenant.tenantId, connection);
    return connection;
  } catch (error) {
    tenantConnections.delete(tenant.tenantId);
    throw error;
  }
};

const cacheTenantDatabaseConnection = (tenantId, connection) => {
  tenantConnections.set(tenantId, connection);
  initializedDatabases.delete(tenantId);
};

const createTenantModel = (modelName, schema) => {
  const baseModel = mongoose.models[modelName] || mongoose.model(modelName, schema);
  return new Proxy(baseModel, {
    get(target, property) {
      const model = tenantContext.getStore()?.connection
        ? getTenantModel(modelName)
        : target;
      const value = Reflect.get(model, property, model);
      return typeof value === "function" ? value.bind(model) : value;
    },
  });
};

const runWithTenant = async (tenant, callback) => {
  const connection = await getTenantConnection(tenant);
  if (!connection) {
    return tenantContext.run({ tenantId: tenant.tenantId, connection: null, tenant }, callback);
  }
  let initialization = initializedDatabases.get(tenant.tenantId);
  if (!initialization) {
    initialization = Promise.resolve().then(async () => {
      await ensurePurchaseDetailIndexes(connection);
      const modelNames = mongoose.connection.modelNames();
      const models = modelNames.map((name) => getTenantModelForConnection(connection, name));
      await Promise.all(models.map((model) => model.init()));
      if (connection.models.PurchaseDtl) await connection.models.PurchaseDtl.createIndexes();
      await ensureSalesLedgerCollections(connection);
    });
    initializedDatabases.set(tenant.tenantId, initialization);
    initialization.catch(() => initializedDatabases.delete(tenant.tenantId));
  }
  return tenantContext.run({ tenantId: tenant.tenantId, connection, tenant }, async () => {
    await initialization;
    return callback();
  });
};

const closeTenantDatabaseConnection = async (tenantId) => {
  initializedDatabases.delete(tenantId);
  const connection = await tenantConnections.get(tenantId);
  tenantConnections.delete(tenantId);
  if (connection?.readyState === 1) await connection.close();
};

const getTenantModelForConnection = (connection, modelName) => {
  if (connection.models[modelName]) return connection.models[modelName];
  const baseModel = mongoose.model(modelName);
  return connection.model(modelName, baseModel.schema, baseModel.collection.collectionName);
};

const getCurrentTenant = () => tenantContext.getStore()?.tenant || null;
const getCurrentTenantId = () => tenantContext.getStore()?.tenantId || "";

const resolveTenant = async (tenantId) => {
  if (!tenantId) return null;
  const identifier = tenantId.toLowerCase();
  const lookup = { $or: [{ tenantId: identifier }, { slug: identifier }] };
  const tenant = await Tenant.findOne(lookup).lean();
  if (tenant) return tenant;
  const pendingRegistration = await PendingTenantRegistration.findOne({
    ...lookup,
    status: "Pending",
  }).lean();
  if (pendingRegistration) return pendingRegistration;
  const suspendedTenant = await Tenant.exists(lookup);
  if (suspendedTenant) {
    const error = new Error("This store is suspended. Contact the platform administrator.");
    error.statusCode = 403;
    throw error;
  }
  const error = new Error("This store is not available. Check the store address or contact support.");
  error.statusCode = 404;
  throw error;
};

const resolveTenantForStaffLogin = async (email) => {
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!normalizedEmail) return null;

  const tenant = await Tenant.findOne({ adminEmail: normalizedEmail }).lean();
  if (tenant) return tenant;
  return PendingTenantRegistration.findOne({
    adminEmail: normalizedEmail,
    status: "Pending",
  }).lean();
};

const isStaffLoginRequest = (request) => (
  request.method === "POST"
  && request.originalUrl.split("?")[0] === "/api/auth/login/admin"
);

const isTenantOnboardingRequest = (request) => {
  const path = request.originalUrl.split("?")[0];
  return /^\/api\/auth\/(?:login\/admin|me|logout|admin-store-setup|admin-forgot-password|admin-reset-password|forgot-password|reset-password)$/.test(path)
    || /^\/api\/tenant-database(?:\/status)?$/.test(path)
    || /^\/api\/subscription\/(?:status|plans|request|activate)$/.test(path)
    || (request.method === "GET" && path === "/api/business-segments");
};

const restrictPendingTenant = (tenant, request) => {
  if (tenant.status === "Active") return null;
  if (tenant.status === "Pending" || tenant.status === "PendingActivation") {
    if (isTenantOnboardingRequest(request)) return null;
    const error = new Error("Store operations are locked until Super Admin approval and license activation are complete.");
    error.statusCode = 403;
    error.code = "SUBSCRIPTION_REQUIRED";
    return error;
  }
  const error = new Error("This store is suspended. Contact the platform administrator.");
  error.statusCode = 403;
  return error;
};

const runWithTenantForRequest = (tenant, request, next) => {
  const restrictionError = restrictPendingTenant(tenant, request);
  if (restrictionError) return next(restrictionError);
  return runWithTenant(tenant, next);
};

const isPublicCustomerTenantRequest = (request) => {
  const path = request.originalUrl.split("?")[0];
  return /^\/api\/super-admin(?:\/|$)/.test(path)
    || /^\/api\/catalog(?:\/|$)/.test(path)
    || path === "/api/auth/onboarding-config"
    || /^\/api\/auth\/(?:admin-signup-otp|register\/admin-account)$/.test(path)
    || /^\/api\/auth\/(?:login(?:\/customer)?|register|signup-otp|forgot-password)$/.test(path);
};
const isPublicCatalogRequest = (request) => /^\/api\/catalog(?:\/|$)/.test(request.originalUrl.split("?")[0]);

const tenantDatabaseMiddleware = (request, response, next) => {
  const token = request.cookies?.accessToken;
  let tokenTenantId = "";
  if (token) {
    try {
      const jwt = require("jsonwebtoken");
      tokenTenantId = jwt.verify(token, request.app.locals.env.JWT_SECRET).tenantId || "";
    } catch {
      tokenTenantId = "";
    }
  }
  const selectedIdentifiers = [
    request.get("x-tenant-id")?.trim().toLowerCase(),
    request.get("x-tenant-slug")?.trim().toLowerCase(),
  ].filter(Boolean);
  const requestedIdentifiers = selectedIdentifiers.length
    ? selectedIdentifiers
    : isPublicCatalogRequest(request) && tokenTenantId
      ? [tokenTenantId]
      : isPublicCustomerTenantRequest(request) ? [] : [tokenTenantId].filter(Boolean);
  if (!requestedIdentifiers.length) {
    const sharedTenantMode = tenantRootConnection?.readyState === 1
      || request.app.locals.env.DIRECT_TENANT_DATABASES;
    if (!isStaffLoginRequest(request) || !sharedTenantMode) return next();
    return resolveTenantForStaffLogin(request.body?.email)
      .then((tenant) => tenant ? runWithTenantForRequest(tenant, request, next) : next())
      .catch(next);
  }
  if (
    (!tenantRootConnection || tenantRootConnection.readyState !== 1)
    && !request.app.locals.env.DIRECT_TENANT_DATABASES
  ) {
    return response.status(503).json({
      success: false,
      message: "Tenant databases are not configured on this API. Contact the platform administrator.",
    });
  }

  Promise.all([...new Set(requestedIdentifiers)].map(resolveTenant))
    .then((tenants) => {
      const tenantIds = new Set(tenants.filter(Boolean).map(({ tenantId }) => tenantId));
      if (tenants.some((tenant) => !tenant) || tenantIds.size > 1) {
        const error = new Error("The selected store does not match this session or is unavailable.");
        error.statusCode = tenants.some((tenant) => !tenant) ? 404 : 403;
        throw error;
      }
      const tenant = tenants[0];
      if (!tenant) return next();
      return runWithTenantForRequest(tenant, request, next);
    })
    .catch((error) => {
      if (!isStaffLoginRequest(request) || error.statusCode !== 404) return next(error);
      return resolveTenantForStaffLogin(request.body?.email)
        .then((tenant) => tenant ? runWithTenantForRequest(tenant, request, next) : next(error))
        .catch(next);
    });
};

module.exports = {
  createTenantModel,
  assertTenantDatabaseEmpty,
  cacheTenantDatabaseConnection,
  closeTenantDatabaseConnection,
  getCurrentTenant,
  getCurrentTenantId,
  initializeTenantDatabase,
  resolveTenant,
  resolveTenantForStaffLogin,
  runWithTenant,
  restrictPendingTenant,
  tenantDatabaseMiddleware,
};
