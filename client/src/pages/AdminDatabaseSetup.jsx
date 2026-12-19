import { useEffect, useState } from "react";
import { ArrowRight, Database, Server } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { apiUrl } from "../utils/api";

const inputClass = "mt-2 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm outline-none focus:border-primary";

const AdminDatabaseSetup = () => {
  const [form, setForm] = useState({ server: "", username: "", password: "", databaseName: "" });
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    fetch(apiUrl("/api/tenant-database/status"), { credentials: "include" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Unable to check database setup.");
        return result.data;
      })
      .then((data) => { if (active) setStatus(data); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(apiUrl("/api/tenant-database"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(form),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Unable to connect MongoDB.");
      setStatus(result.data);
      setForm((current) => ({ ...current, password: "" }));
      setMessage(result.message || "MongoDB connected.");
    } catch (requestError) {
      setError(requestError instanceof TypeError ? "Unable to reach the server. Please try again." : requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-primary"><Database className="h-5 w-5" /></span>
          <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Step 3 of 4</p><h1 className="mt-1 text-2xl font-bold text-slate-900">Connect your MongoDB database</h1></div>
        </div>
        <p className="mt-3 text-sm leading-6 text-slate-500">Connect a MongoDB Atlas database for this store. We test the connection and move your admin account and store profile into it before continuing.</p>

        {loading ? <p className="mt-7 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">Checking database setup...</p> : status?.configured ? (
          <div className="mt-7 space-y-5">
            <div className="flex gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
              <Database className="mt-0.5 h-5 w-5 shrink-0" />
              <div><p className="font-semibold">Database connected</p><p className="mt-1">Database: <span className="font-mono">{status.databaseName}</span></p><p className="mt-1 text-emerald-800">Credentials are encrypted on the server and never shown again.</p></div>
            </div>
            <div className="flex justify-end border-t border-slate-100 pt-5">
              <button type="button" onClick={() => navigate("/admin/subscription-registration", { replace: true })} className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white">Continue to subscription<ArrowRight className="h-4 w-4" /></button>
            </div>
          </div>
        ) : status?.configurable ? (
          <form onSubmit={submit} className="mt-7 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium text-slate-700 sm:col-span-2">MongoDB Atlas server
                <span className="relative block"><Server className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input required autoComplete="url" value={form.server} onChange={update("server")} className={`${inputClass} pl-10`} placeholder="cluster0.example.mongodb.net" /></span>
                <span className="mt-1 block text-xs font-normal text-slate-500">Enter the Atlas host only, without mongodb+srv:// or a slash.</span>
              </label>
              <label className="text-sm font-medium text-slate-700">Database username
                <input required autoComplete="username" maxLength={128} value={form.username} onChange={update("username")} className={inputClass} />
              </label>
              <label className="text-sm font-medium text-slate-700">Database password
                <input required type="password" autoComplete="new-password" maxLength={256} value={form.password} onChange={update("password")} className={inputClass} />
              </label>
              <label className="text-sm font-medium text-slate-700 sm:col-span-2">Database name
                <input required pattern="[a-zA-Z0-9_-]{1,63}" title="Use letters, numbers, underscores, or hyphens; spaces are not supported." maxLength={63} value={form.databaseName} onChange={update("databaseName")} className={inputClass} placeholder="my_store" />
                {form.databaseName.includes(" ")
                  ? <span role="alert" className="mt-1 block text-xs font-normal text-red-600">Spaces are not supported in database names. Use an underscore or hyphen instead.</span>
                  : <span className="mt-1 block text-xs font-normal text-slate-500">Use a new, empty database name with letters, numbers, underscores, or hyphens, plus read/write and collection/index permissions.</span>}
              </label>
            </div>
            <div className="rounded-xl bg-slate-50 p-4 text-xs leading-5 text-slate-600">Your credentials are sent only to this API, encrypted before they are saved, and never returned to the browser. Atlas must allow this API's network access.</div>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{message}</p>}
            <div className="flex justify-end border-t border-slate-100 pt-5">
              <button type="submit" disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Testing and connecting..." : "Test and connect database"}<ArrowRight className="h-4 w-4" /></button>
            </div>
          </form>
        ) : (
          <div className="mt-7 space-y-5">
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            <p className="rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-600">Database connections are configured during new shared-platform signup. This store does not need database setup on this page.</p>
            <div className="flex justify-end border-t border-slate-100 pt-5">
              <button type="button" onClick={() => navigate("/admin/subscription-registration", { replace: true })} className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white">Continue<ArrowRight className="h-4 w-4" /></button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminDatabaseSetup;
