import { useEffect, useMemo, useState } from "react";
import { Save } from "lucide-react";

const API_URL = import.meta.env.VITE_API_URL || "";
const defaultForm = {
  location: "",
  documentType: "",
  financialYear: "",
  prefix: "",
  nextNumber: 1,
  numberPadding: 6,
  active: true,
};

const getCurrentFinancialYear = () => {
  const date = new Date(Date.now() + 330 * 60 * 1000);
  const year = date.getUTCFullYear();
  const startYear = date.getUTCMonth() >= 3 ? year : year - 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
};

const getFinancialYearOptions = () => {
  const currentYear = Number(getCurrentFinancialYear().slice(0, 4));
  return Array.from({ length: 5 }, (_, index) => {
    const startYear = currentYear + index - 2;
    return `${startYear}-${String(startYear + 1).slice(-2)}`;
  });
};

const AdminTransactionSeries = () => {
  const [locations, setLocations] = useState([]);
  const [documentTypes, setDocumentTypes] = useState([]);
  const [series, setSeries] = useState([]);
  const [financialYear, setFinancialYear] = useState(getCurrentFinancialYear);
  const [form, setForm] = useState(defaultForm);
  const [editingId, setEditingId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadSeries = async () => {
    const [locationResponse, seriesResponse] = await Promise.all([
      fetch(`${API_URL}/api/stores`, { credentials: "include" }),
      fetch(`${API_URL}/api/transaction-series?financialYear=${encodeURIComponent(financialYear)}`, { credentials: "include" }),
    ]);
    const [locationResult, seriesResult] = await Promise.all([locationResponse.json(), seriesResponse.json()]);
    if (!locationResponse.ok || !seriesResponse.ok) {
      throw new Error(locationResult.message || seriesResult.message || "Unable to load transaction series.");
    }
    setLocations(locationResult.data || []);
    setSeries(seriesResult.data || []);
    setDocumentTypes(seriesResult.documentTypes || []);
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`${API_URL}/api/stores`, { credentials: "include" }).then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Unable to load store locations.");
        return result.data || [];
      }),
      fetch(`${API_URL}/api/transaction-series?financialYear=${encodeURIComponent(financialYear)}`, { credentials: "include" }).then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Unable to load transaction series.");
        return result;
      }),
    ])
      .then(([locationData, seriesResult]) => {
        if (!active) return;
        setLocations(locationData);
        setSeries(seriesResult.data || []);
        setDocumentTypes(seriesResult.documentTypes || []);
      })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [financialYear]);

  const sortedSeries = useMemo(() => [...series].sort((a, b) => (
    String(a.location?.name || "").localeCompare(String(b.location?.name || ""))
    || a.documentType.localeCompare(b.documentType)
  )), [series]);

  const startEdit = (entry) => {
    setEditingId(entry._id);
    setForm({
      location: entry.location?._id || entry.location,
      documentType: entry.documentType,
      financialYear: entry.financialYear,
      prefix: entry.prefix,
      nextNumber: entry.nextNumber,
      numberPadding: entry.numberPadding,
      active: entry.active,
    });
    setError("");
    setMessage("");
  };

  const cancelEdit = () => {
    setEditingId("");
    setForm(defaultForm);
  };

  const updateField = (field) => (event) => setForm((current) => ({
    ...current,
    [field]: event.target.type === "checkbox" ? event.target.checked : event.target.value,
  }));

  const saveSeries = async (event) => {
    event.preventDefault();
    if (!editingId) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`${API_URL}/api/transaction-series/${editingId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ...form, nextNumber: Number(form.nextNumber), numberPadding: Number(form.numberPadding) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Unable to save transaction series.");
      await loadSeries();
      setMessage(`${result.data.documentType} series updated.`);
      cancelEdit();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };

  const currentLocationId = form.location;

  return (
    <div className="mx-auto max-w-[1500px]">
      <div>
        <p className="text-sm font-medium text-primary">Master data</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900">Transaction series</h1>
        <p className="mt-2 text-sm text-slate-500">Configure independent document numbers for every location and financial year.</p>
      </div>
      {(error || message) && <p role="status" className={`mt-5 rounded-lg p-3 text-sm ${error ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>{error || message}</p>}

      <section className="mt-7 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Numbering by location</h2>
            <p className="mt-1 text-sm text-slate-500">Series reset each April financial year. Prefixes include a location code by default.</p>
          </div>
          <label className="text-sm font-medium text-slate-700">Financial year
            <select value={financialYear} onChange={(event) => { setLoading(true); setFinancialYear(event.target.value); cancelEdit(); }} className="mt-1 block h-10 rounded-lg border border-slate-200 bg-white px-3">
              {getFinancialYearOptions().map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </label>
        </div>

        {editingId && <form onSubmit={saveSeries} className="mt-5 grid gap-3 rounded-lg border border-primary/20 bg-primary/5 p-4 md:grid-cols-3">
          <label className="text-sm font-medium text-slate-700">Location<select required disabled value={currentLocationId} onChange={updateField("location")} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 disabled:text-slate-500">{locations.map((location) => <option key={location._id} value={location._id}>{location.name}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">Document type<select required disabled value={form.documentType} onChange={updateField("documentType")} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 disabled:text-slate-500">{documentTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">Prefix<input required maxLength={32} pattern="[A-Za-z0-9-]+" value={form.prefix} onChange={updateField("prefix")} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 uppercase" /></label>
          <label className="text-sm font-medium text-slate-700">Next number<input required type="number" min="1" value={form.nextNumber} onChange={updateField("nextNumber")} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" /></label>
          <label className="text-sm font-medium text-slate-700">Number padding<input required type="number" min="1" max="12" value={form.numberPadding} onChange={updateField("numberPadding")} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" /></label>
          <label className="flex items-center gap-2 self-end pb-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={form.active} onChange={updateField("active")} className="h-4 w-4 accent-emerald-700" />Active</label>
          <div className="flex gap-2 md:col-span-3"><button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"><Save className="h-4 w-4" />{saving ? "Saving..." : "Save series"}</button><button type="button" onClick={cancelEdit} disabled={saving} className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600">Cancel</button></div>
        </form>}

        {loading ? <p className="py-12 text-center text-sm text-slate-500">Loading transaction series...</p> : (
          <div className="mt-5 overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>{["Location", "Document", "Series preview", "Next number", "Status", "Actions"].map((heading) => <th key={heading} className="px-4 py-3">{heading}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">{sortedSeries.map((entry) => <tr key={entry._id}>
                <td className="px-4 py-3 font-medium text-slate-800">{entry.location?.name || "Location"}</td>
                <td className="px-4 py-3 text-slate-700">{entry.documentType}</td>
                <td className="px-4 py-3 font-mono text-primary">{entry.prefix}/{entry.financialYear}/{String(entry.nextNumber).padStart(entry.numberPadding, "0")}</td>
                <td className="px-4 py-3 tabular-nums text-slate-700">{entry.nextNumber}</td>
                <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${entry.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{entry.active ? "Active" : "Inactive"}</span></td>
                <td className="px-4 py-3"><button type="button" onClick={() => startEdit(entry)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Edit</button></td>
              </tr>)}</tbody>
            </table>
            {!sortedSeries.length && <p className="py-10 text-center text-sm text-slate-500">No active locations are available.</p>}
          </div>
        )}
      </section>
    </div>
  );
};

export default AdminTransactionSeries;
