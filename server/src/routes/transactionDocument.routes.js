const express = require("express");
const { randomUUID } = require("crypto");
const { z } = require("zod");

const PosSale = require("../models/PosSale");
const Product = require("../models/Product");
const Purchase = require("../models/Purchase");
const PurchaseDtl = require("../models/PurchaseDtl");
const PurchaseTrn = require("../models/PurchaseTrn");
const SalesTrn = require("../models/SalesTrn");
const StoreLocation = require("../models/StoreLocation");
const TransactionDocument = require("../models/TransactionDocument");
const User = require("../models/User");
const Vendor = require("../models/Vendor");
const {
  createPurchaseTransaction,
  purchaseDetailFields,
  recalculatePurchaseTransaction,
} = require("../utils/purchaseTransactions");
const {
  createPurchaseDocumentLedger,
  createSalesDocumentLedger,
  createSalesInvoiceLedger,
  updateTransactionDocumentLedger,
} = require("../utils/transactionLedger");
const { getNextTransactionNumber } = require("../utils/transactionSeries");
const { assertCustomerCreditAllowed, assertVendorCreditAllowed, createCreditDueDate } = require("../utils/creditPolicy");

const router = express.Router();
const documentTypes = ["Purchase Order", "Purchase Challan", "Sales Order", "Sales Challan"];
const inputSchema = z.object({
  documentType: z.enum(documentTypes),
  location: z.string().regex(/^[a-f\d]{24}$/i),
  vendor: z.string().regex(/^[a-f\d]{24}$/i).optional().or(z.literal("")),
  vendorInvoiceNumber: z.string().trim().max(120).optional().default(""),
  customer: z.string().regex(/^[a-f\d]{24}$/i).optional().or(z.literal("")),
  partyName: z.string().trim().max(120).optional().default(""),
  documentDate: z.coerce.date(),
  referenceNumber: z.string().trim().max(120).optional().default(""),
  notes: z.string().trim().max(1000).optional().default(""),
  items: z.array(z.object({
    product: z.string().regex(/^[a-f\d]{24}$/i),
    variant: z.string().trim().max(120).optional().default(""),
    batchNumber: z.string().trim().max(100).optional().default(""),
    expiryDate: z.coerce.date().optional(),
    mrp: z.coerce.number().min(0).optional().default(0),
    quantity: z.coerce.number().int().positive(),
    freeQuantity: z.coerce.number().int().min(0).optional().default(0),
    rate: z.coerce.number().min(0),
    discount: z.coerce.number().min(0).optional().default(0),
  })).min(1).max(100),
});

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const idOf = (value) => value?._id || value;
const roundMoney = (value) => Number((Number(value) || 0).toFixed(2));
const isPurchase = (type) => type.startsWith("Purchase");
const isOrder = (type) => type.endsWith("Order");
const challanTypeFor = (type) => type === "Purchase Order" ? "Purchase Challan" : "Sales Challan";
const menuPermissionFor = (type) => isPurchase(type) ? "/admin/purchase-entry" : "/admin/pos";
const locationFilter = (location) => location.isDefault
  ? { $and: [{ $or: [{ location: location._id }, { location: null }] }] }
  : { location: location._id };

const assignedLocation = async (request, requestedLocation) => {
  const locationId = request.user.locationId || requestedLocation;
  if (request.user.locationId && requestedLocation && requestedLocation !== request.user.locationId) {
    throw fail("You can only create documents at your assigned store location.", 403);
  }
  const location = await StoreLocation.findOne({ _id: locationId, active: true }).select("_id name isDefault").lean();
  if (!location) throw fail("Select an active store location.");
  return location;
};

const assertDocumentPermission = async (request, documentType) => {
  const user = await User.findById(request.user.id).select("menuPermissions").lean();
  if (!user) throw fail("Account no longer exists.", 401);
  if (Array.isArray(user.menuPermissions) && !user.menuPermissions.includes(menuPermissionFor(documentType))) {
    throw fail("You do not have permission to access this transaction module.", 403);
  }
};

const adjustStock = (product, location, delta) => {
  product.locationStock ||= [];
  if (!product.locationStock.length && Number(product.stock) > 0 && location.isDefault) {
    product.locationStock.push({ location: location._id, quantity: Number(product.stock) });
  }
  let stock = product.locationStock.find((entry) => idOf(entry.location).toString() === location._id.toString());
  if (!stock) {
    if (delta < 0) throw fail(`Not enough stock for ${product.name}.`, 409);
    product.locationStock.push({ location: location._id, quantity: delta });
  } else {
    if (Number(stock.quantity) + delta < 0) throw fail(`Not enough stock for ${product.name}.`, 409);
    stock.quantity = Number(stock.quantity) + delta;
  }
  product.stock = product.locationStock.reduce((total, entry) => total + (Number(entry.quantity) || 0), 0);
};

const adjustVariantStock = (product, variantName, location, delta) => {
  if (!variantName) return;
  const variant = product.variants.find((entry) => (
    String(entry._id) === variantName || entry.name.toLowerCase() === variantName.toLowerCase() || entry.sku.toLowerCase() === variantName.toLowerCase()
  ));
  if (!variant) throw fail(`Variant ${variantName} is not available for ${product.name}.`);
  const stock = variant.locationStock.find((entry) => idOf(entry.location).toString() === location._id.toString());
  if (!stock) {
    if (delta < 0) throw fail(`Not enough stock for ${product.name} (${variant.name}).`, 409);
    variant.locationStock.push({ location: location._id, quantity: delta });
  } else {
    if (Number(stock.quantity) + delta < 0) throw fail(`Not enough stock for ${product.name} (${variant.name}).`, 409);
    stock.quantity = Number(stock.quantity) + delta;
  }
};

const buildDocument = async (data, location, userId) => {
  const purchase = isPurchase(data.documentType);
  const vendor = purchase && data.vendor
    ? await Vendor.findById(data.vendor).select("_id name")
    : null;
  const customer = !purchase && data.customer
    ? await User.findOne({ _id: data.customer, role: "customer", status: "Active" }).select("_id name")
    : null;
  if (purchase && !vendor) throw fail("Select a valid vendor.");
  if (!purchase && !customer) throw fail("Select a customer for sales documents so credit terms can be enforced.");
  const items = [];
  for (const line of data.items) {
    const product = await Product.findById(line.product)
      .populate(purchase ? "purchaseTaxCategory" : "salesTaxCategory")
      .select("name variants purchaseTaxCategory salesTaxCategory");
    if (!product) throw fail("A selected product no longer exists.", 404);
    const variant = line.variant
      ? product.variants.find((entry) => String(entry._id) === line.variant || entry.name.toLowerCase() === line.variant.toLowerCase() || entry.sku.toLowerCase() === line.variant.toLowerCase())
      : null;
    if (line.variant && !variant) throw fail(`Variant ${line.variant} is not available for ${product.name}.`);
    const taxCategory = purchase ? product.purchaseTaxCategory : product.salesTaxCategory;
    const rate = Number(line.rate) || 0;
    const taxRate = Number(taxCategory?.taxRate) || 0;
    const taxAmount = roundMoney(Math.max(0, line.quantity * rate - line.discount) * taxRate / 100);
    const amount = roundMoney(Math.max(0, line.quantity * rate - line.discount));
    items.push({
      product: product._id,
      productName: product.name,
      variant: variant?.name || "",
      batchNumber: line.batchNumber,
      expiryDate: line.expiryDate,
      mrp: line.mrp,
      quantity: line.quantity,
      freeQuantity: line.freeQuantity,
      rate,
      discount: line.discount,
      taxCode: taxCategory?.taxCode || "",
      taxRate,
      taxAmount,
      amount,
      total: roundMoney(amount + taxAmount),
    });
  }
  const documentNumber = await getNextTransactionNumber(data.documentType, location._id, data.documentDate);
  return TransactionDocument.create({
    documentNumber,
    documentType: data.documentType,
    location: location._id,
    vendor: vendor?._id,
    vendorInvoiceNumber: data.vendorInvoiceNumber,
    customer: customer?._id,
    partyName: vendor?.name || customer?.name || data.partyName || "Walk-in Customer",
    documentDate: data.documentDate,
    referenceNumber: data.referenceNumber,
    notes: data.notes,
    items,
    createdBy: userId,
  });
};

router.get("/", async (request, response, next) => {
  try {
    const type = String(request.query.documentType || "");
    if (!documentTypes.includes(type)) return response.status(400).json({ success: false, message: "Select a valid document type." });
    await assertDocumentPermission(request, type);
    const location = await assignedLocation(request, request.query.location || "");
    const documents = await TransactionDocument.find({ documentType: type, location: location._id })
      .populate("location", "name")
      .populate("vendor", "name")
      .populate("customer", "name")
      .populate("sourceDocument", "documentNumber documentType")
      .populate("convertedDocument", "documentNumber documentType")
      .sort({ documentDate: -1, createdAt: -1 })
      .limit(250)
      .lean();
    response.json({ success: true, data: documents });
  } catch (error) { next(error); }
});

router.post("/", async (request, response, next) => {
  try {
    const parsed = inputSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Enter the document details and at least one valid item." });
    await assertDocumentPermission(request, parsed.data.documentType);
    const location = await assignedLocation(request, parsed.data.location);
    const document = await buildDocument(parsed.data, location, request.user.id);
    try {
      if (isPurchase(document.documentType)) await createPurchaseDocumentLedger(document);
      else await createSalesDocumentLedger(document);
    } catch (error) {
      await document.deleteOne();
      throw error;
    }
    response.status(201).json({ success: true, data: document });
  } catch (error) { next(error); }
});

router.post("/:id/convert-to-challan", async (request, response, next) => {
  try {
    const source = await TransactionDocument.findById(request.params.id);
    if (!source || !isOrder(source.documentType)) return response.status(404).json({ success: false, message: "Order not found." });
    await assertDocumentPermission(request, source.documentType);
    if (request.user.locationId && source.location.toString() !== request.user.locationId) return response.status(403).json({ success: false, message: "You can only fulfill orders at your assigned store location." });
    if (source.convertedDocument) return response.status(409).json({ success: false, message: "This order already has a challan." });
    const challan = await TransactionDocument.create({
      documentNumber: await getNextTransactionNumber(challanTypeFor(source.documentType), source.location, source.documentDate),
      documentType: challanTypeFor(source.documentType),
      location: source.location,
      vendor: source.vendor,
      customer: source.customer,
      partyName: source.partyName,
      documentDate: new Date(),
      referenceNumber: source.documentNumber,
      notes: source.notes,
      items: source.items.map((item) => ({
        product: item.product,
        productName: item.productName,
        variant: item.variant,
        batchNumber: item.batchNumber,
        expiryDate: item.expiryDate,
        mrp: item.mrp,
        quantity: item.quantity,
        freeQuantity: item.freeQuantity,
        rate: item.rate,
        discount: item.discount,
        taxCode: item.taxCode,
        taxRate: item.taxRate,
        taxAmount: item.taxAmount,
        amount: item.amount,
        total: item.total,
      })),
      sourceDocument: source._id,
      createdBy: request.user.id,
    });
    try {
      if (isPurchase(challan.documentType)) await createPurchaseDocumentLedger(challan);
      else await createSalesDocumentLedger(challan);
    } catch (error) {
      await challan.deleteOne();
      throw error;
    }
    source.convertedDocument = challan._id;
    source.status = "Challan created";
    await source.save();
    await updateTransactionDocumentLedger(source, { status: source.status, convertedDocument: challan._id });
    response.status(201).json({ success: true, data: challan });
  } catch (error) { next(error); }
});

router.post("/:id/post", async (request, response, next) => {
  try {
    const document = await TransactionDocument.findById(request.params.id);
    if (!document || !document.documentType.endsWith("Challan")) return response.status(404).json({ success: false, message: "Challan not found." });
    await assertDocumentPermission(request, document.documentType);
    if (request.user.locationId && document.location.toString() !== request.user.locationId) return response.status(403).json({ success: false, message: "You can only post documents at your assigned store location." });
    if (document.status !== "Open") return response.status(409).json({ success: false, message: "Only an open challan can be posted." });
    const location = await StoreLocation.findOne({ _id: document.location, active: true }).select("_id name isDefault").lean();
    if (!location) throw fail("The challan location is inactive.");

    if (document.documentType === "Purchase Challan") {
      if (await Purchase.exists({ sourceDocument: document._id })) {
        throw fail("Stock batches already exist for this challan. Review the inventory before retrying.", 409);
      }
      const productMap = new Map();
      for (const item of document.items) {
        if (!productMap.has(item.product.toString())) {
          const product = await Product.findById(item.product);
          if (!product) throw fail(`Product ${item.productName} no longer exists.`, 404);
          productMap.set(item.product.toString(), product);
        }
      }
      for (let index = 0; index < document.items.length; index += 1) {
        const item = document.items[index];
        const product = productMap.get(item.product.toString());
        const quantity = item.quantity + item.freeQuantity;
        const purchase = await Purchase.create({
          invoiceNumber: `${document.documentNumber}-${String(index + 1).padStart(3, "0")}`,
          invoiceGroupId: `CHALLAN-${document._id}`,
          documentType: "Purchase Challan",
          financiallyPosted: false,
          sourceDocument: document._id,
          vendor: document.vendor,
          product: item.product,
          productName: item.productName,
          variant: item.variant,
          location: document.location,
          batchNumber: item.batchNumber,
          expiryDate: item.expiryDate,
          mrp: item.mrp,
          rate: item.rate,
          quantity: item.quantity,
          freeQuantity: item.freeQuantity,
          remainingQuantity: quantity,
          unitCost: item.rate,
          taxCode: item.taxCode,
          taxRate: item.taxRate,
          taxAmount: 0,
          amount: 0,
          total: 0,
          purchaseDate: document.documentDate,
        });
        adjustStock(product, location, quantity);
        adjustVariantStock(product, item.variant, location, quantity);
        product.costPrice = item.rate;
        product.vendorName = document.partyName;
        product.purchaseDate = document.documentDate;
        await product.save();
        item.purchaseBatches = [{ purchase: purchase._id, quantity }];
      }
    } else {
      const customer = await User.findOne({ _id: document.customer, role: "customer", status: "Active" })
        .select("_id name creditDays creditAmount overdueDays").lean();
      if (!customer) throw fail("Select an active customer for a sales challan invoice.");
      const expectedTotal = roundMoney(document.items.reduce((sum, item) => sum + Number(item.total || 0), 0));
      await assertCustomerCreditAllowed(customer, expectedTotal);
      const locationBatches = locationFilter(location);
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const productIds = [...new Set(document.items.map((item) => item.product.toString()))];
      await Purchase.updateMany(
        { product: { $in: productIds }, ...locationBatches, remainingQuantity: { $exists: false } },
        [{ $set: { remainingQuantity: { $add: [{ $ifNull: ["$quantity", 0] }, { $ifNull: ["$freeQuantity", 0] }] } } }],
        { updatePipeline: true },
      );
      const stagedProducts = new Map();
      const stagedBatches = new Map();
      const itemAllocations = [];
      for (const item of document.items) {
        const productId = item.product.toString();
        let product = stagedProducts.get(productId);
        if (!product) {
          product = await Product.findById(item.product);
          if (product) stagedProducts.set(productId, product);
        }
        if (!product) throw fail(`Product ${item.productName} no longer exists.`, 404);
        const quantity = item.quantity + item.freeQuantity;
        const batchFilter = {
          product: item.product,
          ...locationBatches,
          ...(item.variant ? { variant: item.variant } : { variant: "" }),
          remainingQuantity: { $gt: 0 },
          $or: [{ expiryDate: { $exists: false } }, { expiryDate: null }, { expiryDate: { $gte: today } }],
        };
        const batchIdentityFilter = {
          product: item.product,
          ...locationBatches,
          ...(item.variant ? { variant: item.variant } : { variant: "" }),
        };
        const hasTrackedBatches = await Purchase.exists(batchIdentityFilter);
        const fetchedBatches = await Purchase.find(batchFilter).sort({ expiryDate: 1, purchaseDate: 1 });
        const batches = fetchedBatches.map((batch) => {
          const batchId = batch._id.toString();
          if (!stagedBatches.has(batchId)) stagedBatches.set(batchId, batch);
          return stagedBatches.get(batchId);
        });
        let remaining = quantity;
        const allocations = [];
        for (const batch of batches) {
          if (!remaining) break;
          const taken = Math.min(Number(batch.remainingQuantity) || 0, remaining);
          if (taken <= 0) continue;
          batch.remainingQuantity -= taken;
          allocations.push({ purchase: batch._id, quantity: taken });
          remaining -= taken;
        }
        if (hasTrackedBatches && !batches.length) throw fail(`No unexpired stock batch is available for ${item.productName}.`, 409);
        if (batches.length && remaining > 0) throw fail(`Purchase batches do not have enough stock for ${item.productName}.`, 409);
        adjustStock(product, location, -quantity);
        adjustVariantStock(product, item.variant, location, -quantity);
        itemAllocations.push({ item, allocations });
      }
      for (const batch of stagedBatches.values()) await batch.save();
      for (const product of stagedProducts.values()) await product.save();
      itemAllocations.forEach(({ item, allocations }) => { item.purchaseBatches = allocations; });
    }
    document.status = "Posted";
    await document.save();
    await updateTransactionDocumentLedger(document, { status: document.status });
    if (document.sourceDocument) {
      await TransactionDocument.findByIdAndUpdate(document.sourceDocument, { $set: { status: "Fulfilled" } });
      await updateTransactionDocumentLedger(
        await TransactionDocument.findById(document.sourceDocument),
        { status: "Fulfilled" },
      );
    }
    response.json({ success: true, data: document });
  } catch (error) { next(error); }
});

router.post("/:id/invoice", async (request, response, next) => {
  try {
    const document = await TransactionDocument.findById(request.params.id);
    if (!document || !document.documentType.endsWith("Challan")) return response.status(404).json({ success: false, message: "Challan not found." });
    await assertDocumentPermission(request, document.documentType);
    if (request.user.locationId && document.location.toString() !== request.user.locationId) return response.status(403).json({ success: false, message: "You can only invoice documents at your assigned store location." });
    if (document.status !== "Posted") return response.status(409).json({ success: false, message: "Post the challan before creating an invoice." });
    const location = await StoreLocation.findOne({ _id: document.location, active: true }).select("_id").lean();
    if (!location) throw fail("The challan location is inactive.");

    if (document.documentType === "Purchase Challan") {
      const vendorCreditAccount = await Vendor.findById(document.vendor).select("_id name creditDays creditAmount overdueDays pendingAmount");
      if (!vendorCreditAccount) throw fail("The vendor for this purchase challan no longer exists.", 404);
      const invoiceTotal = roundMoney(document.items.reduce(
        (sum, item) => sum + Math.max(0, Number(item.quantity || 0) * Number(item.rate || 0) - Number(item.discount || 0)) + Number(item.taxAmount || 0),
        0,
      ));
      await assertVendorCreditAllowed(vendorCreditAccount, invoiceTotal);
      const purchaseDate = request.body.purchaseDate ? new Date(request.body.purchaseDate) : new Date();
      const invoiceGroupId = `DOC-${randomUUID()}`;
      const transaction = await createPurchaseTransaction({
        vendor: document.vendor,
        vendorInvoiceNumber: request.body.vendorInvoiceNumber || document.vendorInvoiceNumber || "",
        referenceNumber: document.documentNumber,
        sourceDocument: document._id,
        location: document.location,
        purchaseDate,
        creditDueDate: createCreditDueDate(purchaseDate, vendorCreditAccount.creditDays),
      }, invoiceGroupId);
      const purchaseIds = document.items.flatMap((item) => item.purchaseBatches.map((batch) => batch.purchase));
      const purchases = await Purchase.find({ _id: { $in: purchaseIds } });
      if (purchases.length !== purchaseIds.length) throw fail("One or more received stock batches are missing.", 409);
      for (const purchase of purchases) {
        const item = document.items.find((line) => line.purchaseBatches.some((batch) => batch.purchase.toString() === purchase._id.toString()));
        if (!item) continue;
        const lineAmount = roundMoney(Math.max(0, item.quantity * item.rate - item.discount));
        purchase.documentType = "Purchase Invoice";
        purchase.financiallyPosted = true;
        purchase.purchaseTrn = transaction._id;
        purchase.invoiceGroupId = invoiceGroupId;
        purchase.vendorInvoiceNumber = String(request.body.vendorInvoiceNumber || document.vendorInvoiceNumber || "").trim();
        purchase.referenceNumber = document.documentNumber;
        purchase.purchaseDate = transaction.purchaseDate;
        purchase.rate = item.rate;
        purchase.unitCost = item.rate;
        purchase.discount = item.discount;
        purchase.taxCode = item.taxCode;
        purchase.taxRate = item.taxRate;
        purchase.taxAmount = item.taxAmount;
        purchase.amount = lineAmount;
        purchase.total = roundMoney(lineAmount + item.taxAmount);
        await purchase.save();
        await PurchaseDtl.create(purchaseDetailFields(purchase, transaction._id));
      }
      await recalculatePurchaseTransaction(transaction._id);
      const vendor = await Vendor.findById(document.vendor);
      if (vendor) {
        vendor.pendingAmount = Number(vendor.pendingAmount || 0) + purchases.reduce((sum, purchase) => {
          const item = document.items.find((line) => line.purchaseBatches.some((batch) => batch.purchase.toString() === purchase._id.toString()));
          return sum + (item ? roundMoney(Math.max(0, item.quantity * item.rate - item.discount) + item.taxAmount) : 0);
        }, 0);
        await vendor.save();
      }
      document.invoice = transaction._id;
      document.invoiceModel = "PurchaseTrn";
    } else {
      const customer = await User.findOne({ _id: document.customer, role: "customer", status: "Active" })
        .select("_id name creditDays creditAmount overdueDays").lean();
      if (!customer) throw fail("Select an active customer for a sales challan invoice.");
      const invoiceItems = [];
      let subtotal = 0;
      let itemDiscount = 0;
      let tax = 0;
      for (const item of document.items) {
        const paidQuantity = item.quantity;
        const totalStockQuantity = item.quantity + item.freeQuantity;
        let remainingPaid = paidQuantity;
        let remainingFree = item.freeQuantity;
        const allocations = item.purchaseBatches.length ? item.purchaseBatches : [{ purchase: null, quantity: totalStockQuantity }];
        for (const allocation of allocations) {
          const allocatedQuantity = Number(allocation.quantity) || totalStockQuantity;
          const paid = Math.min(remainingPaid, allocatedQuantity);
          const free = Math.min(remainingFree, allocatedQuantity - paid);
          const discount = roundMoney(item.discount * paid / Math.max(1, paidQuantity));
          const taxAmount = roundMoney(item.taxAmount * paid / Math.max(1, paidQuantity));
          const lineAmount = roundMoney(Math.max(0, paid * item.rate - discount));
          invoiceItems.push({
            product: item.product,
            purchase: allocation.purchase,
            productName: item.productName,
            variant: item.variant,
            batchNumber: item.batchNumber,
            expiryDate: item.expiryDate,
            mrp: item.mrp,
            unitPrice: item.rate,
            taxCode: item.taxCode,
            taxRate: item.taxRate,
            taxAmount,
            quantity: paid,
            freeQuantity: free,
            discount,
            amount: lineAmount,
          });
          subtotal += paid * item.rate;
          itemDiscount += discount;
          tax += taxAmount;
          remainingPaid -= paid;
          remainingFree -= free;
        }
      }
      const invoiceDate = new Date();
      const total = roundMoney(subtotal - itemDiscount + tax);
      await assertCustomerCreditAllowed(customer, total);
      const sale = await PosSale.create({
        invoiceNumber: await getNextTransactionNumber("Sales Invoice", document.location, invoiceDate),
        customer: customer._id,
        customerName: customer.name,
        customerSource: document.customer ? "Offline" : "Walk-in",
        location: document.location,
        items: invoiceItems,
        subtotal: roundMoney(subtotal),
        itemDiscount: roundMoney(itemDiscount),
        discount: roundMoney(itemDiscount),
        taxRate: subtotal > itemDiscount ? Number((tax / (subtotal - itemDiscount) * 100).toFixed(4)) : 0,
        tax: roundMoney(tax),
        total,
        paymentMode: "Credit",
        paymentStatus: "Pending",
        creditDueDate: createCreditDueDate(invoiceDate, customer.creditDays),
      });
      try {
        await createSalesInvoiceLedger(sale, document._id);
      } catch (error) {
        await PosSale.deleteOne({ _id: sale._id });
        throw error;
      }
      document.invoice = sale._id;
      document.invoiceModel = "PosSale";
    }
    document.status = "Invoiced";
    await document.save();
    const invoiceLedger = document.invoiceModel === "PurchaseTrn"
      ? document.invoice
      : await SalesTrn.findOne({ posSale: document.invoice }).select("_id").lean();
    await updateTransactionDocumentLedger(document, {
      status: document.status,
      invoice: invoiceLedger?._id || invoiceLedger,
      invoiceModel: document.invoiceModel === "PurchaseTrn" ? "PurchaseTrn" : "SalesTrn",
    });
    const invoice = document.invoiceModel === "PurchaseTrn"
      ? await PurchaseTrn.findById(document.invoice)
      : await PosSale.findById(document.invoice);
    response.status(201).json({ success: true, data: { document, invoice } });
  } catch (error) { next(error); }
});

module.exports = router;
