const PurchaseDtl = require("../models/PurchaseDtl");
const PurchaseTrn = require("../models/PurchaseTrn");
const SalesDtl = require("../models/SalesDtl");
const SalesTrn = require("../models/SalesTrn");
const { getDocumentTransactionModels } = require("../models/DocumentTransaction");

const isPurchaseDocument = (type) => type.startsWith("Purchase");
const lineTotal = (item) => Number(item.total ?? (Number(item.amount || 0) + Number(item.taxAmount || 0))) || 0;
const lineAmount = (item) => Number(item.amount) || 0;

const purchaseDetailFields = (purchaseTrn, documentType, item, sourceItemIndex) => ({
  purchaseTrn,
  documentType,
  ...(item.purchase ? { purchase: item.purchase } : {}),
  ...(item.sourcePurchase ? { sourcePurchase: item.sourcePurchase } : {}),
  ...(sourceItemIndex === undefined ? {} : { sourceItemIndex }),
  product: item.product,
  productName: item.productName,
  variant: item.variant || "",
  batchNumber: item.batchNumber || "",
  expiryDate: item.expiryDate,
  mrp: Number(item.mrp) || 0,
  rate: Number(item.rate ?? item.unitRate ?? item.unitCost) || 0,
  quantity: Number(item.quantity) || 0,
  freeQuantity: Number(item.freeQuantity) || 0,
  unitCost: Number(item.unitCost ?? item.rate ?? item.unitRate) || 0,
  discount: Number(item.discount) || 0,
  taxCode: item.taxCode || "",
  taxRate: Number(item.taxRate) || 0,
  taxAmount: Number(item.taxAmount) || 0,
  amount: lineAmount(item),
  total: lineTotal(item),
  paidAmount: 0,
  paymentStatus: "Pending",
});

const salesDetailFields = (salesTrn, documentType, item, sourceItemIndex) => ({
  salesTrn,
  documentType,
  ...(sourceItemIndex === undefined ? {} : { sourceItemIndex }),
  product: item.product,
  ...(item.purchase ? { purchase: item.purchase } : {}),
  productName: item.productName,
  variant: item.variant || "",
  batchNumber: item.batchNumber || "",
  expiryDate: item.expiryDate,
  mrp: Number(item.mrp) || 0,
  unit: item.unit || "unit",
  unitPrice: Number(item.unitPrice ?? item.rate ?? item.unitRate) || 0,
  taxCode: item.taxCode || "",
  taxRate: Number(item.taxRate) || 0,
  taxAmount: Number(item.taxAmount) || 0,
  quantity: Number(item.quantity) || 0,
  freeQuantity: Number(item.freeQuantity) || 0,
  discount: Number(item.discount) || 0,
  amount: lineAmount(item),
  total: lineTotal(item),
});

const totalsForDocument = (items) => ({
  lineCount: items.length,
  amount: Number(items.reduce((sum, item) => sum + lineAmount(item), 0).toFixed(2)),
  taxAmount: Number(items.reduce((sum, item) => sum + (Number(item.taxAmount) || 0), 0).toFixed(2)),
  total: Number(items.reduce((sum, item) => sum + lineTotal(item), 0).toFixed(2)),
});

const createDedicatedDocumentTransaction = async (document, options = {}) => {
  const models = getDocumentTransactionModels(document.documentType);
  if (!models) return null;
  const { Header, Detail } = models;
  const existing = await Header.findOne(options.transactionReturn
    ? { transactionReturn: options.transactionReturn }
    : { transactionDocument: document._id });
  if (existing) return existing;
  const items = document.items || [];
  const summary = totalsForDocument(items);
  const header = await Header.create({
    documentNumber: document.documentNumber || document.returnNumber,
    documentType: document.documentType,
    transactionDocument: options.transactionReturn ? undefined : document._id,
    transactionReturn: options.transactionReturn,
    sourceDocument: document.sourceDocument,
    convertedDocument: document.convertedDocument,
    vendor: document.vendor,
    customer: document.customer,
    partyName: document.partyName || document.customerName || "",
    location: document.location,
    documentDate: document.documentDate || document.invoiceDate,
    referenceNumber: document.referenceNumber || document.sourceEntryNo || "",
    notes: document.notes || document.reason || "",
    status: document.status || "Completed",
    lineCount: summary.lineCount,
    subtotal: summary.amount,
    discount: Number(items.reduce((sum, item) => sum + (Number(item.discount) || 0), 0).toFixed(2)),
    tax: summary.taxAmount,
    total: summary.total,
    createdBy: document.createdBy,
  });
  try {
    await Detail.insertMany(items.map((item, index) => ({
      transaction: header._id,
      transactionDocument: options.transactionReturn ? undefined : document._id,
      sourceItemIndex: item.sourceItemIndex ?? index,
      product: item.product,
      productName: item.productName,
      variant: item.variant || "",
      batchNumber: item.batchNumber || "",
      expiryDate: item.expiryDate,
      mrp: Number(item.mrp) || 0,
      quantity: Number(item.quantity) || 0,
      freeQuantity: Number(item.freeQuantity) || 0,
      rate: Number(item.rate ?? item.unitRate ?? item.unitPrice) || 0,
      unitPrice: Number(item.unitPrice ?? item.unitRate ?? item.rate) || 0,
      discount: Number(item.discount) || 0,
      taxCode: item.taxCode || "",
      taxRate: Number(item.taxRate) || 0,
      taxAmount: Number(item.taxAmount) || 0,
      amount: lineAmount(item),
      total: lineTotal(item),
      ...(item.purchase ? { purchase: item.purchase } : {}),
      ...(item.purchaseBatches ? { purchaseBatches: item.purchaseBatches } : {}),
    })));
  } catch (error) {
    await Detail.deleteMany({ transaction: header._id });
    await Header.deleteOne({ _id: header._id });
    if (error.code === 11000) return Header.findOne(options.transactionReturn
      ? { transactionReturn: options.transactionReturn }
      : { transactionDocument: document._id });
    throw error;
  }
  return header;
};

const createPurchaseDocumentLedger = async (document) => {
  const existing = await PurchaseTrn.findOne({ transactionDocument: document._id });
  if (existing) { await createDedicatedDocumentTransaction(document); return existing; }

  const summary = totalsForDocument(document.items);
  let header;
  try {
    header = await PurchaseTrn.create({
      invoiceNumber: document.documentNumber,
      invoiceGroupId: `DOC-${document._id}`,
      documentType: document.documentType,
      transactionDocument: document._id,
      sourceDocument: document.sourceDocument,
      convertedDocument: document.convertedDocument,
      vendor: document.vendor,
      vendorInvoiceNumber: document.vendorInvoiceNumber || "",
      referenceNumber: document.referenceNumber || "",
      location: document.location,
      purchaseDate: document.documentDate,
      status: document.status,
      ...summary,
    });
    await PurchaseDtl.insertMany(document.items.map((item, index) => (
      purchaseDetailFields(header._id, document.documentType, item, index)
    )));
    await createDedicatedDocumentTransaction(document);
    return header;
  } catch (error) {
    if (header) {
      await PurchaseDtl.deleteMany({ purchaseTrn: header._id });
      await PurchaseTrn.deleteOne({ _id: header._id });
    } else if (error.code === 11000) {
      const duplicate = await PurchaseTrn.findOne({ transactionDocument: document._id });
      if (duplicate) return duplicate;
    }
    throw error;
  }
};

const createSalesDocumentLedger = async (document) => {
  const existing = await SalesTrn.findOne({ transactionDocument: document._id });
  if (existing) { await createDedicatedDocumentTransaction(document); return existing; }

  const summary = totalsForDocument(document.items);
  let header;
  try {
    header = await SalesTrn.create({
      invoiceNumber: document.documentNumber,
      documentType: document.documentType,
      transactionDocument: document._id,
      sourceDocument: document.sourceDocument,
      customer: document.customer,
      customerName: document.partyName || "Walk-in Customer",
      location: document.location,
      documentDate: document.documentDate,
      referenceNumber: document.referenceNumber || "",
      notes: document.notes || "",
      status: document.status,
      subtotal: Number(document.items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.rate || 0), 0).toFixed(2)),
      itemDiscount: Number(document.items.reduce((sum, item) => sum + (Number(item.discount) || 0), 0).toFixed(2)),
      discount: Number(document.items.reduce((sum, item) => sum + (Number(item.discount) || 0), 0).toFixed(2)),
      tax: summary.taxAmount,
      total: summary.total,
      lineCount: summary.lineCount,
      paymentStatus: "Pending",
      createdBy: document.createdBy,
    });
    await SalesDtl.insertMany(document.items.map((item, index) => (
      salesDetailFields(header._id, document.documentType, item, index)
    )));
    await createDedicatedDocumentTransaction(document);
    return header;
  } catch (error) {
    if (header) {
      await SalesDtl.deleteMany({ salesTrn: header._id });
      await SalesTrn.deleteOne({ _id: header._id });
    } else if (error.code === 11000) {
      const duplicate = await SalesTrn.findOne({ transactionDocument: document._id });
      if (duplicate) return duplicate;
    }
    throw error;
  }
};

const createSalesInvoiceLedger = async (sale, sourceDocument) => {
  const existing = await SalesTrn.findOne({ posSale: sale._id });
  if (existing) return existing;

  const items = sale.items || [];
  let header;
  try {
    header = await SalesTrn.create({
      invoiceNumber: sale.invoiceNumber,
      documentType: "Sales Invoice",
      posSale: sale._id,
      sourceDocument,
      order: sale.order,
      customer: sale.customer,
      customerName: sale.customerName || "Walk-in Customer",
      location: sale.location,
      documentDate: sale.createdAt || new Date(),
      lineCount: items.length,
      subtotal: Number(sale.subtotal) || 0,
      itemDiscount: Number(sale.itemDiscount) || 0,
      promotionDiscount: Number(sale.promotionDiscount) || 0,
      discount: Number(sale.discount) || 0,
      delivery: Number(sale.delivery) || 0,
      taxRate: Number(sale.taxRate) || 0,
      tax: Number(sale.tax) || 0,
      total: Number(sale.total) || 0,
      paidAmount: Number(sale.paidAmount) || 0,
      paymentMode: sale.paymentMode || "",
      paymentStatus: sale.paymentStatus || "Pending",
      status: "Invoiced",
    });
    await SalesDtl.insertMany(items.map((item, index) => (
      salesDetailFields(header._id, "Sales Invoice", {
        ...item,
        total: lineTotal(item),
      }, index)
    )));
    return header;
  } catch (error) {
    if (header) {
      await SalesDtl.deleteMany({ salesTrn: header._id });
      await SalesTrn.deleteOne({ _id: header._id });
    } else if (error.code === 11000) {
      const duplicate = await SalesTrn.findOne({ posSale: sale._id });
      if (duplicate) return duplicate;
    }
    throw error;
  }
};

const createReturnLedger = async (entry) => {
  const purchase = entry.type === "Purchase Return";
  const headerModel = purchase ? PurchaseTrn : SalesTrn;
  const detailModel = purchase ? PurchaseDtl : SalesDtl;
  const existing = await headerModel.findOne({ transactionReturn: entry._id });
  if (existing) {
    await createDedicatedDocumentTransaction({
      ...entry.toObject(), documentNumber: entry.returnNumber, documentType: entry.type,
      documentDate: entry.invoiceDate, items: entry.items,
    }, { transactionReturn: entry._id });
    return existing;
  }

  const items = entry.items || [];
  const summary = totalsForDocument(items);
  let header;
  try {
    if (purchase) {
      header = await PurchaseTrn.create({
        invoiceNumber: entry.returnNumber,
        invoiceGroupId: `RETURN-${entry._id}`,
        documentType: "Purchase Return",
        transactionReturn: entry._id,
        sourceDocument: entry.sourceDocument,
        vendor: entry.vendor,
        vendorInvoiceNumber: entry.sourceEntryNo || "",
        referenceNumber: entry.sourceEntryNo || "",
        location: entry.location,
        purchaseDate: entry.invoiceDate,
        status: "Completed",
        ...summary,
      });
      await PurchaseDtl.insertMany(items.map((item, index) => (
        purchaseDetailFields(header._id, "Purchase Return", {
          ...item,
          sourcePurchase: item.purchase,
          purchase: undefined,
        }, index)
      )));
    } else {
      const documentType = entry.type === "Replacement" ? "Replacement" : "Sales Return";
      header = await SalesTrn.create({
        invoiceNumber: entry.returnNumber,
        documentType,
        transactionReturn: entry._id,
        sourceSale: entry.sourceSale,
        customer: entry.customer,
        customerName: entry.partyName || "Walk-in Customer",
        location: entry.location,
        documentDate: entry.invoiceDate,
        referenceNumber: entry.sourceEntryNo || "",
        status: "Completed",
        lineCount: summary.lineCount,
        subtotal: summary.amount,
        total: summary.total,
      });
      await SalesDtl.insertMany(items.map((item, index) => (
        salesDetailFields(header._id, documentType, {
          ...item,
          unitPrice: item.unitPrice ?? item.unitRate,
          total: lineTotal(item),
        }, item.sourceItemIndex ?? index)
      )));
    }
    await createDedicatedDocumentTransaction({
      ...entry.toObject(), documentNumber: entry.returnNumber, documentType: entry.type,
      documentDate: entry.invoiceDate, items: entry.items,
    }, { transactionReturn: entry._id });
    return header;
  } catch (error) {
    if (header) {
      await detailModel.deleteMany(purchase ? { purchaseTrn: header._id } : { salesTrn: header._id });
      await headerModel.deleteOne({ _id: header._id });
    } else if (error.code === 11000) {
      const duplicate = await headerModel.findOne({ transactionReturn: entry._id });
      if (duplicate) return duplicate;
    }
    throw error;
  }
};

const updateTransactionDocumentLedger = async (document, updates) => {
  if (!document) return null;
  const model = isPurchaseDocument(document.documentType) ? PurchaseTrn : SalesTrn;
  const updated = await model.findOneAndUpdate(
    { transactionDocument: document._id },
    { $set: updates },
    { new: true, runValidators: true },
  );
  const dedicated = getDocumentTransactionModels(document.documentType);
  if (dedicated) await dedicated.Header.findOneAndUpdate({ transactionDocument: document._id }, { $set: updates }, { new: true, runValidators: true });
  return updated;
};

module.exports = {
  createPurchaseDocumentLedger,
  createReturnLedger,
  createSalesDocumentLedger,
  createSalesInvoiceLedger,
  createDedicatedDocumentTransaction,
  purchaseDetailFields,
  salesDetailFields,
  updateTransactionDocumentLedger,
};
