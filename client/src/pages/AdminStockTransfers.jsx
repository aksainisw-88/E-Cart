import { useEffect, useMemo, useState } from "react";
import { ArrowRight, ArrowRightLeft, Check, Plus, Trash2 } from "lucide-react";
import { apiUrl } from "../utils/api";

const blankLine = () => ({ product: "", variant: "", quantity: "1" });
const dateLabel = (value) => value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

export default function AdminStockTransfers() {
  const [locations, setLocations] = useState([]);
  const [products, setProducts] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [sourceLocation, setSourceLocation] = useState("");
  const [destinationLocation, setDestinationLocation] = useState("");
  const [transferDate, setTransferDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState([blankLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const load = async () => {
    const [inventoryResponse, locationsResponse, transfersResponse] = await Promise.all([
      fetch(apiUrl("/api/inventory"), { credentials: "include" }),
      fetch(apiUrl("/api/inventory/transfer-locations"), { credentials: "include" }),
      fetch(apiUrl("/api/inventory/transfers"), { credentials: "include" }),
    ]);
    const [inventory, locationResult, transferResult] = await Promise.all([inventoryResponse.json(), locationsResponse.json(), transfersResponse.json()]);
    if (!inventoryResponse.ok || !locationsResponse.ok || !transfersResponse.ok) throw new Error(inventory.message || locationResult.message || transferResult.message || "Unable to load stock transfers.");
    const locationList = locationResult.data || [];
    setProducts(inventory.data?.products || []);
    setLocations(locationList);
    setTransfers(transferResult.data || []);
    const initialSource = inventory.data?.locations?.[0]?._id || locationList.find((location) => location.isDefault)?._id || "";
    setSourceLocation((current) => current || initialSource);
    setDestinationLocation((current) => current || locationList.find((location) => location._id !== initialSource)?._id || "");
  };
  useEffect(() => { load().catch((requestError) => setError(requestError.message)); }, []);
  const availableProducts = useMemo(() => products.filter((product) => product.stock > 0 || product.variants?.some((variant) => variant.locationStock?.some((entry) => entry.quantity > 0))), [products]);
  const changeItem = (index, field, value) => setItems((current) => current.map((item, row) => row === index ? { ...item, [field]: value, ...(field === "product" ? { variant: "" } : {}) } : item));
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(apiUrl("/api/inventory/transfers"), { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceLocation, destinationLocation, transferDate, notes, items: items.map((item) => ({ product: item.product, variant: item.variant, quantity: Number(item.quantity) })) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Unable to transfer stock.");
      setMessage(`${result.data.transferNumber} completed successfully.`); setItems([blankLine()]); setNotes(""); await load();
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };
  return <div className="mx-auto max-w-7xl space-y-6">
    <div><p className="text-sm font-semibold uppercase tracking-wide text-blue-700">ERP operations</p><h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Stock transfers</h1><p className="mt-2 text-sm text-slate-500">Move available inventory between active store locations.</p></div>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}{message && <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><Check className="h-4 w-4" />{message}</div>}
    <form onSubmit={submit} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-5 flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><ArrowRightLeft className="h-5 w-5" /></span><div><h2 className="font-bold text-slate-900">New transfer</h2><p className="text-xs text-slate-500">Stock is updated only after all lines validate.</p></div></div>
      <div className="grid gap-4 md:grid-cols-3"><label className="text-sm font-medium text-slate-700">From location<select required value={sourceLocation} onChange={(event) => { const next = event.target.value; setSourceLocation(next); if (next === destinationLocation) setDestinationLocation(locations.find((location) => location._id !== next)?._id || ""); }} className="mt-1.5 h-11 w-full rounded-lg border border-slate-200 bg-white px-3">{locations.map((location) => <option key={location._id} value={location._id}>{location.name}{location.city ? ` · ${location.city}` : ""}</option>)}</select></label><label className="text-sm font-medium text-slate-700">To location<select required value={destinationLocation} onChange={(event) => setDestinationLocation(event.target.value)} className="mt-1.5 h-11 w-full rounded-lg border border-slate-200 bg-white px-3"><option value="">Choose destination</option>{locations.filter((location) => location._id !== sourceLocation).map((location) => <option key={location._id} value={location._id}>{location.name}{location.city ? ` · ${location.city}` : ""}</option>)}</select></label><label className="text-sm font-medium text-slate-700">Transfer date<input required type="date" value={transferDate} onChange={(event) => setTransferDate(event.target.value)} className="mt-1.5 h-11 w-full rounded-lg border border-slate-200 px-3" /></label></div>
      <div className="mt-6 overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead className="border-y border-slate-100 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-3">Product</th><th className="px-3 py-3">Variant</th><th className="px-3 py-3">Quantity</th><th className="w-12 px-3 py-3" /></tr></thead><tbody className="divide-y divide-slate-100">{items.map((item, index) => { const product = products.find((entry) => entry._id === item.product); return <tr key={index}><td className="px-3 py-2"><select required value={item.product} onChange={(event) => changeItem(index, "product", event.target.value)} className="h-10 w-full min-w-64 rounded-lg border border-slate-200 bg-white px-3"><option value="">Choose product</option>{availableProducts.map((entry) => <option key={entry._id} value={entry._id}>{entry.name} · {entry.stock || 0} total</option>)}</select></td><td className="px-3 py-2"><select value={item.variant} onChange={(event) => changeItem(index, "variant", event.target.value)} className="h-10 w-full min-w-40 rounded-lg border border-slate-200 bg-white px-3"><option value="">All variants / base</option>{product?.variants?.map((variant) => <option key={variant._id} value={variant.name}>{variant.name}</option>)}</select></td><td className="px-3 py-2"><input required type="number" min="1" step="1" value={item.quantity} onChange={(event) => changeItem(index, "quantity", event.target.value)} className="h-10 w-28 rounded-lg border border-slate-200 px-3" /></td><td className="px-3 py-2"><button type="button" disabled={items.length === 1} onClick={() => setItems((current) => current.filter((_, row) => row !== index))} aria-label="Remove line" className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"><Trash2 className="h-4 w-4" /></button></td></tr>; })}</tbody></table></div>
      <button type="button" onClick={() => setItems((current) => [...current, blankLine()])} className="mt-3 inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Plus className="h-4 w-4" />Add product</button>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-4 border-t border-slate-100 pt-4"><label className="min-w-64 flex-1 text-sm font-medium text-slate-700">Notes <span className="font-normal text-slate-400">(optional)</span><input maxLength="500" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Reason or handling notes" className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3" /></label><button disabled={busy || !sourceLocation || !destinationLocation} className="inline-flex h-11 items-center gap-2 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">{busy ? "Transferring…" : <>Complete transfer <ArrowRight className="h-4 w-4" /></>}</button></div>
    </form>
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><div className="border-b border-slate-100 px-5 py-4"><h2 className="font-bold text-slate-900">Recent transfers</h2><p className="mt-1 text-xs text-slate-500">Completed location-to-location movements</p></div>{transfers.length ? <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Transfer</th><th className="px-5 py-3">Date</th><th className="px-5 py-3">Movement</th><th className="px-5 py-3">Lines</th><th className="px-5 py-3">Status</th></tr></thead><tbody className="divide-y divide-slate-100">{transfers.map((transfer) => <tr key={transfer._id}><td className="px-5 py-3 font-semibold">{transfer.transferNumber}</td><td className="px-5 py-3 text-slate-600">{dateLabel(transfer.transferDate)}</td><td className="px-5 py-3 text-slate-700">{transfer.sourceLocation?.name}<ArrowRight className="mx-2 inline h-3.5 w-3.5 text-slate-400" />{transfer.destinationLocation?.name}</td><td className="px-5 py-3 text-slate-600">{transfer.lineCount}</td><td className="px-5 py-3"><span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">{transfer.status}</span></td></tr>)}</tbody></table></div> : <div className="px-5 py-12 text-center text-sm text-slate-500">No stock transfers recorded yet.</div>}</section>
  </div>;
}
