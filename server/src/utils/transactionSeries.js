const TransactionSeries = require("../models/TransactionSeries");
const StoreLocation = require("../models/StoreLocation");

const documentTypes = [
  "Purchase Invoice",
  "Purchase Challan",
  "Purchase Order",
  "Purchase Return",
  "Payment Entry",
  "Customer Order",
  "Sales Invoice",
  "Sales Challan",
  "Sales Order",
  "Sales Return",
  "Receipt Entry",
  "Replacement",
];

const defaultPrefixes = {
  "Purchase Invoice": "PI",
  "Purchase Challan": "PC",
  "Purchase Order": "PO",
  "Purchase Return": "PR",
  "Payment Entry": "PE",
  "Customer Order": "CO",
  "Sales Invoice": "SI",
  "Sales Challan": "SC",
  "Sales Order": "SO",
  "Sales Return": "SR",
  "Receipt Entry": "RE",
  Replacement: "RP",
};

const getFinancialYear = (value = new Date()) => {
  const date = new Date(new Date(value).getTime() + 330 * 60 * 1000);
  const year = date.getUTCFullYear();
  const startYear = date.getUTCMonth() >= 3 ? year : year - 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
};

const locationPrefix = (location, documentType) => {
  const locationCode = String(location.name || "LOC")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 2)
    .toUpperCase() || "LOC";
  const locationId = String(location._id).toUpperCase();
  return `${defaultPrefixes[documentType]}-${locationCode}-${locationId}`;
};

const ensureSeries = async (location, documentType, date = new Date()) => {
  const financialYear = getFinancialYear(date);
  const query = { location: location._id, documentType, financialYear };
  const existing = await TransactionSeries.findOne(query);
  if (existing) return existing;

  try {
    return await TransactionSeries.create({
      ...query,
      prefix: locationPrefix(location, documentType),
      nextNumber: 1,
      numberPadding: 6,
      active: true,
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const createdByAnotherRequest = await TransactionSeries.findOne(query);
    if (createdByAnotherRequest) return createdByAnotherRequest;
    throw error;
  }
};

const ensureTransactionSeriesForLocation = async (location, date = new Date()) => {
  const series = await Promise.all(documentTypes.map((documentType) => ensureSeries(location, documentType, date)));
  return series;
};

const getNextTransactionNumber = async (documentType, locationId, date = new Date()) => {
  if (!documentTypes.includes(documentType)) {
    throw Object.assign(new Error(`Transaction series is not configured for ${documentType}.`), { statusCode: 400 });
  }
  const location = await StoreLocation.findOne({ _id: locationId, active: true }).select("_id name").lean();
  if (!location) {
    throw Object.assign(new Error("Select an active store location before creating this transaction."), { statusCode: 400 });
  }
  const series = await ensureSeries(location, documentType, date);
  if (!series.active) {
    throw Object.assign(new Error(`The ${documentType} series is inactive for this location and financial year.`), { statusCode: 409 });
  }
  const issuedSeries = await TransactionSeries.findOneAndUpdate(
    { _id: series._id, active: true },
    { $inc: { nextNumber: 1 } },
    { new: false, runValidators: true },
  );
  if (!issuedSeries) {
    throw Object.assign(new Error(`The ${documentType} series is inactive for this location and financial year.`), { statusCode: 409 });
  }
  const number = String(issuedSeries.nextNumber).padStart(issuedSeries.numberPadding, "0");
  return `${issuedSeries.prefix}/${issuedSeries.financialYear}/${number}`;
};

module.exports = {
  documentTypes,
  ensureSeries,
  ensureTransactionSeriesForLocation,
  getFinancialYear,
  getNextTransactionNumber,
};
