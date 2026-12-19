const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const StoreLocation = require("../models/StoreLocation");
const StoreSettings = require("../models/StoreSettings");
const TransactionSeries = require("../models/TransactionSeries");
const { ensureDefaultLocation } = require("./defaultStoreLocation");

test("signup default location copies the configured store identity", async () => {
  const originals = {
    findLocation: StoreLocation.findOne,
    createLocation: StoreLocation.create,
    findSettings: StoreSettings.findOne,
    findSeries: TransactionSeries.findOne,
    createSeries: TransactionSeries.create,
  };
  const created = [];
  const locationId = new mongoose.Types.ObjectId();

  StoreLocation.findOne = () => ({ lean: async () => null });
  StoreLocation.create = async (values) => ({ ...values, _id: locationId });
  StoreSettings.findOne = () => ({
    lean: async () => ({
      name: "Daily Dawa Pharmacy",
      tagline: "Care every day",
      phone: "1234567890",
      email: "store@example.com",
      address: "12 Market Road",
      city: "Jaipur",
      deliveryPincode: "302012",
    }),
  });
  TransactionSeries.findOne = async () => null;
  TransactionSeries.create = async (series) => {
    created.push(series);
    return series;
  };

  try {
    const location = await ensureDefaultLocation();
    assert.equal(location.name, "Daily Dawa Pharmacy");
    assert.equal(location.address, "12 Market Road");
    assert.equal(location.city, "Jaipur");
    assert.equal(location.isDefault, true);
    assert.equal(created.length, 12);
  } finally {
    StoreLocation.findOne = originals.findLocation;
    StoreLocation.create = originals.createLocation;
    StoreSettings.findOne = originals.findSettings;
    TransactionSeries.findOne = originals.findSeries;
    TransactionSeries.create = originals.createSeries;
  }
});
