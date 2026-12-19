const express = require("express");
const { z } = require("zod");
const TransactionSeries = require("../models/TransactionSeries");
const StoreLocation = require("../models/StoreLocation");
const {
  documentTypes,
  ensureTransactionSeriesForLocation,
  getFinancialYear,
} = require("../utils/transactionSeries");

const router = express.Router();
const seriesSchema = z.object({
  location: z.string().regex(/^[a-f\d]{24}$/i),
  documentType: z.enum(documentTypes),
  financialYear: z.string().regex(/^\d{4}-\d{2}$/),
  prefix: z.string().trim().min(1).max(32).regex(/^[a-zA-Z0-9-]+$/),
  nextNumber: z.coerce.number().int().min(1),
  numberPadding: z.coerce.number().int().min(1).max(12),
  active: z.boolean().default(true),
});
const validFinancialYear = (value) => {
  const startYear = Number(value.slice(0, 4));
  return value === `${startYear}-${String(startYear + 1).slice(-2)}`;
};

router.get("/", async (request, response, next) => {
  try {
    const financialYear = request.query.financialYear || getFinancialYear();
    if (!/^\d{4}-\d{2}$/.test(financialYear) || !validFinancialYear(financialYear)) {
      return response.status(400).json({ success: false, message: "Choose a valid financial year." });
    }
    const locations = await StoreLocation.find({ active: true }).select("_id name").lean();
    for (const location of locations) await ensureTransactionSeriesForLocation(location, new Date(`${financialYear.slice(0, 4)}-04-01T00:00:00.000Z`));
    const data = await TransactionSeries.find({ financialYear }).populate("location", "name city isDefault").sort({ location: 1, documentType: 1 });
    response.json({ success: true, data, documentTypes, financialYear });
  } catch (error) { next(error); }
});

router.put("/:id", async (request, response, next) => {
  try {
    const parsed = seriesSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Enter a valid location, document type, financial year, prefix, and next number." });
    if (!validFinancialYear(parsed.data.financialYear)) return response.status(400).json({ success: false, message: "The financial year must end in the following year." });
    const location = await StoreLocation.findOne({ _id: parsed.data.location, active: true }).select("_id").lean();
    if (!location) return response.status(400).json({ success: false, message: "Select an active store location." });
    const currentSeries = await TransactionSeries.findById(request.params.id);
    if (!currentSeries) return response.status(404).json({ success: false, message: "Transaction series not found." });
    if (
      !currentSeries.location.equals(parsed.data.location)
      || currentSeries.documentType !== parsed.data.documentType
      || currentSeries.financialYear !== parsed.data.financialYear
    ) {
      return response.status(400).json({ success: false, message: "A series location, document type, and financial year cannot be changed after creation." });
    }
    const series = await TransactionSeries.findOneAndUpdate(
      { _id: request.params.id, nextNumber: { $lte: parsed.data.nextNumber } },
      { $set: { prefix: parsed.data.prefix.toUpperCase(), nextNumber: parsed.data.nextNumber, numberPadding: parsed.data.numberPadding, active: parsed.data.active } },
      { new: true, runValidators: true },
    ).populate("location", "name city isDefault");
    if (!series) return response.status(409).json({ success: false, message: "Next number cannot be reduced below the current sequence." });
    response.json({ success: true, data: series });
  } catch (error) {
    if (error.code === 11000) return response.status(409).json({ success: false, message: "That prefix is already used by another series in this financial year." });
    next(error);
  }
});

module.exports = router;
