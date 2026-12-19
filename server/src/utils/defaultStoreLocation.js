const StoreLocation = require("../models/StoreLocation");
const StoreSettings = require("../models/StoreSettings");
const TransactionSeries = require("../models/TransactionSeries");
const { ensureTransactionSeriesForLocation } = require("./transactionSeries");

const ensureDefaultLocation = async () => {
  const existing = await StoreLocation.findOne({ isDefault: true }).lean();
  if (existing) {
    await ensureTransactionSeriesForLocation(existing);
    return existing;
  }

  const settings = await StoreSettings.findOne({ key: "default" }).lean();
  const values = {
    isDefault: true,
    name: settings?.name || "My Medical Store",
    description: settings?.tagline || "",
    phone: settings?.phone || "",
    email: settings?.email || "",
    address: settings?.address || "New Delhi, India",
    city: settings?.city || "New Delhi",
    pincode: settings?.deliveryPincode || "",
    active: true,
  };
  let location;
  try {
    location = await StoreLocation.create(values);
  } catch (error) {
    if (error.code !== 11000) throw error;
    location = await StoreLocation.findOne({ isDefault: true }).lean();
    if (!location) throw error;
    await ensureTransactionSeriesForLocation(location);
    return location;
  }

  try {
    await ensureTransactionSeriesForLocation(location);
  } catch (error) {
    await Promise.all([
      TransactionSeries.deleteMany({ location: location._id }),
      StoreLocation.deleteOne({ _id: location._id }),
    ]);
    throw error;
  }
  return location;
};

module.exports = { ensureDefaultLocation };
