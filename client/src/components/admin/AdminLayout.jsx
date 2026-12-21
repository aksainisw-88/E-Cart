import { useEffect, useRef, useState } from "react";
import { ArrowRightLeft, Bell, Boxes, ChevronDown, ClipboardList, LogOut, Menu, Moon, Package, RefreshCw, Search, Store, Sun, Truck, Warehouse, X } from "lucide-react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import {
  adminNavigation,
  adminSecondaryNavigation,
} from "../../data/adminNavigation";
import { useStore } from "../../context/storeContext";
import { apiUrl } from "../../utils/api";
import InstallAppButton from "../layout/InstallAppButton";

const navigationSections = [
  { id: "dashboard", label: "Dashboard" },
  { id: "transactions", label: "Transactions" },
  { id: "masters", label: "Masters" },
  { id: "reports", label: "Reports & analytics" },
  { id: "tools", label: "More" },
];

const AdminLayout = () => {
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [workspace, setWorkspace] = useState(() => localStorage.getItem("e-cart-workspace") || "admin");
  const [expandedMenu, setExpandedMenu] = useState(() => {
    const path = location.pathname;
    if (path === "/admin/reports" || path.startsWith("/admin/reports/")) return "/admin/reports";
    if (["/admin/sales-return", "/admin/replacements", "/admin/purchase-return"].includes(path)) return "/admin/transaction-returns";
    if (path.startsWith("/admin/store/") || ["/admin/store", "/admin/stores", "/admin/testimonials", "/admin/hero-slider"].includes(path)) return "/admin/store";
    return "";
  });
  const [authState, setAuthState] = useState("checking");
  const [adminUser, setAdminUser] = useState(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [newOrderNotification, setNewOrderNotification] = useState(null);
  const [orderCount, setOrderCount] = useState(0);
  const [adminSearch, setAdminSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const adminSearchRef = useRef(null);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("e-mart-admin-dark") === "true");
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const store = useStore();
  const isStoreSetup = location.pathname === "/admin/store-setup";
  const requestedAdminPath = useRef(`${location.pathname}${location.search}`);
  const logout = async () => { await fetch(apiUrl("/api/auth/logout"), { method: "POST", credentials: "include" }); navigate("/admin/login", { replace: true }); };
  const toggleDarkMode = () => setDarkMode((current) => { const next = !current; localStorage.setItem("e-mart-admin-dark", String(next)); return next; });
  const switchWorkspace = (next) => {
    setWorkspace(next);
    localStorage.setItem("e-cart-workspace", next);
    setSidebarOpen(false);
    navigate(next === "erp" ? "/admin/erp" : "/admin");
  };

  useEffect(() => {
    const handleShortcut = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
        window.requestAnimationFrame(() => adminSearchRef.current?.focus());
      }
      if (event.key === "Escape") setSearchOpen(false);
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => {
    let active = true;

    fetch(apiUrl("/api/auth/me"), { credentials: "include" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message);
        return result;
      })
      .then(({ user, onboardingComplete, databaseSetupComplete }) => {
        if (!active) return;
        if (!["admin", "manager", "user"].includes(user.role)) {
          navigateRef.current("/admin/login", { replace: true, state: { from: requestedAdminPath.current } });
          return;
        }
        setAdminUser(user);
        setAuthState("authorized");
        if (!onboardingComplete) {
          navigateRef.current("/admin/store-setup", { replace: true });
        } else if (!databaseSetupComplete) {
          navigateRef.current("/admin/database-setup", { replace: true });
        } else if (!user.subscription?.active) {
          navigateRef.current("/admin/subscription-registration", { replace: true });
        } else if (requestedAdminPath.current.split("?")[0] === "/admin/store-setup") {
          navigateRef.current("/admin", { replace: true });
        }
      })
      .catch(() => {
        if (active) navigateRef.current("/admin/login", { replace: true, state: { from: requestedAdminPath.current } });
      });

    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!adminUser?.subscription?.active) return;
    let active = true;
    let initialized = false;
    let knownOrderIds = new Set();

    const loadOrders = async () => {
      try {
        const response = await fetch(apiUrl("/api/admin/orders"), { credentials: "include" });
        const result = await response.json();
        if (!active || !response.ok) return;
        const orders = result.data || [];
        setOrderCount(orders.length);
        setNotifications(orders.slice(0, 5));

        if (initialized) {
          const newOrders = orders.filter((order) => !knownOrderIds.has(order._id));
          if (newOrders.length) {
            try {
              const preferences = JSON.parse(localStorage.getItem("e-mart-admin-preferences") || "{}");
              if (preferences.orderAlerts !== false) setNewOrderNotification(newOrders[0]);
            } catch {
              setNewOrderNotification(newOrders[0]);
            }
          }
        }

        knownOrderIds = new Set(orders.map((order) => order._id));
        initialized = true;
      } catch {
        return;
      }
    };

    loadOrders();
    const intervalId = window.setInterval(loadOrders, 15000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [adminUser]);

  useEffect(() => {
    if (!newOrderNotification) return undefined;
    const timeoutId = window.setTimeout(() => setNewOrderNotification(null), 8000);
    return () => window.clearTimeout(timeoutId);
  }, [newOrderNotification]);

  if (authState === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="rounded-2xl border border-slate-200 bg-white px-8 py-10 text-center shadow-sm">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-primary" />
          <p className="mt-4 text-sm text-slate-500">Checking admin access...</p>
        </div>
      </div>
    );
  }

  if (authState !== "authorized") return null;

  const hasOwnMenuAccess = (item) => {
    if (!item.roles.includes(adminUser.role)) return false;
    if (!Array.isArray(adminUser.menuPermissions)) return true;
    const requiredPermissions = Array.isArray(item.permission) ? item.permission : [item.permission || item.to];
    return requiredPermissions.some((permission) => adminUser.menuPermissions.includes(permission));
  };
  const hasMenuAccess = (item) => hasOwnMenuAccess(item) || Boolean(item.children?.some(hasOwnMenuAccess));
  const erpNavigation = [
    { label: "ERP overview", to: "/admin/erp", icon: Boxes, section: "dashboard", roles: ["admin", "manager", "user"] },
    { label: "Stock & inventory", to: "/admin/inventory", icon: Warehouse, section: "operations", roles: ["admin", "manager", "user"] },
    { label: "Stock transfers", to: "/admin/stock-transfers", icon: ArrowRightLeft, section: "operations", permission: "/admin/stock-transfers", roles: ["admin", "manager", "user"] },
    { label: "Stock in · Purchase", to: "/admin/purchase-entry", icon: Package, section: "operations", roles: ["admin", "manager", "user"] },
    { label: "Stock out · Sales", to: "/admin/pos", icon: RefreshCw, section: "operations", roles: ["admin", "manager", "user"] },
    { label: "Purchase orders", to: "/admin/purchase-order", icon: ClipboardList, section: "operations", roles: ["admin", "manager", "user"] },
    { label: "Suppliers", to: "/admin/vendors", icon: Truck, section: "masters", roles: ["admin", "manager", "user"] },
    { label: "Stock reports", to: "/admin/reports", icon: ClipboardList, section: "reports", roles: ["admin", "manager", "user"] },
  ];
  const activeNavigation = workspace === "erp" ? erpNavigation : adminNavigation;
  const visibleNavigation = adminUser.subscription?.active ? activeNavigation.filter(hasMenuAccess) : [];
  const visibleNavigationSections = navigationSections
    .map((section) => ({
      ...section,
      items: visibleNavigation.filter((item) => (item.section || "tools") === section.id),
    }))
    .filter((section) => section.items.length > 0);
  const visibleSecondaryNavigation = (workspace === "erp" ? [] : adminSecondaryNavigation).filter((item) => (
    hasMenuAccess(item) && (adminUser.subscription?.active || item.to === "/admin/subscription-registration")
  ));
  const navigationItems = [...adminNavigation, ...erpNavigation].flatMap((item) => [item, ...(item.children || [])]);
  const availableMenus = [...navigationItems, ...adminSecondaryNavigation];
  const currentMenu = availableMenus
    .filter((item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`))
    .sort((first, second) => second.to.length - first.to.length)[0];
  const canAccessCurrentRoute = currentMenu && hasOwnMenuAccess(currentMenu);
  const searchableMenus = [...visibleNavigation.flatMap((item) => [item, ...(item.children || []).filter(hasMenuAccess)]), ...visibleSecondaryNavigation]
    .filter((item, index, collection) => collection.findIndex((candidate) => candidate.to === item.to && candidate.label === item.label) === index);
  const searchResults = adminSearch.trim()
    ? searchableMenus.filter((item) => `${item.label} ${item.to}`.toLowerCase().includes(adminSearch.trim().toLowerCase())).slice(0, 6)
    : [];
  if (!canAccessCurrentRoute && visibleNavigation.length > 0 && location.pathname !== "/admin/store-setup") {
    const fallback = visibleNavigation[0].children?.find(hasOwnMenuAccess) || visibleNavigation[0];
    return <Navigate to={fallback.to} replace />;
  }
  const initials = adminUser.name.split(" ").map((part) => part[0]).join("").slice(0, 2);
  const renderNavItem = (item) => {
    const Icon = item.icon;

    if (item.children) {
      const childActive = item.children.some((child) => location.pathname === child.to || location.pathname.startsWith(`${child.to}/`));
      const active = location.pathname === item.to || location.pathname.startsWith(`${item.to}/`) || childActive;
      return (
        <div key={item.to}>
          <button type="button" aria-expanded={expandedMenu === item.to} onClick={() => setExpandedMenu((current) => current === item.to ? "" : item.to)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition ${active ? "bg-sky-400/15 text-sky-200" : "text-slate-300 hover:bg-white/10 hover:text-white"}`}>
            <Icon className="h-[18px] w-[18px] shrink-0" /><span className="min-w-0 flex-1 truncate">{item.label}</span>
            <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${expandedMenu === item.to ? "rotate-180" : ""}`} />
          </button>
          {expandedMenu === item.to && <div className="ml-5 mt-1 space-y-1 border-l border-white/15 pl-3">{item.children.filter(hasMenuAccess).map((child) => <NavLink key={child.to} to={child.to} end onClick={() => setSidebarOpen(false)} className={({ isActive }) => `block rounded-lg px-3 py-2 text-xs font-medium transition ${isActive ? "bg-sky-500 text-white" : "text-slate-300 hover:bg-white/10 hover:text-white"}`}>{child.label}</NavLink>)}</div>}
        </div>
      );
    }

    return (
      <NavLink
        key={item.to}
        end={item.to === "/admin"}
        to={item.to}
        onClick={() => setSidebarOpen(false)}
        className={({ isActive }) =>
          `group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
            isActive
              ? "bg-sky-500 text-white shadow-sm shadow-sky-950/30"
              : "text-slate-300 hover:bg-white/10 hover:text-white"
          }`
        }
      >
        {({ isActive }) => (
          <>
            <Icon className={`h-[18px] w-[18px] ${isActive ? "text-white" : ""}`} />
            <span>{item.label}</span>
            {(item.badge || item.to === "/admin/orders") && (
              <span className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold ${isActive ? "bg-white/20 text-white" : "bg-amber-100 text-amber-700"}`}>
                {item.to === "/admin/orders" ? orderCount : item.badge}
              </span>
            )}
          </>
        )}
      </NavLink>
    );
  };

  return (
    <div className={`admin-shell min-h-screen bg-[#f3f6f9] text-slate-900 ${darkMode ? "admin-dark" : ""}`}>
      {newOrderNotification && (
        <div role="status" aria-live="polite" className="fixed right-4 top-24 z-60 w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-emerald-200 bg-white p-4 shadow-xl">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"><Bell className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900">New customer order</p>
              <p className="mt-1 truncate text-xs text-slate-600">#{newOrderNotification.orderNumber} · {newOrderNotification.customer?.name || "Customer"} · ₹{newOrderNotification.total}</p>
              <NavLink to="/admin/orders" onClick={() => setNewOrderNotification(null)} className="mt-2 inline-block text-xs font-semibold text-primary hover:underline">View order</NavLink>
            </div>
            <button type="button" aria-label="Dismiss order notification" onClick={() => setNewOrderNotification(null)} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
          </div>
        </div>
      )}
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
        />
      )}

      <aside
        className={`admin-sidebar fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-[#24476b] bg-[#102f52] text-white shadow-[8px_0_24px_rgba(15,23,42,0.12)] transition-transform lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="admin-brand-header flex h-20 items-center justify-between border-b border-[#24476b] bg-[#102f52] px-5">
          <NavLink to={workspace === "erp" ? "/admin/erp" : "/admin"} className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 text-xl font-bold text-white shadow-md shadow-blue-950/30">
              {!isStoreSetup && store.logoUrl ? <img src={store.logoUrl} alt="" className="h-full w-full object-contain" /> : <Store className="h-5 w-5" />}
            </span>
            <span>
              <strong className="block max-w-[150px] truncate text-sm text-white">{isStoreSetup ? "E-Cart" : store.name}</strong>
              <small className="text-[11px] font-medium uppercase tracking-wider text-sky-200/70">{workspace === "erp" ? "ERP operations" : "Admin console"}</small>
            </span>
          </NavLink>
          <button type="button" onClick={() => setSidebarOpen(false)} className="text-slate-300 lg:hidden" aria-label="Close sidebar">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-6">
          <div className="space-y-6">
            {visibleNavigationSections.map((section) => (
              <section key={section.id} aria-label={section.label}>
                <p className="px-3 text-[11px] font-bold uppercase tracking-widest text-sky-200/60">{section.label}</p>
                <nav aria-label={section.label} className="mt-2 space-y-1">{section.items.map(renderNavItem)}</nav>
              </section>
            ))}
          </div>
          <p className="mt-8 px-3 text-[11px] font-bold uppercase tracking-widest text-sky-200/60">Configuration</p>
          <nav className="mt-3 space-y-1">{visibleSecondaryNavigation.map(renderNavItem)}</nav>
        </div>

        <div className="border-t border-white/10 p-4">
          <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-sky-400/20 text-sm font-bold text-sky-100">{initials}</div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{adminUser.name}</p>
              <p className="text-xs capitalize text-slate-300">{adminUser.role}</p>
            </div>
            <button type="button" onClick={logout} aria-label="Sign out" className="ml-auto rounded-lg p-1.5 text-slate-300 hover:bg-red-500/15 hover:text-red-300">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="admin-topbar sticky top-0 z-20 flex h-20 items-center justify-between border-b border-[#24476b] bg-[#12365d] px-4 text-white shadow-sm shadow-slate-950/10 sm:px-8">
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => setSidebarOpen(true)} className="rounded-lg p-2 text-white/80 hover:bg-white/10 lg:hidden" aria-label="Open navigation">
              <Menu className="h-5 w-5" />
            </button>
            <label className="flex h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-semibold text-white">
              <span className="hidden text-white/60 sm:inline">WORKSPACE</span>
              <select aria-label="Switch workspace" value={workspace} onChange={(event) => switchWorkspace(event.target.value)} className="max-w-32 bg-transparent text-sm font-semibold text-white outline-none [&>option]:text-slate-900">
                <option value="admin">Admin Panel</option><option value="erp">ERP Operations</option>
              </select>
            </label>
            <div className="relative hidden md:block md:w-80" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }}>
              <div className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 transition ${searchOpen ? "border-sky-300 bg-white/15 ring-2 ring-sky-300/20" : "border-white/15 bg-white/10"}`}>
                <Search className="h-4 w-4 shrink-0 text-white/60" />
                <input
                  ref={adminSearchRef}
                  aria-label="Jump to an admin section"
                  value={adminSearch}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(event) => { setAdminSearch(event.target.value); setSearchOpen(true); }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && searchResults[0]) {
                      navigate(searchResults[0].to);
                      setAdminSearch("");
                      setSearchOpen(false);
                    }
                  }}
                  className="w-full bg-transparent text-sm text-white outline-none placeholder:text-white/50"
                  placeholder="Find an admin page..."
                />
                <kbd className="shrink-0 rounded border border-white/20 bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-white/60">Ctrl/⌘ K</kbd>
              </div>
              {searchOpen && adminSearch.trim() && <div role="group" className="absolute left-0 right-0 top-[calc(100%+8px)] z-50 overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl" aria-label="Admin page search results">
                {searchResults.length ? searchResults.map((item) => {
                  const Icon = item.icon;
                  return <button key={`${item.to}-${item.label}`} type="button" onClick={() => { navigate(item.to); setAdminSearch(""); setSearchOpen(false); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-slate-700 transition hover:bg-emerald-50 hover:text-primary">
                    <Icon className="h-4 w-4 text-slate-400" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    <span className="text-[10px] text-slate-400">Open</span>
                  </button>;
                }) : <p className="px-3 py-3 text-xs text-slate-500">No admin sections match “{adminSearch}”.</p>}
              </div>}
            </div>
          </div>
            <div className="hidden min-w-0 flex-1 px-6 lg:block">
            <p className="truncate text-sm font-semibold">{currentMenu?.label || "Admin overview"}</p>
            <p className="mt-0.5 text-[11px] text-sky-100/65">E-Cart management</p>
          </div>
          <div className="relative flex items-center gap-2 sm:gap-4">
            <InstallAppButton />
            <button type="button" onClick={toggleDarkMode} aria-label={darkMode ? "Enable light mode" : "Enable dark mode"} className="rounded-xl p-2 text-white/80 hover:bg-white/10 hover:text-white">
              {darkMode ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
            <button type="button" aria-label="Notifications" onClick={() => setNotificationsOpen((open) => !open)} className="relative rounded-xl p-2 text-white/80 hover:bg-white/10 hover:text-white">
              <Bell className="h-5 w-5" />
              {notifications.length > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-400 ring-2 ring-[#12365d]" />}
            </button>
            {notificationsOpen && (
              <div className="absolute right-0 top-12 z-50 w-80 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
                <div className="flex items-center justify-between">
                  <h2 className="font-semibold text-slate-900">Recent orders</h2>
                  <span className="text-xs text-slate-400">{notifications.length}</span>
                </div>
                <div className="mt-3 space-y-3">
                  {notifications.length ? notifications.map((order) => (
                    <NavLink key={order._id} to="/admin/orders" onClick={() => setNotificationsOpen(false)} className="block rounded-xl bg-slate-50 p-3 hover:bg-teal-50">
                      <p className="text-sm font-semibold text-slate-700">#{order.orderNumber}</p>
                      <p className="mt-1 text-xs text-slate-500">{order.customer?.name || "Customer"} · ₹{order.total}</p>
                      <p className="mt-1 text-xs text-primary">{order.status}</p>
                    </NavLink>
                  )) : <p className="text-sm text-slate-500">No recent orders.</p>}
                </div>
              </div>
            )}
            <div className="hidden h-7 w-px bg-white/20 sm:block" />
            <div className="flex items-center gap-2 rounded-full border border-white/15 bg-white/10 py-1 pl-1 pr-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-sky-400 text-sm font-bold text-[#102f52]">{initials}</div>
              <div className="hidden text-left sm:block">
                <p className="text-sm font-semibold">{adminUser.name}</p>
                <p className="text-xs capitalize text-sky-100/65">{adminUser.role}</p>
              </div>
            </div>
          </div>
        </header>
        <main className="min-h-[calc(100vh-5rem)] bg-[#f3f6f9] p-4 sm:p-8">
          {canAccessCurrentRoute ? <Outlet /> : (
            <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-8 text-center">
              <h1 className="text-xl font-bold text-slate-900">Access restricted</h1>
              <p className="mt-2 text-sm text-slate-500">Your account does not have access to this admin menu.</p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};

export default AdminLayout;
