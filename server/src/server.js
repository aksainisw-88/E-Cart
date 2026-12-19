const dotenv = require("dotenv");
const mongoose = require("mongoose");

dotenv.config();

const app = require("./app");
const { connectDatabase } = require("./config/database");
const env = require("./config/env");
const { syncExistingStaffCredentials } = require("./utils/clientCredentials");
const { ensureSalesLedgerCollections } = require("./utils/ledgerCollections");
const { ensurePurchaseDetailIndexes } = require("./utils/purchaseDetailIndexes");
const { initializeTenantDatabase } = require("./utils/tenantDatabase");

const startServer = async () => {
  try {
    await connectDatabase(
      env.MONGO_URI,
      env.SUPER_ADMIN_MONGO_URI,
      env.NODE_ENV,
      env.CUSTOMER_DATABASE_ENCRYPTION_KEY,
      env.TENANT_MONGO_URI,
      env.DIRECT_TENANT_DATABASES,
    );
    await initializeTenantDatabase(env.TENANT_MONGO_URI, env.CUSTOMER_DATABASE_ENCRYPTION_KEY);
    await ensurePurchaseDetailIndexes(mongoose.connection);
    if (mongoose.models.PurchaseDtl) await mongoose.models.PurchaseDtl.createIndexes();
    await ensureSalesLedgerCollections(mongoose.connection);
    const syncedCredentials = await syncExistingStaffCredentials(env);
    if (syncedCredentials) console.log(`Verified ${syncedCredentials} existing staff credential(s) in the Super Admin database`);

    app.listen(env.PORT, () => {
      console.log(`E-Mart API listening on http://localhost:${env.PORT}`);
    });
  } catch (error) {
    console.error("Unable to start server:", error);
    process.exit(1);
  }
};

startServer();
