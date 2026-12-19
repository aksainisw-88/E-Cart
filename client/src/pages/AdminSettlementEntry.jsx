import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { apiUrl } from "../utils/api";

const localDate = () => {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
};
const currency = (value) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value) || 0);
const WALK_IN = "__walkin";

const AdminSettlementEntry = ({ documentType }) => {
  const payment = documentType === "Payment Entry";
  const [locations, setLocations] = useState([]);
  const [parties, setParties] = useState([]);
  const [location, setLocation] = useState("");
  const [party, setParty] = useState("");
  const [invoices, setInvoices] = useState([]);
  const [entries, setEntries] = useState([]);
  const [selected, setSelected] = useState({});
  const [entryDate, setEntryDate] = useState(localDate);
  const [paymentMode, setPaymentMode] = useState("Cash");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadInvoices = useCallback(async () => {
    if (!location || !party) return;
    const query = new URLSearchParams({ documentType, location });
    if (party === WALK_IN) query.set("walkIn", "1");
    else query.set("party", party);
    const response = await fetch(`${apiUrl}/api/settlements/invoices?${query}`, { credentials: "include" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Unable to load open invoices.");
    setInvoices(result.data || []);
  }, [documentType, location, party]);

  const loadEntries = useCallback(async () => {
    if (!location) return;
    const query = new URLSearchParams({ documentType, location });
    const response = await fetch(`${apiUrl}/api/settlements?${query}`, { credentials: "include" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Unable to load entries.");
    setEntries(result.data || []);
  }, [documentType, location]);

  useEffect(() => {
    let active = true;
    const partyUrl = payment ? "/api/vendors" : "/api/customers";
    Promise.all([
      fetch(`${apiUrl}/api/stores`, { credentials: "include" }).then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Unable to load store locations.");
        return result.data || [];
      }),
      fetch(`${apiUrl}${partyUrl}`, { credentials: "include" }).then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || `Unable to load ${payment ? "vendors" : "customers"}.`);
        return result.data || [];
      }),
    ]).then(([locationData, partyData]) => {
      if (!active) return;
      setLocations(locationData);
      setParties(partyData);
      const defaultLocation = locationData.find((entry) => entry.isDefault) || locationData[0];
      setLocation((current) => current || defaultLocation?._id || "");
    }).catch((requestError) => {
      if (active) setError(requestError.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [payment]);

  useEffect(() => {
    let active = true;
    const invoiceRequest = location && party
      ? (() => {
        const query = new URLSearchParams({ documentType, location });
        if (party === WALK_IN) query.set("walkIn", "1");
        else query.set("party", party);
        return fetch(`${apiUrl}/api/settlements/invoices?${query}`, { credentials: "include" }).then(async (response) => {
          const result = await response.json();
          if (!response.ok) throw new Error(result.message || "Unable to load open invoices.");
          return result.data || [];
        });
      })()
      : Promise.resolve([]);
    const entryRequest = location
      ? fetch(`${apiUrl}/api/settlements?${new URLSearchParams({ documentType, location })}`, { credentials: "include" }).then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Unable to load entries.");
        return result.data || [];
      })
      : Promise.resolve([]);
    Promise.all([invoiceRequest, entryRequest]).then(([invoiceData, entryData]) => {
      if (!active) return;
      setInvoices(invoiceData);
      setEntries(entryData);
    }).catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [documentType, location, party]);

  const selectedTotal = useMemo(() => Object.values(selected).reduce((sum, amount) => sum + (Number(amount) || 0), 0), [selected]);
  const selectedParty = parties.find((entry) => entry._id === party);

  const toggleInvoice = (invoice, checked) => {
    setSelected((current) => {
      const next = { ...current };
      if (checked) next[invoice.invoice] = invoice.due;
      else delete next[invoice.invoice];
      return next;
    });
  };

  const saveEntry = async (event) => {
    event.preventDefault();
    if (!party || !Object.keys(selected).length || selectedTotal <= 0) {
      setError("Choose a party and allocate at least one invoice.");
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`${apiUrl}/api/settlements`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          documentType,
          location,
          vendor: payment ? party : "",
          customer: !payment && party !== WALK_IN ? party : "",
          paymentMode,
          entryDate,
          notes,
          allocations: Object.entries(selected).map(([invoice, amount]) => ({ invoice, amount: Number(amount) })),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `Unable to save ${documentType.toLowerCase()}.`);
      setMessage(`${documentType} ${result.data.documentNumber} saved for ${currency(result.data.amount)}.`);
      setSelected({});
      setNotes("");
      await Promise.all([loadInvoices(), loadEntries()]);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1500px]">
      <header className={`flex flex-col justify-between gap-4 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:px-6 ${payment ? "border-sky-200 bg-gradient-to-r from-sky-50 to-white" : "border-emerald-200 bg-gradient-to-r from-emerald-50 to-white"}`}>
        <div><p className={`text-xs font-bold uppercase tracking-wider ${payment ? "text-sky-700" : "text-emerald-700"}`}>{payment ? "Purchase module" : "Sales module"} · Settlements</p><h1 className="mt-1 text-3xl font-bold text-slate-900">{documentType}</h1><p className="mt-2 max-w-2xl text-sm text-slate-600">Allocate one entry across one or more open invoices and update their outstanding balances.</p></div>
        <button type="button" onClick={() => Promise.all([loadInvoices(), loadEntries()]).catch((requestError) => setError(requestError.message))} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 shadow-sm transition hover:border-slate-300 hover:bg-slate-50"><RefreshCw className="h-4 w-4" />Refresh</button>
      </header>
      {(error || message) && <p role="status" className={`mt-5 rounded-lg p-3 text-sm ${error ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>{error || message}</p>}

      <form onSubmit={saveEntry} className="mt-6 space-y-5">
        <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-4">
          <label className="text-sm font-medium text-slate-700">Location<select required value={location} onChange={(event) => { setLocation(event.target.value); setSelected({}); setInvoices([]); }} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3">{locations.map((entry) => <option key={entry._id} value={entry._id}>{entry.name}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">{payment ? "Vendor" : "Customer"}<select required value={party} onChange={(event) => { setParty(event.target.value); setSelected({}); setInvoices([]); }} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3"><option value="">Select {payment ? "vendor" : "customer"}</option>{!payment && <option value={WALK_IN}>Walk-in customer</option>}{parties.map((entry) => <option key={entry._id} value={entry._id}>{entry.name}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">Entry date<input required type="date" value={entryDate} onChange={(event) => setEntryDate(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" /></label>
          <label className="text-sm font-medium text-slate-700">Payment mode<select value={paymentMode} onChange={(event) => setPaymentMode(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3">{(payment ? ["Cash", "UPI", "Card", "Bank transfer", "Cheque"] : ["Cash", "UPI", "Card", "Cheque", "Online"]).map((mode) => <option key={mode}>{mode}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700 md:col-span-4">Notes<input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={500} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" /></label>
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4"><div><p className={`text-xs font-bold uppercase tracking-wide ${payment ? "text-sky-700" : "text-emerald-700"}`}>Allocation</p><h2 className="mt-1 font-bold text-slate-900">Open invoices</h2><p className="mt-1 text-xs text-slate-500">{selectedParty?.name || (party === WALK_IN ? "Walk-in Customer" : "Select a party")} · choose invoices and enter allocation amounts</p></div><span className={`rounded-lg px-3 py-2 text-sm font-bold tabular-nums ${payment ? "bg-sky-50 text-sky-800" : "bg-emerald-50 text-emerald-800"}`}>Allocated {currency(selectedTotal)}</span></div>
          {loading ? <p className="py-12 text-center text-sm text-slate-500">Loading invoices...</p> : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">Select</th><th className="px-4 py-3">Invoice</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">Total</th><th className="px-4 py-3">Paid</th><th className="px-4 py-3">Due</th><th className="px-4 py-3">Allocate</th></tr></thead><tbody className="divide-y divide-slate-100">{invoices.map((invoice) => {
            const checked = Object.prototype.hasOwnProperty.call(selected, invoice.invoice);
            return <tr key={invoice.invoice}><td className="px-4 py-3"><input type="checkbox" checked={checked} onChange={(event) => toggleInvoice(invoice, event.target.checked)} aria-label={`Select invoice ${invoice.invoiceNumber}`} /></td><td className="px-4 py-3 font-semibold text-primary">{invoice.invoiceNumber}</td><td className="px-4 py-3">{new Date(invoice.date).toLocaleDateString()}</td><td className="px-4 py-3">{currency(invoice.total)}</td><td className="px-4 py-3">{currency(invoice.paidAmount)}</td><td className="px-4 py-3 font-semibold">{currency(invoice.due)}</td><td className="px-4 py-3"><input type="number" min="0.01" max={invoice.due} step="0.01" disabled={!checked} value={checked ? selected[invoice.invoice] : ""} onChange={(event) => setSelected((current) => ({ ...current, [invoice.invoice]: event.target.value }))} className="h-9 w-36 rounded-md border border-slate-200 px-2 disabled:bg-slate-50" /></td></tr>;
          })}</tbody></table>{!invoices.length && <p className="py-10 text-center text-sm text-slate-500">{party ? "No open invoices for this party." : "Select a party to load open invoices."}</p>}</div>}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-4"><span className="text-sm text-slate-500">{Object.keys(selected).length} invoice(s) selected</span><button type="submit" disabled={saving || loading || !party || selectedTotal <= 0} className={`rounded-lg px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition disabled:opacity-50 ${payment ? "bg-sky-700 hover:bg-sky-800" : "bg-emerald-700 hover:bg-emerald-800"}`}>{saving ? "Saving..." : `Save ${documentType}`}</button></div>
        </section>
      </form>

      <section className="mt-7 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-5 py-4"><p className={`text-xs font-bold uppercase tracking-wide ${payment ? "text-sky-700" : "text-emerald-700"}`}>Register</p><h2 className="mt-1 font-bold text-slate-900">Recent {documentType.toLowerCase()}s</h2></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{["Entry number", "Date", payment ? "Vendor" : "Customer", "Invoices", "Mode", "Amount"].map((heading) => <th key={heading} className="px-4 py-3">{heading}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{entries.map((entry) => <tr key={entry._id}><td className="px-4 py-3 font-semibold text-primary">{entry.documentNumber}</td><td className="px-4 py-3">{new Date(entry.entryDate).toLocaleDateString()}</td><td className="px-4 py-3">{entry.vendor?.name || entry.customer?.name || entry.partyName || "Walk-in Customer"}</td><td className="px-4 py-3">{entry.allocations?.map((allocation) => allocation.invoiceNumber).join(", ")}</td><td className="px-4 py-3">{entry.paymentMode}</td><td className="px-4 py-3 font-semibold">{currency(entry.amount)}</td></tr>)}</tbody></table>{!entries.length && <p className="py-10 text-center text-sm text-slate-500">No entries recorded for this location yet.</p>}</div>
      </section>
    </div>
  );
};

export default AdminSettlementEntry;
