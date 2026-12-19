const assert = require("node:assert/strict");
const test = require("node:test");
const Tenant = require("../models/Tenant");
const PendingTenantRegistration = require("../models/PendingTenantRegistration");
const { resolveTenantForStaffLogin } = require("./tenantDatabase");

const withLookupStubs = async (tenantLookup, pendingLookup, callback) => {
  const originalTenantFindOne = Tenant.findOne;
  const originalPendingFindOne = PendingTenantRegistration.findOne;
  Tenant.findOne = tenantLookup;
  PendingTenantRegistration.findOne = pendingLookup;
  try {
    await callback();
  } finally {
    Tenant.findOne = originalTenantFindOne;
    PendingTenantRegistration.findOne = originalPendingFindOne;
  }
};

test("staff login tenant lookup normalizes email and prefers an active tenant", async () => {
  const tenant = { tenantId: "tenant-123" };
  await withLookupStubs(
    (query) => {
      assert.deepEqual(query, { adminEmail: "owner@example.com" });
      return { lean: async () => tenant };
    },
    () => assert.fail("Pending registrations should not be queried when an active tenant matches."),
    async () => assert.equal(await resolveTenantForStaffLogin(" Owner@Example.com "), tenant),
  );
});

test("staff login tenant lookup falls back to a pending signup", async () => {
  const registration = { tenantId: "pending-123", status: "Pending" };
  await withLookupStubs(
    () => ({ lean: async () => null }),
    (query) => {
      assert.deepEqual(query, { adminEmail: "owner@example.com", status: "Pending" });
      return { lean: async () => registration };
    },
    async () => assert.equal(await resolveTenantForStaffLogin("OWNER@example.com"), registration),
  );
});

test("staff login tenant lookup skips empty email addresses", async () => {
  await withLookupStubs(
    () => assert.fail("Empty email should not query tenants."),
    () => assert.fail("Empty email should not query pending registrations."),
    async () => assert.equal(await resolveTenantForStaffLogin("  "), null),
  );
});
