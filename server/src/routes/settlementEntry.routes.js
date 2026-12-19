const express = require("express");
const { z } = require("zod");

const PosSale = require("../models/PosSale");
const Purchase = require("../models/Purchase");
const PurchaseDtl = require("../models/PurchaseDtl");
const PurchaseTrn = require("../models/PurchaseTrn");
const SettlementEntry = require("../models/SettlementEntry");
const StoreLocation = require("../models/StoreLocation");
const User = require("../models/User");
const Vendor = require("../models/Vendor");
const VendorPayment = require("../models/VendorPayment");
const {
  ensurePurchaseTransactions,
  recalculatePurchaseTransaction,
} = require("../utils/purchaseTransactions");
const { getNextTransactionNumber } = require("../utils/transactionSeries");

const router = express.Router();
const entryTypes = ["Payment Entry", "Receipt Entry"];
const entrySchema = z.object({
  documentType: z.enum(entryTypes),
  location: z.string().regex(/^[a-f\d]{24}$/i),
  vendor: z.string().regex(/^[a-f\d]{24}$/i).optional().or(z.literal("")),
  customer: z.string().regex(/^[a-f\d]{24}$/i).optional().or(z.literal("")),
  partyName: z.string().trim().max(120).optional().default(""),
  paymentMode: z.enum(["Cash", "UPI", "Card", "Bank transfer", "Cheque", "Online"]),
  entryDate: z.coerce.date(),
  notes: z.string().trim().max(500).optional().default(""),
  allocations: z.array(z.object({
    invoice: z.string().regex(/^[a-f\d]{24}$/i),
    amount: z.coerce.number().positive(),
  })).min(1).max(100),
});

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const menuPermissionFor = (type) => type === "Payment Entry" ? "/admin/purchase-entry" : "/admin/pos";
const roundMoney = (value) => Number((Number(value) || 0).toFixed(2));
const locationFilter = (location) => location.isDefault
  ? { $or: [{ location: location._id }, { location: null }] }
  : { location: location._id };

const assertEntryPermission = async (request, type) => {
  const user = await User.findById(request.user.id).select("menuPermissions").lean();
  if (!user) throw fail("Account no longer exists.", 401);
  if (Array.isArray(user.menuPermissions) && !user.menuPermissions.includes(menuPermissionFor(type))) {
    throw fail("You do not have permission to access this transaction module.", 403);
  }
};

const resolveLocation = async (request, requestedLocation) => {
  const locationId = request.user.locationId || requestedLocation;
  if (request.user.locationId && requestedLocation !== request.user.locationId) {
    throw fail("You can only record entries at your assigned store location.", 403);
  }
  const location = await StoreLocation.findOne({ _id: locationId, active: true }).select("_id name isDefault").lean();
  if (!location) throw fail("Select an active store location.");
  return location;
};

router.get("/invoices", async (request, response, next) => {
  try {
    const type = String(request.query.documentType || "");
    if (!entryTypes.includes(type)) return response.status(400).json({ success: false, message: "Select Payment Entry or Receipt Entry." });
    await assertEntryPermission(request, type);
    const location = await resolveLocation(request, String(request.query.location || ""));
    if (type === "Payment Entry") {
      const filter = { ...locationFilter(location), financiallyPosted: { $ne: false } };
      if (request.query.party) filter.vendor = request.query.party;
      const purchases = await Purchase.find(filter);
      await ensurePurchaseTransactions(purchases.filter((purchase) => !purchase.purchaseTrn));
      const invoiceFilter = {
        $and: [
          locationFilter(location),
          { $or: [{ documentType: "Purchase Invoice" }, { documentType: { $exists: false } }] },
          { total: { $gt: 0 } },
          ...(request.query.party ? [{ vendor: request.query.party }] : []),
        ],
      };
      const invoices = await PurchaseTrn.find(invoiceFilter)
        .populate("vendor", "name")
        .populate("location", "name")
        .sort({ purchaseDate: 1, createdAt: 1 })
        .limit(500)
        .lean();
      const data = invoices.map((invoice) => ({
        invoice: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
        party: invoice.vendor?.name || "",
        partyId: invoice.vendor?._id || invoice.vendor,
        location: invoice.location?.name || "",
        date: invoice.purchaseDate,
        total: Number(invoice.total) || 0,
        paidAmount: Number(invoice.paidAmount) || 0,
        due: roundMoney(Math.max(0, Number(invoice.total || 0) - Number(invoice.paidAmount || 0))),
      })).filter((invoice) => invoice.due > 0);
      return response.json({ success: true, data });
    }

    const filter = { location: location._id, paymentStatus: { $ne: "Paid" } };
    if (request.query.walkIn === "1") filter.customer = null;
    else if (request.query.party) filter.customer = request.query.party;
    else return response.json({ success: true, data: [] });
    const sales = await PosSale.find(filter).populate("customer", "name").populate("location", "name").sort({ createdAt: 1 }).limit(500).lean();
    const data = sales.map((sale) => {
      const paidAmount = sale.paymentStatus === "Paid" ? Number(sale.total) || 0 : Number(sale.paidAmount) || 0;
      return {
        invoice: sale._id,
        invoiceNumber: sale.invoiceNumber,
        party: sale.customer?.name || sale.customerName || "Walk-in Customer",
        partyId: sale.customer?._id || sale.customer || "",
        location: sale.location?.name || "",
        date: sale.createdAt,
        total: Number(sale.total) || 0,
        paidAmount,
        due: roundMoney(Math.max(0, Number(sale.total || 0) - paidAmount)),
      };
    }).filter((invoice) => invoice.due > 0);
    response.json({ success: true, data });
  } catch (error) { next(error); }
});

router.get("/", async (request, response, next) => {
  try {
    const type = String(request.query.documentType || "");
    if (!entryTypes.includes(type)) return response.status(400).json({ success: false, message: "Select Payment Entry or Receipt Entry." });
    await assertEntryPermission(request, type);
    const location = await resolveLocation(request, String(request.query.location || ""));
    const entries = await SettlementEntry.find({ documentType: type, location: location._id })
      .populate("vendor", "name")
      .populate("customer", "name")
      .populate("location", "name")
      .sort({ entryDate: -1, createdAt: -1 })
      .limit(250)
      .lean();
    response.json({ success: true, data: entries });
  } catch (error) { next(error); }
});

router.post("/", async (request, response, next) => {
  try {
    const parsed = entrySchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Enter a valid entry and at least one invoice allocation." });
    const data = parsed.data;
    await assertEntryPermission(request, data.documentType);
    const location = await resolveLocation(request, data.location);
    if (new Set(data.allocations.map((item) => item.invoice)).size !== data.allocations.length) {
      return response.status(400).json({ success: false, message: "Each invoice can only be allocated once per entry." });
    }
    if (data.documentType === "Payment Entry" && (!data.vendor || data.customer)) {
      return response.status(400).json({ success: false, message: "Select a vendor for a payment entry." });
    }
    if (data.documentType === "Receipt Entry" && data.paymentMode === "Bank transfer") {
      return response.status(400).json({ success: false, message: "Choose a supported receipt payment method." });
    }
    if (data.documentType === "Payment Entry" && data.paymentMode === "Online") {
      return response.status(400).json({ success: false, message: "Choose a supported payment method." });
    }

    const allocationRows = [];
    const paymentPlan = [];
    if (data.documentType === "Payment Entry") {
      const invoiceIds = data.allocations.map((item) => item.invoice);
      const invoices = await PurchaseTrn.find({
        _id: { $in: invoiceIds },
        vendor: data.vendor,
        $and: [
          locationFilter(location),
          { $or: [{ documentType: "Purchase Invoice" }, { documentType: { $exists: false } }] },
        ],
      }).lean();
      if (invoices.length !== invoiceIds.length) throw fail("A selected purchase invoice was not found for this vendor and location.", 404);
      const purchases = await Purchase.find({ purchaseTrn: { $in: invoiceIds } });
      await ensurePurchaseTransactions(purchases);
      const details = await PurchaseDtl.find({ purchaseTrn: { $in: invoiceIds } }).sort({ createdAt: 1 });
      if (!details.length) throw fail("The selected purchase invoices have no detail lines to allocate.", 409);
      const detailsByInvoice = new Map();
      details.forEach((detail) => {
        const key = detail.purchaseTrn.toString();
        if (!detailsByInvoice.has(key)) detailsByInvoice.set(key, []);
        detailsByInvoice.get(key).push(detail);
      });
      const invoiceMap = new Map(invoices.map((invoice) => [invoice._id.toString(), invoice]));
      for (const allocation of data.allocations) {
        const invoice = invoiceMap.get(allocation.invoice);
        const due = roundMoney(Math.max(0, Number(invoice.total || 0) - Number(invoice.paidAmount || 0)));
        if (allocation.amount > due) throw fail(`Payment exceeds the balance on invoice ${invoice.invoiceNumber}.`);
        const amount = roundMoney(allocation.amount);
        allocationRows.push({ purchaseTrn: invoice._id, invoiceNumber: invoice.invoiceNumber, amount });
        let remaining = amount;
        for (const detail of detailsByInvoice.get(invoice._id.toString()) || []) {
          if (remaining <= 0) break;
          const lineDue = roundMoney(Math.max(0, Number(detail.total || 0) - Number(detail.paidAmount || 0)));
          const applied = Math.min(lineDue, remaining);
          if (!applied) continue;
          paymentPlan.push({ detail, amount: applied, purchaseTrn: invoice._id, invoiceNumber: invoice.invoiceNumber });
          remaining = roundMoney(remaining - applied);
        }
        if (remaining > 0) throw fail(`Could not allocate the full amount to invoice ${invoice.invoiceNumber}.`);
      }
    } else {
      const invoiceIds = data.allocations.map((item) => item.invoice);
      const invoices = await PosSale.find({ _id: { $in: invoiceIds }, location: location._id }).lean();
      if (invoices.length !== invoiceIds.length) throw fail("A selected sales invoice was not found at this location.", 404);
      const invoiceMap = new Map(invoices.map((invoice) => [invoice._id.toString(), invoice]));
      const customerIds = new Set(invoices.map((invoice) => invoice.customer?.toString() || ""));
      const customerNames = new Set(invoices.filter((invoice) => !invoice.customer).map((invoice) => invoice.customerName || "Walk-in Customer"));
      if (customerIds.size > 1 || customerNames.size > 1) {
        throw fail("All selected invoices must belong to the same customer.");
      }
      const invoiceCustomerId = invoices[0]?.customer?.toString() || "";
      if (data.customer && invoiceCustomerId !== data.customer) throw fail("The selected invoices do not belong to this customer.");
      let customerId = data.customer || "";
      let customerName = "";
      for (const allocation of data.allocations) {
        const invoice = invoiceMap.get(allocation.invoice);
        if (invoice.paymentStatus === "Paid") throw fail(`Invoice ${invoice.invoiceNumber} is already paid.`);
        const invoiceCustomer = invoice.customer?.toString() || "";
        if (invoiceCustomer !== invoiceCustomerId) throw fail("All selected invoices must belong to the same customer.");
        if (!customerId) customerId = invoiceCustomerId;
        const currentName = invoice.customerName || "";
        if (!customerName) customerName = currentName;
        else if (!customerId && customerName !== currentName) throw fail("All walk-in invoices in one receipt must belong to the same customer name.");
        const paidAmount = Number(invoice.paidAmount) || 0;
        const due = roundMoney(Math.max(0, Number(invoice.total || 0) - paidAmount));
        if (allocation.amount > due) throw fail(`Receipt exceeds the balance on invoice ${invoice.invoiceNumber}.`);
        allocationRows.push({ posSale: invoice._id, invoiceNumber: invoice.invoiceNumber, amount: roundMoney(allocation.amount) });
      }
      if (customerId && !data.customer) {
        const customer = await User.findById(customerId).select("name").lean();
        if (!customer) throw fail("The selected customer no longer exists.", 404);
        data.customer = customerId;
        data.partyName = customer.name;
      } else if (!customerId) {
        data.partyName = customerName || "Walk-in Customer";
      }
    }

    const amount = roundMoney(allocationRows.reduce((sum, allocation) => sum + allocation.amount, 0));
    const party = data.documentType === "Payment Entry"
      ? await Vendor.findById(data.vendor).select("name")
      : data.customer ? await User.findById(data.customer).select("name") : null;
    if (data.documentType === "Payment Entry" && !party) throw fail("The selected vendor no longer exists.", 404);
    const entry = await SettlementEntry.create({
      documentNumber: await getNextTransactionNumber(data.documentType, location._id, data.entryDate),
      documentType: data.documentType,
      location: location._id,
      vendor: data.documentType === "Payment Entry" ? data.vendor : undefined,
      customer: data.documentType === "Receipt Entry" ? data.customer || undefined : undefined,
      partyName: party?.name || data.partyName || "Walk-in Customer",
      paymentMode: data.paymentMode,
      entryDate: data.entryDate,
      amount,
      notes: data.notes,
      allocations: allocationRows,
      createdBy: request.user.id,
    });

    if (data.documentType === "Payment Entry") {
      const vendor = await Vendor.findById(data.vendor);
      const purchaseIds = paymentPlan.map((plan) => plan.detail.purchase);
      const purchases = await Purchase.find({ _id: { $in: purchaseIds } });
      const purchaseMap = new Map(purchases.map((purchase) => [purchase._id.toString(), purchase]));
      if (purchaseMap.size !== new Set(purchaseIds.map((id) => id.toString())).size) {
        throw fail("A purchase line for this payment no longer exists.", 409);
      }
      for (const plan of paymentPlan) {
        const { detail, amount: applied } = plan;
        detail.paidAmount = roundMoney(Number(detail.paidAmount || 0) + applied);
        detail.paymentStatus = detail.paidAmount >= detail.total ? "Paid" : "Partially paid";
        await detail.save();
        const purchase = purchaseMap.get(detail.purchase.toString());
        purchase.paidAmount = detail.paidAmount;
        purchase.paymentStatus = detail.paymentStatus;
        await purchase.save();
        await VendorPayment.create({
          paymentNumber: entry.documentNumber,
          vendor: data.vendor,
          purchase: detail.purchase,
          purchaseTrn: plan.purchaseTrn,
          settlementEntry: entry._id,
          location: location._id,
          amount: applied,
          paymentMode: data.paymentMode,
          paymentDate: data.entryDate,
          notes: data.notes,
        });
      }
      await Promise.all([...new Set(allocationRows.map((allocation) => allocation.purchaseTrn.toString()))].map((id) => recalculatePurchaseTransaction(id)));
      if (vendor) {
        vendor.pendingAmount = Math.max(0, Number(vendor.pendingAmount || 0) - amount);
        await vendor.save();
      }
    } else {
      for (const allocation of allocationRows) {
        const sale = await PosSale.findById(allocation.posSale);
        if (!sale) throw fail(`Invoice ${allocation.invoiceNumber} no longer exists.`, 404);
        sale.paidAmount = roundMoney(Number(sale.paidAmount || 0) + allocation.amount);
        sale.paymentStatus = sale.paidAmount >= sale.total ? "Paid" : "Partially paid";
        await sale.save();
      }
    }
    response.status(201).json({ success: true, data: entry });
  } catch (error) { next(error); }
});

module.exports = router;
