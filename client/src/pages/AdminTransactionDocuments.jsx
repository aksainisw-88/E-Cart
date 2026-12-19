import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { apiUrl } from "../utils/api";

const emptyItem = { product: "", variant: "", batchNumber: "", expiryDate: "", mrp: "", quantity: 1, freeQuantity: 0, rate: "", discount: 0 };
const localDate = () => {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
};
const isPurchase = (type) => type.startsWith("Purchase");
const isOrder = (type) => type.endsWith("Order");
const currency = (value) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value) || 0);

const AdminTransactionDocuments = ({ documentType }) => {
  const purchase = isPurchase(documentType);
  const order = isOrder(documentType);
  const [locations, setLocations] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [location, setLocation] = useState("");
  const [vendor, setVendor] = useState("");
  const [vendorInvoiceNumber, setVendorInvoiceNumber] = useState("");
  const [customer, setCustomer] = useState("");
  const [partyName, setPartyName] = useState("");
  const [documentDate, setDocumentDate] = useState(localDate);
  const [referenceNumber, setReferenceNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState([]);
  const [newItem, setNewItem] = useState(emptyItem);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadData = useCallback(async () => {
    if (!location) return;
    const response = await fetch(`${apiUrl}/api/transaction-documents?documentType=${encodeURIComponent(documentType)}&location=${encodeURIComponent(location)}`, { credentials: "include" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Unable to load transaction documents.");
    setDocuments(result.data || []);
  }, [documentType, location]);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`${apiUrl}/api/stores`, { credentials: "include" }).then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Unable to load store locations.");
        return result.data || [];
      }),
      fetch(`${apiUrl}/api/products`, { credentials: "include" }).then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Unable to load products.");
        return result.data || [];
      }),
      purchase
        ? fetch(`${apiUrl}/api/vendors`, { credentials: "include" }).then(async (response) => {
          const result = await response.json();
          if (!response.ok) throw new Error(result.message || "Unable to load vendors.");
          return result.data || [];
        })
        : fetch(`${apiUrl}/api/customers`, { credentials: "include" }).then(async (response) => {
          const result = await response.json();
          if (!response.ok) throw new Error(result.message || "Unable to load customers.");
          return result.data || [];
        }),
    ]).then(([locationData, productData, partyData]) => {
      if (!active) return;
      setLocations(locationData);
      setProducts(productData);
      if (purchase) setVendors(partyData);
      else setCustomers(partyData);
      const defaultLocation = locationData.find((entry) => entry.isDefault) || locationData[0];
      setLocation((current) => current || defaultLocation?._id || "");
    }).catch((requestError) => {
      if (active) setError(requestError.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [purchase]);

  useEffect(() => {
    let active = true;
    if (!location) return () => { active = false; };
    fetch(`${apiUrl}/api/transaction-documents?documentType=${encodeURIComponent(documentType)}&location=${encodeURIComponent(location)}`, { credentials: "include" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Unable to load transaction documents.");
        return result.data || [];
      })
      .then((data) => { if (active) setDocuments(data); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [documentType, location]);

  const product = products.find((entry) => entry._id === newItem.product);
  const variants = product?.variants || [];
  const total = useMemo(() => items.reduce((sum, item) => sum + Number(item.total || 0), 0), [items]);

  const addItem = () => {
    const selectedProduct = products.find((entry) => entry._id === newItem.product);
    if (!selectedProduct) {
      setError("Select a product before adding the line.");
      return;
    }
    const quantity = Number(newItem.quantity);
    const rate = Number(newItem.rate || selectedProduct.price || 0);
    const discount = Number(newItem.discount) || 0;
    const taxRate = Number((purchase ? selectedProduct.purchaseTaxCategory : selectedProduct.salesTaxCategory)?.taxRate) || 0;
    const baseAmount = Math.max(0, quantity * rate - discount);
    const taxAmount = Number((baseAmount * taxRate / 100).toFixed(2));
    setItems((current) => [...current, {
      ...newItem,
      product: selectedProduct._id,
      productName: selectedProduct.name,
      quantity,
      freeQuantity: Number(newItem.freeQuantity) || 0,
      rate,
      discount,
      total: Number((baseAmount + taxAmount).toFixed(2)),
    }]);
    setNewItem(emptyItem);
    setError("");
  };

  const submitDocument = async (event) => {
    event.preventDefault();
    if (!items.length) {
      setError("Add at least one product line.");
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`${apiUrl}/api/transaction-documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          documentType,
          location,
          vendor: purchase ? vendor : "",
          vendorInvoiceNumber,
          customer: purchase ? "" : customer,
          partyName,
          documentDate,
          referenceNumber,
          notes,
          items: items.map(({ product: productId, variant, batchNumber, expiryDate, mrp, quantity, freeQuantity, rate, discount }) => ({
            product: productId,
            variant,
            batchNumber,
            expiryDate: expiryDate || undefined,
            mrp: Number(mrp) || 0,
            quantity,
            freeQuantity,
            rate,
            discount,
          })),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `Unable to create ${documentType.toLowerCase()}.`);
      setItems([]);
      setVendor("");
      setVendorInvoiceNumber("");
      setCustomer("");
      setPartyName("");
      setReferenceNumber("");
      setNotes("");
      setMessage(`${documentType} ${result.data.documentNumber} created.`);
      await loadData();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };

  const performAction = async (document, action) => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`${apiUrl}/api/transaction-documents/${document._id}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Unable to update this document.");
      const label = action === "convert-to-challan" ? "Challan created" : action === "post" ? "Stock movement posted" : "Invoice created";
      setMessage(`${label}${result.data?.documentNumber ? `: ${result.data.documentNumber}` : ""}.`);
      await loadData();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };

  const title = documentType;
  const partyOptions = purchase ? vendors : customers;

  return (
    <div className="mx-auto max-w-[1500px]">
      <header className={`flex flex-col justify-between gap-4 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:px-6 ${purchase ? "border-sky-200 bg-gradient-to-r from-sky-50 to-white" : "border-emerald-200 bg-gradient-to-r from-emerald-50 to-white"}`}>
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${purchase ? "text-sky-700" : "text-emerald-700"}`}>{purchase ? "Purchase module" : "Sales module"} · Transactions</p>
          <h1 className="mt-1 text-3xl font-bold text-slate-900">{title}</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">{order ? "Record an order without changing stock. Create its challan when items are ready." : "Create the document, then post stock before invoicing it."}</p>
        </div>
        <button type="button" onClick={() => loadData().catch((requestError) => setError(requestError.message))} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 shadow-sm transition hover:border-slate-300 hover:bg-slate-50"><RefreshCw className="h-4 w-4" />Refresh</button>
      </header>

      {(error || message) && <p role="status" className={`mt-5 rounded-lg p-3 text-sm ${error ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>{error || message}</p>}

      <form onSubmit={submitDocument} className="mt-6 space-y-5 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <section className="space-y-4 bg-slate-50/70 p-5 sm:p-6">
          <div><p className={`text-xs font-bold uppercase tracking-wider ${purchase ? "text-sky-700" : "text-emerald-700"}`}>Document setup</p><h2 className="mt-1 text-lg font-bold text-slate-900">Party and reference details</h2><p className="mt-1 text-xs text-slate-500">Choose the branch and document information before adding products.</p></div>
        <div className="grid gap-4 md:grid-cols-3">
          <label className="text-sm font-medium text-slate-700">Store location<select required value={location} onChange={(event) => setLocation(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3">{locations.map((entry) => <option key={entry._id} value={entry._id}>{entry.name}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">{purchase ? "Vendor" : "Customer"}<select required={purchase} value={purchase ? vendor : customer} onChange={(event) => purchase ? setVendor(event.target.value) : setCustomer(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3"><option value=""> {purchase ? "Select vendor" : "Walk-in customer"} </option>{partyOptions.map((entry) => <option key={entry._id} value={entry._id}>{entry.name}</option>)}</select></label>
          {!purchase && !customer && <label className="text-sm font-medium text-slate-700">Customer name<input value={partyName} onChange={(event) => setPartyName(event.target.value)} maxLength={120} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" placeholder="Walk-in Customer" /></label>}
          <label className="text-sm font-medium text-slate-700">Document date<input required type="date" value={documentDate} onChange={(event) => setDocumentDate(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" /></label>
          <label className="text-sm font-medium text-slate-700">Reference number<input value={referenceNumber} onChange={(event) => setReferenceNumber(event.target.value)} maxLength={120} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" /></label>
          {documentType === "Purchase Challan" && <label className="text-sm font-medium text-slate-700">Supplier invoice number<input value={vendorInvoiceNumber} onChange={(event) => setVendorInvoiceNumber(event.target.value)} maxLength={120} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" /></label>}
          <label className="text-sm font-medium text-slate-700">Notes<input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" /></label>
        </div>
        </section>

        <section className="mx-5 overflow-hidden rounded-xl border border-slate-200 sm:mx-6">
          <div className="border-b border-slate-100 px-4 py-3"><p className={`text-xs font-bold uppercase tracking-wider ${purchase ? "text-sky-700" : "text-emerald-700"}`}>Line items</p><h2 className="mt-1 text-base font-bold text-slate-900">Add products to {title.toLowerCase()}</h2></div>
          <div className="grid gap-3 bg-slate-50 p-4 md:grid-cols-4">
            <label className="text-xs font-semibold uppercase text-slate-500 md:col-span-2">Product<select value={newItem.product} onChange={(event) => {
              const selected = products.find((entry) => entry._id === event.target.value);
              setNewItem((current) => ({ ...current, product: event.target.value, variant: "", rate: selected ? String(purchase ? selected.costPrice || selected.price : selected.price) : "" }));
            }} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case"><option value="">Select product</option>{products.map((entry) => <option key={entry._id} value={entry._id}>{entry.name}</option>)}</select></label>
            <label className="text-xs font-semibold uppercase text-slate-500">Variant<select value={newItem.variant} onChange={(event) => setNewItem((current) => ({ ...current, variant: event.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case"><option value="">Default</option>{variants.map((entry) => <option key={entry._id} value={entry.name}>{entry.name}</option>)}</select></label>
            <label className="text-xs font-semibold uppercase text-slate-500">Batch number<input value={newItem.batchNumber} onChange={(event) => setNewItem((current) => ({ ...current, batchNumber: event.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case" /></label>
            <label className="text-xs font-semibold uppercase text-slate-500">Expiry<input type="date" value={newItem.expiryDate} onChange={(event) => setNewItem((current) => ({ ...current, expiryDate: event.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case" /></label>
            <label className="text-xs font-semibold uppercase text-slate-500">Qty<input required type="number" min="1" value={newItem.quantity} onChange={(event) => setNewItem((current) => ({ ...current, quantity: event.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case" /></label>
            <label className="text-xs font-semibold uppercase text-slate-500">Free qty<input type="number" min="0" value={newItem.freeQuantity} onChange={(event) => setNewItem((current) => ({ ...current, freeQuantity: event.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case" /></label>
            <label className="text-xs font-semibold uppercase text-slate-500">Rate<input required type="number" min="0" step="0.01" value={newItem.rate} onChange={(event) => setNewItem((current) => ({ ...current, rate: event.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case" /></label>
            <label className="text-xs font-semibold uppercase text-slate-500">Discount<input type="number" min="0" step="0.01" value={newItem.discount} onChange={(event) => setNewItem((current) => ({ ...current, discount: event.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case" /></label>
            <label className="text-xs font-semibold uppercase text-slate-500">MRP<input type="number" min="0" step="0.01" value={newItem.mrp} onChange={(event) => setNewItem((current) => ({ ...current, mrp: event.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case" /></label>
            <div className="flex items-end"><button type="button" onClick={addItem} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white"><Plus className="h-4 w-4" />Add line</button></div>
          </div>
          <div className="divide-y divide-slate-100">{items.map((item, index) => <div key={`${item.product}-${index}`} className="flex items-center justify-between gap-4 px-4 py-3 text-sm"><div><p className="font-semibold text-slate-800">{item.productName}{item.variant ? ` · ${item.variant}` : ""}</p><p className="text-xs text-slate-500">{item.quantity} + {item.freeQuantity} free × {currency(item.rate)}{item.batchNumber ? ` · Batch ${item.batchNumber}` : ""}</p></div><div className="flex items-center gap-4"><span className="font-semibold">{currency(item.total)}</span><button type="button" aria-label="Remove line" onClick={() => setItems((current) => current.filter((_, itemIndex) => itemIndex !== index))} className="text-slate-400 hover:text-red-600"><Trash2 className="h-4 w-4" /></button></div></div>)}</div>
          {!items.length && <p className="px-4 py-5 text-center text-sm text-slate-500">Add one or more products to this document.</p>}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 bg-white px-5 py-4 sm:px-6"><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Document total</p><p className="mt-1 text-sm text-slate-500">{items.length} product line(s)</p></div><div className="flex w-full items-center justify-between gap-4 sm:w-auto"><span className="text-xl font-bold tabular-nums text-slate-900">{currency(total)}</span><button disabled={saving || loading || !location} type="submit" className={`rounded-lg px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition disabled:opacity-50 ${purchase ? "bg-sky-700 hover:bg-sky-800" : "bg-emerald-700 hover:bg-emerald-800"}`}>{saving ? "Saving..." : `Create ${documentType}`}</button></div></div>
      </form>

      <section className="mt-7 overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4"><div><p className={`text-xs font-bold uppercase tracking-wide ${purchase ? "text-sky-700" : "text-emerald-700"}`}>Register</p><h2 className="mt-1 font-bold text-slate-900">Recent {title.toLowerCase()} documents</h2></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{documents.length} document(s)</span></div>
        {loading ? <p className="py-12 text-center text-sm text-slate-500">Loading documents...</p> : <div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{["Number", "Date", purchase ? "Vendor" : "Customer", "Lines", "Total", "Status", "Actions"].map((heading) => <th key={heading} className="px-4 py-3">{heading}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{documents.map((entry) => <tr key={entry._id}><td className="px-4 py-3 font-semibold text-primary">{entry.documentNumber}{entry.sourceDocument?.documentNumber && <span className="block text-xs font-normal text-slate-500">From {entry.sourceDocument.documentNumber}</span>}</td><td className="px-4 py-3">{new Date(entry.documentDate).toLocaleDateString()}</td><td className="px-4 py-3">{entry.vendor?.name || entry.customer?.name || entry.partyName || "Walk-in Customer"}</td><td className="px-4 py-3">{entry.items?.length || 0}</td><td className="px-4 py-3 font-medium">{currency(entry.items?.reduce((sum, item) => sum + (Number(item.total) || 0), 0))}</td><td className="px-4 py-3">{entry.status}</td><td className="px-4 py-3"><div className="flex gap-2">{order && !entry.convertedDocument && entry.status === "Open" && <button type="button" disabled={saving} onClick={() => performAction(entry, "convert-to-challan")} className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700">Create challan</button>}{!order && entry.status === "Open" && <button type="button" disabled={saving} onClick={() => performAction(entry, "post")} className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700">Post stock</button>}{!order && entry.status === "Posted" && <button type="button" disabled={saving} onClick={() => performAction(entry, "invoice")} className="rounded-md bg-primary px-2.5 py-1.5 text-xs font-semibold text-white">Create invoice</button>}</div></td></tr>)}</tbody></table>{!documents.length && <p className="py-10 text-center text-sm text-slate-500">No {title.toLowerCase()} documents yet.</p>}</div>}
      </section>
    </div>
  );
};

export default AdminTransactionDocuments;
