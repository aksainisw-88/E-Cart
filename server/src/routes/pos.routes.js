const express = require("express");
const { z } = require("zod");

const PosSale = require("../models/PosSale");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Purchase = require("../models/Purchase");
const StoreLocation = require("../models/StoreLocation");
const User = require("../models/User");
const { getNextTransactionNumber } = require("../utils/transactionSeries");
const { assertCustomerCreditAllowed, createCreditDueDate } = require("../utils/creditPolicy");
const { createSalesInvoiceLedger } = require("../utils/transactionLedger");

const router = express.Router();
const fulfillmentSchema = z.object({
  locationId: z.string().regex(/^[a-f\d]{24}$/i),
  items: z.array(z.object({
    orderItemIndex: z.coerce.number().int().min(0),
    purchaseId: z.string().regex(/^[a-f\d]{24}$/i),
  })).min(1).max(100),
});
const saleSchema = z.object({
  customerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  customerName: z.string().trim().max(120).optional().default("Walk-in Customer"),
  locationId: z.string().regex(/^[a-f\d]{24}$/i),
  paymentMode: z.enum(["Cash", "UPI", "Card", "Credit", "Cheque"]),
  promotionDiscount: z.coerce.number().min(0).default(0),
  items: z.array(z.object({
    productId: z.string().regex(/^[a-f\d]{24}$/i),
    purchaseId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    rate: z.coerce.number().min(0).optional(),
    quantity: z.coerce.number().int().positive(),
    freeQuantity: z.coerce.number().int().min(0).default(0),
    discount: z.coerce.number().min(0).default(0),
  })).min(1).max(100),
});

router.get("/batches", async (request, response, next) => {
  try {
    const query = z.object({
      productId: z.string().regex(/^[a-f\d]{24}$/i),
      locationId: z.string().regex(/^[a-f\d]{24}$/i),
    }).safeParse(request.query);
    if (!query.success) return response.status(400).json({ success: false, message: "Select a product and store location." });
    const { productId } = query.data;
    const assignedLocationId = request.user.locationId || "";
    if (assignedLocationId && query.data.locationId !== assignedLocationId) return response.status(403).json({ success: false, message: "You can only view batches for your assigned store location." });
    const locationId = assignedLocationId || query.data.locationId;
    const location = await StoreLocation.findOne({ _id: locationId, active: true }).select("_id isDefault").lean();
    if (!location) return response.status(400).json({ success: false, message: "Select an active store location." });
    const purchaseLocationFilter = location.isDefault
      ? { $and: [{ $or: [{ location: location._id }, { location: null }] }] }
      : { location: location._id };
    await Purchase.updateMany(
      { product: productId, ...purchaseLocationFilter, remainingQuantity: { $exists: false } },
      [{ $set: { remainingQuantity: { $add: [{ $ifNull: ["$quantity", 0] }, { $ifNull: ["$freeQuantity", 0] }] } } }],
      { updatePipeline: true },
    );
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const batches = await Purchase.find({
      product: productId,
      ...purchaseLocationFilter,
      remainingQuantity: { $gt: 0 },
      $or: [{ expiryDate: { $exists: false } }, { expiryDate: null }, { expiryDate: { $gte: today } }],
    }).select("invoiceNumber variant batchNumber expiryDate mrp rate remainingQuantity").sort({ expiryDate: 1, purchaseDate: 1 }).lean();
    response.json({ success: true, data: batches });
  } catch (error) { next(error); }
});

router.get("/sales", async (request, response, next) => {
  try {
    const sales = await PosSale.find(request.user.locationId ? { location: request.user.locationId } : {}).populate("location", "name city").populate("customer", "name email phone customerSource").sort({ createdAt: -1 }).limit(100).lean();
    response.json({ success: true, data: sales });
  } catch (error) { next(error); }
});

router.get("/orders", async (request, response, next) => {
  try {
    const orderFilter = {
      status: "Processing",
      $or: [{ posInvoiceNumber: "" }, { posInvoiceNumber: { $exists: false } }],
    };
    if (request.user.locationId) orderFilter.store = request.user.locationId;
    const orders = await Order.find(orderFilter).populate("customer", "name email phone customerSource").populate("store", "name city").sort({ createdAt: 1 }).limit(100).lean();
    const existingInvoices = await PosSale.find({ order: { $in: orders.map((order) => order._id) } }).select("order").lean();
    const invoicedOrderIds = new Set(existingInvoices.map((sale) => sale.order.toString()));
    response.json({ success: true, data: orders.filter((order) => !invoicedOrderIds.has(order._id.toString())) });
  } catch (error) { next(error); }
});

router.post("/orders/:orderId/invoice", async (request, response, next) => {
  try {
    const fulfillment = fulfillmentSchema.safeParse(request.body);
    if (!fulfillment.success) return response.status(400).json({ success: false, message: "Select a batch for every customer order item." });
    const order = await Order.findById(request.params.orderId).populate("customer", "name email phone customerSource").populate("store", "name city");
    if (!order) return response.status(404).json({ success: false, message: "Customer order not found." });
    if (request.user.locationId && (!order.store || order.store._id.toString() !== request.user.locationId)) return response.status(403).json({ success: false, message: "You can only invoice orders assigned to your store location." });
    if (order.status !== "Processing") return response.status(409).json({ success: false, message: "Only processing customer orders can be invoiced from POS." });
    if (order.posInvoiceNumber || await PosSale.exists({ order: order._id })) return response.status(409).json({ success: false, message: "This customer order already has a POS invoice." });
    const orderItemIndexes = fulfillment.data.items.map((item) => item.orderItemIndex);
    if (orderItemIndexes.length !== order.items.length || new Set(orderItemIndexes).size !== order.items.length || order.items.some((_, index) => !orderItemIndexes.includes(index))) {
      return response.status(400).json({ success: false, message: "Select exactly one batch for each customer order item." });
    }
    if (request.user.locationId && fulfillment.data.locationId !== request.user.locationId) return response.status(403).json({ success: false, message: "You can only fulfill orders at your assigned store location." });
    const location = await StoreLocation.findOne({ _id: request.user.locationId || fulfillment.data.locationId, active: true }).select("_id name isDefault").lean();
    if (!location) return response.status(400).json({ success: false, message: "Select an active store location." });
    if (order.store && !order.store._id.equals(location._id)) return response.status(400).json({ success: false, message: `Fulfill this order at ${order.store.name}.` });

    const purchaseIds = [...new Set(fulfillment.data.items.map((item) => item.purchaseId))];
    await Purchase.updateMany(
      { _id: { $in: purchaseIds }, remainingQuantity: { $exists: false } },
      [{ $set: { remainingQuantity: { $add: [{ $ifNull: ["$quantity", 0] }, { $ifNull: ["$freeQuantity", 0] }] } } }],
      { updatePipeline: true },
    );
    const purchases = await Purchase.find({ _id: { $in: purchaseIds } }).select("product location variant batchNumber expiryDate mrp rate remainingQuantity").lean();
    const purchaseMap = new Map(purchases.map((purchase) => [purchase._id.toString(), purchase]));
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const fulfillmentLines = [];
    for (const selection of fulfillment.data.items) {
      const orderItem = order.items[selection.orderItemIndex];
      const purchase = purchaseMap.get(selection.purchaseId);
      const sameLocation = purchase && (purchase.location ? purchase.location.toString() === location._id.toString() : location.isDefault);
      if (!purchase || purchase.product.toString() !== orderItem.product.toString() || !sameLocation) {
        return response.status(400).json({ success: false, message: `Select a batch for ${orderItem.name} from ${location.name}.` });
      }
      if (purchase.expiryDate && purchase.expiryDate < today) return response.status(400).json({ success: false, message: `The selected batch of ${orderItem.name} has expired.` });
      const quantity = Number(orderItem.quantity) || 1;
      if (Number(purchase.remainingQuantity) < quantity) return response.status(409).json({ success: false, message: `${purchase.batchNumber || "Selected batch"} does not have enough stock for ${orderItem.name}.` });
      fulfillmentLines.push({ orderItemIndex: selection.orderItemIndex, orderItem, purchase, quantity });
    }

    const batchQuantities = new Map();
    const variantQuantities = new Map();
    fulfillmentLines.forEach(({ orderItem, purchase, quantity }) => {
      const purchaseId = purchase._id.toString();
      batchQuantities.set(purchaseId, (batchQuantities.get(purchaseId) || 0) + quantity);
      if (purchase.variant) {
        const key = `${orderItem.product.toString()}:${purchase.variant}`;
        const current = variantQuantities.get(key) || { productId: orderItem.product, name: purchase.variant, quantity: 0 };
        current.quantity += quantity;
        variantQuantities.set(key, current);
      }
    });
    for (const variant of variantQuantities.values()) {
      const product = await Product.findById(variant.productId).select("variants").lean();
      const productVariant = product?.variants?.find((entry) => entry.name === variant.name);
      const locationStock = productVariant?.locationStock?.find((entry) => entry.location.toString() === location._id.toString());
      if (!locationStock || Number(locationStock.quantity) < variant.quantity) {
        return response.status(409).json({ success: false, message: `Variant ${variant.name} does not have enough stock at ${location.name}.` });
      }
    }

    const promotionDiscount = Number(order.promoDiscount) || 0;
    const invoiceNumber = await getNextTransactionNumber("Sales Invoice", location._id, new Date());
    let sale;
    try {
      sale = await PosSale.create({
        invoiceNumber,
        order: order._id,
        customer: order.customer?._id,
        customerName: order.shipping?.name || order.customer?.name || "Customer",
        customerSource: order.customer?.customerSource || "Online",
        location: location._id,
        items: fulfillmentLines.map(({ orderItem, purchase, quantity }) => {
          const rate = Number(orderItem.price) || 0;
          return {
            product: orderItem.product,
            purchase: purchase._id,
            productName: orderItem.name,
            variant: purchase.variant || "",
            batchNumber: purchase.batchNumber || "",
            expiryDate: purchase.expiryDate,
            mrp: Number(purchase.mrp || orderItem.originalPrice || orderItem.price) || 0,
            unit: "unit",
            unitPrice: rate,
            quantity,
            freeQuantity: 0,
            discount: 0,
            amount: rate * quantity,
          };
        }),
        subtotal: Number(order.subtotal) || 0,
        itemDiscount: 0,
        promotionDiscount,
        discount: promotionDiscount,
        delivery: Number(order.delivery) || 0,
        taxRate: 0,
        tax: 0,
        total: Number(order.total) || 0,
        paymentMode: order.paymentMethod === "cod" ? "COD" : "Online",
        paymentStatus: order.paymentStatus === "Paid" ? "Paid" : "Pending",
      });
    } catch (error) {
      if (error.code === 11000) return response.status(409).json({ success: false, message: "This customer order already has a POS invoice." });
      throw error;
    }

    const changedBatches = [];
    const changedVariants = [];
    const rollbackStock = async () => {
      await Promise.all(changedBatches.map(({ purchaseId, quantity }) => Purchase.updateOne({ _id: purchaseId }, { $inc: { remainingQuantity: quantity } })));
      await Promise.all(changedVariants.map(({ productId, name, quantity }) => Product.updateOne(
        { _id: productId },
        { $inc: { "variants.$[variant].locationStock.$[stock].quantity": quantity } },
        { arrayFilters: [{ "variant.name": name }, { "stock.location": location._id }] },
      )));
    };
    for (const [purchaseId, quantity] of batchQuantities) {
      const purchase = purchaseMap.get(purchaseId);
      const updated = await Purchase.findOneAndUpdate(
        { _id: purchaseId, remainingQuantity: { $gte: quantity } },
        { $inc: { remainingQuantity: -quantity } },
        { new: true },
      );
      if (!updated) {
        await rollbackStock();
        await PosSale.deleteOne({ _id: sale._id });
        return response.status(409).json({ success: false, message: `Batch ${purchase.batchNumber || "selected batch"} changed while invoicing. Review the batch and try again.` });
      }
      changedBatches.push({ purchaseId, quantity });
    }
    for (const variant of variantQuantities.values()) {
      const updated = await Product.findOneAndUpdate(
        { _id: variant.productId, variants: { $elemMatch: { name: variant.name, locationStock: { $elemMatch: { location: location._id, quantity: { $gte: variant.quantity } } } } } },
        { $inc: { "variants.$[variant].locationStock.$[stock].quantity": -variant.quantity } },
        { new: true, arrayFilters: [{ "variant.name": variant.name }, { "stock.location": location._id, "stock.quantity": { $gte: variant.quantity } }] },
      );
      if (!updated) {
        await rollbackStock();
        await PosSale.deleteOne({ _id: sale._id });
        return response.status(409).json({ success: false, message: `Variant ${variant.name} changed while invoicing. Review its stock and try again.` });
      }
      changedVariants.push(variant);
    }

    const shippedOrder = await Order.findOneAndUpdate(
      { _id: order._id, status: "Processing", $or: [{ posInvoiceNumber: "" }, { posInvoiceNumber: { $exists: false } }] },
      { $set: { status: "Shipped", posInvoiceNumber: invoiceNumber, shippedAt: new Date() } },
      { new: true },
    );
    if (!shippedOrder) {
      await rollbackStock();
      await PosSale.deleteOne({ _id: sale._id });
      return response.status(409).json({ success: false, message: "This order changed while creating its invoice. Refresh the customer orders and try again." });
    }
    try {
      await createSalesInvoiceLedger(sale);
    } catch (error) {
      await rollbackStock();
      await Order.updateOne(
        { _id: order._id, posInvoiceNumber: invoiceNumber },
        { $set: { status: "Processing", posInvoiceNumber: "" }, $unset: { shippedAt: 1 } },
      );
      await PosSale.deleteOne({ _id: sale._id });
      throw error;
    }
    await sale.populate("location", "name city");
    response.status(201).json({ success: true, data: sale, order: shippedOrder, message: `Invoice ${invoiceNumber} created and order marked Shipped. Stock was already deducted when the customer placed the order.` });
  } catch (error) { next(error); }
});

router.post("/sales", async (request, response, next) => {
  try {
    const parsed = saleSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ success: false, message: "Check the invoice details and product quantities." });
    const data = parsed.data;
    if (request.user.locationId && data.locationId !== request.user.locationId) return response.status(403).json({ success: false, message: "You can only create POS sales at your assigned store location." });
    const customer = data.customerId ? await User.findOne({ _id: data.customerId, role: "customer", status: "Active" }).select("name customerSource creditDays creditAmount overdueDays").lean() : null;
    if (data.customerId && !customer) return response.status(400).json({ success: false, message: "Select an active customer." });
    const location = await StoreLocation.findOne({ _id: request.user.locationId || data.locationId, active: true }).select("_id name isDefault").lean();
    if (!location) return response.status(400).json({ success: false, message: "Select an active store location." });

    const productIds = [...new Set(data.items.map((item) => item.productId))];
    const products = await Product.find({ _id: { $in: productIds }, status: "Published" }).select("_id name unit price stock locationStock salesTaxCategory").populate("salesTaxCategory", "taxCode taxRate taxType");
    const productMap = new Map(products.map((product) => [product._id.toString(), product]));
    if (productMap.size !== productIds.length) return response.status(400).json({ success: false, message: "One or more products are unavailable for sale." });
    const purchaseLocationFilter = location.isDefault
      ? { $and: [{ $or: [{ location: location._id }, { location: null }] }] }
      : { location: location._id };

    await Purchase.updateMany(
      { product: { $in: productIds }, ...purchaseLocationFilter, remainingQuantity: { $exists: false } },
      [{ $set: { remainingQuantity: { $add: [{ $ifNull: ["$quantity", 0] }, { $ifNull: ["$freeQuantity", 0] }] } } }],
      { updatePipeline: true },
    );
    const purchaseIds = [...new Set(data.items.map((item) => item.purchaseId).filter(Boolean))];
    const purchases = purchaseIds.length ? await Purchase.find({ _id: { $in: purchaseIds } }).select("product location variant batchNumber expiryDate mrp rate remainingQuantity") : [];
    const purchaseMap = new Map(purchases.map((purchase) => [purchase._id.toString(), purchase]));
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    for (const item of data.items) {
      const product = productMap.get(item.productId);
      const productHasBatch = await Purchase.exists({ product: product._id, ...purchaseLocationFilter });
      if (!item.purchaseId) {
        if (productHasBatch) return response.status(400).json({ success: false, message: `Select an available batch for ${product.name}.` });
        continue;
      }
      const purchase = purchaseMap.get(item.purchaseId);
      const batchLocationMatches = purchase && (purchase.location ? purchase.location.equals(location._id) : location.isDefault);
      if (!purchase || !purchase.product.equals(product._id) || !batchLocationMatches) {
        return response.status(400).json({ success: false, message: `The selected batch is not available for ${product.name} at ${location.name}.` });
      }
      if (purchase.expiryDate && purchase.expiryDate < today) return response.status(400).json({ success: false, message: `The selected batch of ${product.name} has expired.` });
      if (purchase.remainingQuantity < item.quantity + item.freeQuantity) {
        return response.status(409).json({ success: false, message: `The selected batch of ${product.name} does not have enough stock.` });
      }
    }

    for (const product of products) {
      if (!product.locationStock.length && location.isDefault && product.stock > 0) {
        product.locationStock.push({ location: location._id, quantity: product.stock });
        await product.save();
      }
    }

    let subtotal = 0;
    let itemDiscount = 0;
    const lineBases = data.items.map((item) => {
      const product = productMap.get(item.productId);
      const rate = item.rate ?? Number(product.price);
      const gross = rate * item.quantity;
      if (item.discount > gross) throw Object.assign(new Error(`Discount exceeds the value of ${product.name}.`), { statusCode: 400 });
      subtotal += gross;
      itemDiscount += item.discount;
      return { item, product, rate, gross, base: Math.max(gross - item.discount, 0) };
    });
    if (itemDiscount + data.promotionDiscount > subtotal) {
      return response.status(400).json({ success: false, message: "Discount cannot exceed the invoice subtotal." });
    }
    const prePromotionBase = Math.max(subtotal - itemDiscount, 0);
    let tax = 0;
    const items = lineBases.map(({ item, product, rate, gross, base }) => {
      const purchase = item.purchaseId ? purchaseMap.get(item.purchaseId) : null;
      const promotionShare = prePromotionBase > 0 ? data.promotionDiscount * (base / prePromotionBase) : 0;
      const taxableAmount = Math.max(base - promotionShare, 0);
      const taxRate = Number(product.salesTaxCategory?.taxRate) || 0;
      const taxAmount = Number((taxableAmount * taxRate / 100).toFixed(2));
      tax += taxAmount;
      return {
        product: product._id,
        purchase: purchase?._id,
        productName: product.name,
        variant: purchase?.variant || "",
        batchNumber: purchase?.batchNumber || "",
        expiryDate: purchase?.expiryDate,
        mrp: Number(purchase?.mrp) || 0,
        unit: product.unit || "unit",
        unitPrice: rate,
        taxCode: product.salesTaxCategory?.taxCode || "",
        taxRate,
        taxAmount,
        quantity: item.quantity,
        freeQuantity: item.freeQuantity,
        discount: item.discount,
        amount: Math.max(gross - item.discount, 0),
      };
    });

    for (const item of data.items) {
      const product = productMap.get(item.productId);
      const locationStock = product.locationStock.find((entry) => entry.location.equals(location._id))?.quantity || 0;
      const requiredStock = item.quantity + item.freeQuantity;
      if (locationStock < requiredStock) {
        return response.status(409).json({ success: false, message: `${product.name} has only ${locationStock} ${product.unit || "unit"} at ${location.name}.` });
      }
    }

    const discount = itemDiscount + data.promotionDiscount;
    const taxableAmount = Math.max(subtotal - discount, 0);
    const taxRate = taxableAmount > 0 ? Number((tax / taxableAmount * 100).toFixed(4)) : 0;
    const total = Number((taxableAmount + tax).toFixed(2));
    const saleDate = new Date();
    let creditDueDate;
    if (data.paymentMode === "Credit") {
      if (!customer) return response.status(400).json({ success: false, message: "Select a customer before creating a credit sale." });
      await assertCustomerCreditAllowed(customer, total);
      creditDueDate = createCreditDueDate(saleDate, customer.creditDays);
    }
    const invoiceNumber = await getNextTransactionNumber("Sales Invoice", location._id, saleDate);
    const sale = await PosSale.create({
      invoiceNumber,
      customer: customer?._id,
      customerName: customer?.name || data.customerName || "Walk-in Customer",
      customerSource: customer?.customerSource || (customer ? "Online" : "Walk-in"),
      location: location._id,
      items,
      subtotal,
      itemDiscount,
      promotionDiscount: data.promotionDiscount,
      discount,
      taxRate,
      tax,
      total,
      paymentMode: data.paymentMode,
      paymentStatus: data.paymentMode === "Credit" ? "Pending" : "Paid",
      creditDueDate,
    });

    const quantitiesByProduct = new Map();
    data.items.forEach((item) => quantitiesByProduct.set(item.productId, (quantitiesByProduct.get(item.productId) || 0) + item.quantity + item.freeQuantity));
    const stockChanged = [];
    const batchStockChanged = [];
    const variantStockChanged = [];
    const rollbackStock = async () => {
      if (!stockChanged.length) return;
      await Product.bulkWrite(stockChanged.map(({ productId, quantity }) => ({
        updateOne: {
          filter: { _id: productId, locationStock: { $elemMatch: { location: location._id } } },
          update: { $inc: { stock: quantity, "locationStock.$.quantity": quantity } },
        },
      })));
    };
    const rollbackBatchStock = async () => {
      if (!batchStockChanged.length) return;
      await Purchase.bulkWrite(batchStockChanged.map(({ purchaseId, quantity }) => ({
        updateOne: { filter: { _id: purchaseId }, update: { $inc: { remainingQuantity: quantity } } },
      })));
    };
    const rollbackVariantStock = async () => {
      if (!variantStockChanged.length) return;
      await Promise.all(variantStockChanged.map(({ productId, variantName, locationId, quantity }) => Product.updateOne(
        { _id: productId },
        { $inc: { "variants.$[variant].locationStock.$[stock].quantity": quantity } },
        { arrayFilters: [{ "variant.name": variantName }, { "stock.location": locationId }] },
      )));
    };
    try {
      for (const item of data.items) {
        if (!item.purchaseId) continue;
        const requiredQuantity = item.quantity + item.freeQuantity;
        const purchase = purchaseMap.get(item.purchaseId);
        const updatedPurchase = await Purchase.findOneAndUpdate(
          { _id: item.purchaseId, product: item.productId, location: purchase.location || null, remainingQuantity: { $gte: requiredQuantity } },
          { $inc: { remainingQuantity: -requiredQuantity } },
          { new: true },
        );
        if (!updatedPurchase) {
          await rollbackBatchStock();
          await rollbackStock();
          await PosSale.findByIdAndDelete(sale._id);
          return response.status(409).json({ success: false, message: "Batch stock changed while completing the sale. Review the selected batch and try again." });
        }
        batchStockChanged.push({ purchaseId: item.purchaseId, quantity: requiredQuantity });
      }
      for (const [productId, requiredStock] of quantitiesByProduct) {
        const updatedProduct = await Product.findOneAndUpdate(
          { _id: productId, stock: { $gte: requiredStock }, locationStock: { $elemMatch: { location: location._id, quantity: { $gte: requiredStock } } } },
          { $inc: { stock: -requiredStock, "locationStock.$.quantity": -requiredStock } },
          { new: true },
        );
        if (!updatedProduct) {
          await rollbackVariantStock();
          await rollbackBatchStock();
          await rollbackStock();
          await PosSale.findByIdAndDelete(sale._id);
          return response.status(409).json({ success: false, message: "Stock changed while completing the sale. Review quantities and try again." });
        }
        stockChanged.push({ productId, quantity: requiredStock });
      }
      for (const item of data.items) {
        if (!item.purchaseId) continue;
        const purchase = purchaseMap.get(item.purchaseId);
        if (!purchase?.variant) continue;
        const requiredQuantity = item.quantity + item.freeQuantity;
        const variantStock = await Product.findOneAndUpdate(
          { _id: item.productId, variants: { $elemMatch: { name: purchase.variant, locationStock: { $elemMatch: { location: location._id, quantity: { $gte: requiredQuantity } } } } } },
          { $inc: { "variants.$[variant].locationStock.$[stock].quantity": -requiredQuantity } },
          { new: true, arrayFilters: [{ "variant.name": purchase.variant }, { "stock.location": location._id, "stock.quantity": { $gte: requiredQuantity } }] },
        );
        if (!variantStock) {
          await rollbackVariantStock();
          await rollbackBatchStock();
          await rollbackStock();
          await PosSale.findByIdAndDelete(sale._id);
          return response.status(409).json({ success: false, message: `Variant stock changed while completing the sale. Review ${purchase.variant} and try again.` });
        }
        variantStockChanged.push({ productId: item.productId, variantName: purchase.variant, locationId: location._id, quantity: requiredQuantity });
      }
    } catch (error) {
      await rollbackVariantStock();
      await rollbackBatchStock();
      await rollbackStock();
      await PosSale.findByIdAndDelete(sale._id);
      throw error;
    }

    try {
      await createSalesInvoiceLedger(sale);
    } catch (error) {
      await rollbackVariantStock();
      await rollbackBatchStock();
      await rollbackStock();
      await PosSale.findByIdAndDelete(sale._id);
      throw error;
    }

    await sale.populate("location", "name city");
    response.status(201).json({ success: true, data: sale });
  } catch (error) { next(error); }
});

module.exports = router;
