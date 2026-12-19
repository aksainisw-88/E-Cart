const PosSale = require("../models/PosSale");
const Purchase = require("../models/Purchase");
const PurchaseTrn = require("../models/PurchaseTrn");
const { ensurePurchaseTransactions } = require("./purchaseTransactions");

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const roundMoney = (value) => Number((Number(value) || 0).toFixed(2));
const addDays = (date, days) => new Date(new Date(date).getTime() + (Number(days) || 0) * DAY_IN_MS);

const normalizedCreditDays = (value) => value === undefined || value === null || value === "" ? 30 : Number(value) || 0;
const createCreditDueDate = (date, creditDays) => addDays(date, normalizedCreditDays(creditDays));

const assertCreditAllowed = ({ account, accountType, invoices, amount, currentOutstanding, now = new Date() }) => {
  const outstanding = currentOutstanding === undefined
    ? roundMoney(invoices.reduce(
      (sum, invoice) => sum + Math.max(0, Number(invoice.total || 0) - Number(invoice.paidAmount || 0)),
      0,
    ))
    : roundMoney(currentOutstanding);
  const creditAmount = Number(account.creditAmount) || 0;
  const newOutstanding = roundMoney(outstanding + Number(amount || 0));
  if (creditAmount > 0 && newOutstanding > creditAmount) {
    throw Object.assign(
      new Error(`${account.name}'s credit limit is ${creditAmount.toLocaleString("en-IN", { style: "currency", currency: "INR" })}. Current outstanding is ${outstanding.toLocaleString("en-IN", { style: "currency", currency: "INR" })}.`),
      { statusCode: 409 },
    );
  }

  const creditDays = normalizedCreditDays(account.creditDays);
  const overdueDays = Number(account.overdueDays) || 0;
  const overdueInvoice = invoices.find((invoice) => {
    const invoiceDate = invoice.createdAt || invoice.purchaseDate;
    if (!invoice.creditDueDate && !invoiceDate) return false;
    const dueDate = invoice.creditDueDate || createCreditDueDate(invoiceDate, creditDays);
    return now > addDays(dueDate, overdueDays);
  });
  if (overdueInvoice) {
    throw Object.assign(
      new Error(`${account.name} has an overdue ${accountType} invoice${overdueInvoice.invoiceNumber ? ` ${overdueInvoice.invoiceNumber}` : ""}. Record a payment before creating another credit transaction.`),
      { statusCode: 409 },
    );
  }
};

const assertCustomerCreditAllowed = async (customer, amount, now) => {
  const invoices = await PosSale.find({
    customer: customer._id,
    paymentStatus: { $in: ["Pending", "Partially paid"] },
  }).select("invoiceNumber total paidAmount createdAt creditDueDate").lean();
  assertCreditAllowed({ account: customer, accountType: "customer", invoices, amount, now });
};

const assertVendorCreditAllowed = async (vendor, amount, now) => {
  const legacyPurchases = await Purchase.find({
    vendor: vendor._id,
    financiallyPosted: { $ne: false },
    $or: [{ purchaseTrn: { $exists: false } }, { purchaseTrn: null }],
  });
  if (legacyPurchases.length) await ensurePurchaseTransactions(legacyPurchases);
  const invoices = await PurchaseTrn.find({
    vendor: vendor._id,
    $and: [
      { $or: [{ documentType: "Purchase Invoice" }, { documentType: { $exists: false } }] },
      { $expr: { $gt: [{ $ifNull: ["$total", 0] }, { $ifNull: ["$paidAmount", 0] }] } },
    ],
  }).select("invoiceNumber total paidAmount purchaseDate creditDueDate").lean();
  assertCreditAllowed({
    account: vendor,
    accountType: "vendor",
    invoices,
    amount,
    currentOutstanding: vendor.pendingAmount,
    now,
  });
};

module.exports = {
  assertCreditAllowed,
  assertCustomerCreditAllowed,
  assertVendorCreditAllowed,
  createCreditDueDate,
};
