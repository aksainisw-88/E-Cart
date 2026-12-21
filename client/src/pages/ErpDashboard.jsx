import { useEffect, useState } from "react";
import { ArrowDownToLine, ArrowRight, ArrowUpFromLine, Boxes, ClipboardList, PackageCheck, RefreshCw, Warehouse } from "lucide-react";
import { Link } from "react-router-dom";
import { apiUrl } from "../utils/api";

const money = (value) => `₹${Number(value || 0).toLocaleString("en-IN")}`;

export default function ErpDashboard() {
  const [overview, setOverview] = useState(null);
  const [products, setProducts] = useState([]);
  const [updated, setUpdated] = useState(false);
  const refresh = async () => {
    try {
      const [summary, inventory] = await Promise.all([
        fetch(apiUrl("/api/admin/overview"), { credentials: "include" }).then((r) => r.json()),
        fetch(apiUrl("/api/admin/products"), { credentials: "include" }).then((r) => r.json()),
      ]);
      setOverview(summary.data || {});
      setProducts(inventory.data || []);
      setUpdated(true);
    } catch { setUpdated(false); }
  };
  useEffect(() => { refresh(); }, []);
  const lowStock = products.filter((p) => Number(p.stock || 0) <= Number(p.minimumStock || p.minStock || 5));
  const cards = [
    { label: "Products tracked", value: products.length || overview?.productCount || 0, icon: Boxes, tone: "bg-blue-50 text-blue-600" },
    { label: "Low stock items", value: lowStock.length, icon: PackageCheck, tone: "bg-amber-50 text-amber-600" },
    { label: "Purchase activity", value: overview?.purchaseCount || "—", icon: ArrowDownToLine, tone: "bg-emerald-50 text-emerald-600" },
    { label: "Inventory value", value: overview?.inventoryValue != null ? money(overview.inventoryValue) : "—", icon: Warehouse, tone: "bg-violet-50 text-violet-600" },
  ];
  const actions = [
    { title: "Stock in", detail: "Record purchase and received stock", to: "/admin/purchase-entry", icon: ArrowDownToLine },
    { title: "Stock out", detail: "Create a sales or stock issue", to: "/admin/pos", icon: ArrowUpFromLine },
    { title: "Purchases", detail: "Orders, invoices and returns", to: "/admin/purchase-order", icon: ClipboardList },
    { title: "Stock overview", detail: "Review quantities by product", to: "/admin/inventory", icon: Boxes },
  ];
  return <div className="mx-auto max-w-7xl space-y-7">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-sm font-semibold text-blue-700">ERP OPERATIONS</p><h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Inventory overview</h1><p className="mt-2 text-sm text-slate-500">A live view of the stock and purchasing workflows connected to your store.</p></div>
      <button onClick={refresh} className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"><RefreshCw className="h-4 w-4" />Refresh</button>
    </div>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{cards.map(({ label, value, icon: Icon, tone }) => <article key={label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex items-center justify-between"><span className="text-sm font-medium text-slate-500">{label}</span><span className={`flex h-10 w-10 items-center justify-center rounded-xl ${tone}`}><Icon className="h-5 w-5" /></span></div><p className="mt-5 text-3xl font-bold text-slate-900">{value}</p><p className="mt-1 text-xs text-slate-400">{updated ? "Synced with store data" : "Loading current data"}</p></article>)}</div>
    <section><div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold text-slate-900">Quick actions</h2><span className="text-xs text-slate-400">Common workflows</span></div><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{actions.map(({ title, detail, to, icon: Icon }) => <Link key={title} to={to} className="group rounded-2xl border border-slate-200 bg-white p-5 transition hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-md"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><Icon className="h-5 w-5" /></span><div className="mt-4 flex items-center justify-between"><h3 className="font-semibold text-slate-900">{title}</h3><ArrowRight className="h-4 w-4 text-slate-300 group-hover:text-blue-700" /></div><p className="mt-1 text-sm text-slate-500">{detail}</p></Link>)}</div></section>
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><div className="flex items-center justify-between border-b border-slate-100 px-5 py-4"><div><h2 className="font-bold text-slate-900">Stock attention</h2><p className="mt-1 text-xs text-slate-500">Products at or below the minimum stock threshold</p></div><Link to="/admin/inventory" className="text-sm font-semibold text-blue-700 hover:underline">Open inventory</Link></div>{lowStock.length ? <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Product</th><th className="px-5 py-3">SKU</th><th className="px-5 py-3">Available</th><th className="px-5 py-3">Status</th></tr></thead><tbody className="divide-y divide-slate-100">{lowStock.slice(0, 6).map((p) => <tr key={p._id}><td className="px-5 py-3 font-semibold text-slate-800">{p.name}</td><td className="px-5 py-3 text-slate-500">{p.sku || "—"}</td><td className="px-5 py-3 font-semibold">{Number(p.stock || 0)} {p.unit || "units"}</td><td className="px-5 py-3"><span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">Low stock</span></td></tr>)}</tbody></table></div> : <div className="px-5 py-10 text-center"><div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><PackageCheck className="h-5 w-5" /></div><p className="mt-3 text-sm font-semibold text-slate-800">No low stock items</p><p className="mt-1 text-xs text-slate-500">Inventory levels are above the minimum threshold.</p></div>}</section>
  </div>;
}
