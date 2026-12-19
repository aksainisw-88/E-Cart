const assert = require("node:assert/strict");
const test = require("node:test");
const { getSubscriptionValidTill, isExpiredTrialSubscription } = require("./subscription");

test("a 15-day trial includes its start date in the validity window", () => {
  assert.equal(getSubscriptionValidTill("2026-12-19", 15, true), "2027-01-02");
});

test("only an active trial past its end date can be upgraded", () => {
  const expiredTrial = { isTrial: true, status: "Active", validTill: "2026-12-18" };

  assert.equal(isExpiredTrialSubscription(expiredTrial, "2026-12-19"), true);
  assert.equal(isExpiredTrialSubscription({ ...expiredTrial, validTill: "2026-12-19" }, "2026-12-19"), false);
  assert.equal(isExpiredTrialSubscription({ ...expiredTrial, status: "Suspended" }, "2026-12-19"), false);
  assert.equal(isExpiredTrialSubscription({ ...expiredTrial, isTrial: false }, "2026-12-19"), false);
});
