const { createHash } = require("crypto");
const Purchase = require("../models/Purchase");
const PurchaseTrn = require("../models/PurchaseTrn");
const PurchaseDtl = require("../models/PurchaseDtl");
const StoreLocation = require("../models/StoreLocation");
const { getNextTransactionNumber } = require("./transactionSeries");

const valueId = (value) => value?._id || value;
const roundMoney = (value) => Number((Number(value) || 0).toFixed(2));
const normalizeText = (value) => String(value ?? "").trim();
const invoiceDateKey = (purchase) => new Date(purchase.purchaseDate || purchase.createdAt).toISOString().slice(0, 10);
const legacyGroupKey = (purchase) => {
  const invoice = String(purchase.vendorInvoiceNumber || "").trim().toLocaleLowerCase();
  if (!invoice) return `entry:${purchase._id}`;
  return `legacy:${valueId(purchase.vendor) || ""}:${invoice}:${invoiceDateKey(purchase)}:${valueId(purchase.location) || ""}`;
};
const legacyGroupId = (key) => `LEGACY-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
const invoiceGroupIdFor = (purchase) => purchase.invoiceGroupId || legacyGroupId(legacyGroupKey(purchase));
const samePurchaseInvoiceHeader = (items) => {
  if (!items.length) return false;
  const first = items[0];
  return items.every(({ data, vendor, location }) => (
    String(valueId(vendor)) === String(valueId(first.vendor))
    && String(valueId(location) || "") === String(valueId(first.location) || "")
    && normalizeText(data.vendorInvoiceNumber) === normalizeText(first.data.vendorInvoiceNumber)
    && normalizeText(data.referenceNumber) === normalizeText(first.data.referenceNumber)
    && new Date(data.purchaseDate).toISOString().slice(0, 10) === new Date(first.data.purchaseDate).toISOString().slice(0, 10)
  ));
};

const purchaseDetailFields = (purchase, purchaseTrnId = valueId(purchase.purchaseTrn)) => ({
  purchaseTrn: purchaseTrnId,
  documentType: purchase.documentType || "Purchase Invoice",
  purchase: valueId(purchase._id),
  product: valueId(purchase.product),
  productName: purchase.productName,
  variant: purchase.variant || "",
  batchNumber: purchase.batchNumber || "",
  expiryDate: purchase.expiryDate,
  mrp: Number(purchase.mrp) || 0,
  rate: Number(purchase.rate) || 0,
  quantity: Number(purchase.quantity) || 0,
  freeQuantity: Number(purchase.freeQuantity) || 0,
  unitCost: Number(purchase.unitCost) || 0,
  discount: Number(purchase.discount) || 0,
  taxCode: purchase.taxCode || "",
  taxRate: Number(purchase.taxRate) || 0,
  taxAmount: Number(purchase.taxAmount) || 0,
  amount: Number(purchase.amount) || 0,
  total: Number(purchase.total) || 0,
  paidAmount: Number(purchase.paidAmount) || 0,
  paymentStatus: purchase.paymentStatus || "Pending",
});

const getPurchaseTransactionSummary = (details) => {
  const amount = roundMoney(details.reduce((sum, detail) => sum + (Number(detail.amount) || 0), 0));
  const taxAmount = roundMoney(details.reduce((sum, detail) => sum + (Number(detail.taxAmount) || 0), 0));
  const total = roundMoney(details.reduce((sum, detail) => sum + (Number(detail.total) || 0), 0));
  const paidAmount = roundMoney(details.reduce((sum, detail) => sum + (Number(detail.paidAmount) || 0), 0));
  const due = Math.max(0, roundMoney(total - paidAmount));

  return {
    lineCount: details.length,
    amount,
    taxAmount,
    total,
    paidAmount,
    paymentStatus: due === 0 ? "Paid" : paidAmount > 0 ? "Partially paid" : "Pending",
  };
};

const recalculatePurchaseTransaction = async (purchaseTrnId) => {
  if (!purchaseTrnId) return null;
  const details = await PurchaseDtl.find({ purchaseTrn: purchaseTrnId }).select("amount taxAmount total paidAmount").lean();
  if (!details.length) {
    await PurchaseTrn.deleteOne({ _id: purchaseTrnId });
    return null;
  }
  const summary = getPurchaseTransactionSummary(details);
  return PurchaseTrn.findByIdAndUpdate(purchaseTrnId, { $set: summary }, { new: true, runValidators: true });
};

const createPurchaseTransaction = async (data, invoiceGroupId) => {
  const locationId = valueId(data.location)
    || (await StoreLocation.findOne({ isDefault: true, active: true }).select("_id").lean())?._id;
  if (!locationId) throw Object.assign(new Error("An active store location is required to create a purchase invoice."), { statusCode: 400 });
  const purchaseTrn = await PurchaseTrn.create({
    invoiceNumber: await getNextTransactionNumber("Purchase Invoice", locationId, data.purchaseDate),
    invoiceGroupId,
    documentType: "Purchase Invoice",
    sourceDocument: data.sourceDocument,
    vendor: valueId(data.vendor),
    vendorInvoiceNumber: data.vendorInvoiceNumber || "",
    referenceNumber: data.referenceNumber || "",
    location: locationId,
    purchaseDate: data.purchaseDate,
    creditDueDate: data.creditDueDate,
  });
  return purchaseTrn;
};

const syncPurchaseDetail = async (purchase) => {
  const purchaseTrnId = valueId(purchase.purchaseTrn);
  if (!purchaseTrnId) return null;
  await PurchaseDtl.findOneAndUpdate(
    { purchase: valueId(purchase._id) },
    { $set: purchaseDetailFields(purchase, purchaseTrnId) },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  );
  return recalculatePurchaseTransaction(purchaseTrnId);
};

const findLegacyGroup = async (purchase) => {
  if (purchase.invoiceGroupId) return Purchase.find({ invoiceGroupId: purchase.invoiceGroupId });
  const invoice = String(purchase.vendorInvoiceNumber || "").trim();
  if (!invoice) return [purchase];
  const date = new Date(purchase.purchaseDate || purchase.createdAt);
  const start = new Date(date);
  start.setUTCHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return Purchase.find({
    vendor: valueId(purchase.vendor),
    vendorInvoiceNumber: { $regex: `^${invoice.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    purchaseDate: { $gte: start, $lt: end },
    location: valueId(purchase.location) || null,
  });
};

const ensurePurchaseTransactions = async (purchases) => {
  const groups = new Map();
  for (const purchase of purchases) {
    const key = purchase.invoiceGroupId ? `group:${purchase.invoiceGroupId}` : legacyGroupKey(purchase);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(purchase);
  }

  for (const entries of groups.values()) {
    const members = entries[0].purchaseTrn
      ? entries
      : await findLegacyGroup(entries[0]);
    const source = members[0] || entries[0];
    const invoiceGroupId = source.invoiceGroupId || invoiceGroupIdFor(source);
    let purchaseTrn = source.purchaseTrn
      ? await PurchaseTrn.findById(valueId(source.purchaseTrn))
      : await PurchaseTrn.findOne({ invoiceGroupId });
    if (!purchaseTrn) {
      try {
        purchaseTrn = await createPurchaseTransaction(source, invoiceGroupId);
      } catch (error) {
        if (error.code !== 11000) throw error;
        purchaseTrn = await PurchaseTrn.findOne({ invoiceGroupId });
        if (!purchaseTrn) throw error;
      }
    }

    const lineIds = members.map((entry) => valueId(entry._id));
    const existingDetails = await PurchaseDtl.find({ purchase: { $in: lineIds } }).select("purchase purchaseTrn").lean();
    const detailLinks = new Map(existingDetails.map((detail) => [
      detail.purchase.toString(),
      valueId(detail.purchaseTrn)?.toString() || "",
    ]));
    const detailUpdates = members
      .filter((entry) => detailLinks.get(valueId(entry._id).toString()) !== purchaseTrn._id.toString())
      .map((entry) => ({
        updateOne: {
          filter: { purchase: valueId(entry._id) },
          update: { $set: purchaseDetailFields(entry, purchaseTrn._id) },
          upsert: true,
        },
      }));
    if (detailUpdates.length) await PurchaseDtl.bulkWrite(detailUpdates);

    const linkUpdates = members
      .filter((entry) => !valueId(entry.purchaseTrn)?.toString() || valueId(entry.purchaseTrn).toString() !== purchaseTrn._id.toString() || entry.invoiceGroupId !== invoiceGroupId)
      .map((entry) => ({
        updateOne: {
          filter: { _id: valueId(entry._id) },
          update: { $set: { purchaseTrn: purchaseTrn._id, invoiceGroupId } },
        },
      }));
    if (linkUpdates.length) await Purchase.bulkWrite(linkUpdates);
    await recalculatePurchaseTransaction(purchaseTrn._id);
  }
};

const ensurePurchaseTransactionForPurchase = async (purchase) => {
  if (purchase.purchaseTrn && await PurchaseTrn.exists({ _id: valueId(purchase.purchaseTrn) })) return;
  await ensurePurchaseTransactions(await findLegacyGroup(purchase));
};

module.exports = {
  createPurchaseTransaction,
  ensurePurchaseTransactionForPurchase,
  ensurePurchaseTransactions,
  getPurchaseTransactionSummary,
  purchaseDetailFields,
  recalculatePurchaseTransaction,
  samePurchaseInvoiceHeader,
  syncPurchaseDetail,
};
