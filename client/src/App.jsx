import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import { apiUrl } from "./utils/api";

import Navbar from "./components/layout/Navbar";
import Home from "./pages/Home";
import Products from "./pages/Products";
import Account from "./pages/Account";
import Wishlist from "./pages/Wishlist";
import Cart from "./pages/Cart";
import ContactUs from "./pages/ContactUs";
import AdminLayout from "./components/admin/AdminLayout";
import AdminDashboardOverview from "./pages/AdminDashboardOverview";
import AdminSection from "./pages/AdminSection";
import Checkout from "./pages/Checkout";
import Payment from "./pages/Payment";
import CartDrawer from "./components/layout/CartDrawer";
import Offers from "./pages/Offers";
import CustomerOrders from "./pages/CustomerOrders";
import ProductDetails from "./pages/ProductDetails";
import AdminReports from "./pages/AdminReports";
import AdminSalesTransactions from "./pages/AdminSalesTransactions";
import AdminReportModule from "./pages/AdminReportModule";
import AdminDeliveryArea from "./pages/AdminDeliveryArea";
import AdminTestimonials from "./pages/AdminTestimonials";
import AdminHeroSlider from "./pages/AdminHeroSlider";
import AdminStores from "./pages/AdminStores";
import AdminCategories from "./pages/AdminCategories";
import AdminTaxCategories from "./pages/AdminTaxCategories";
import AdminOrderDetails from "./pages/AdminOrderDetails";
import AdminInventory from "./pages/AdminInventory";
import AdminReturns from "./pages/AdminReturns";
import ResetPassword from "./pages/ResetPassword";
import AdminLogin from "./pages/AdminLogin";
import AdminRegister from "./pages/AdminRegister";
import AdminTransactionReturns from "./pages/AdminTransactionReturns";
import AdminStoreSetup from "./pages/AdminStoreSetup";
import AdminDatabaseSetup from "./pages/AdminDatabaseSetup";
import AdminShareStore from "./pages/AdminShareStore";
import AdminTransactionSeries from "./pages/AdminTransactionSeries";
import AdminTransactionDocuments from "./pages/AdminTransactionDocuments";
import AdminSettlementEntry from "./pages/AdminSettlementEntry";
import ErpDashboard from "./pages/ErpDashboard";
import AdminStockTransfers from "./pages/AdminStockTransfers";
import TenantPathEntry from "./components/TenantPathEntry";

const RequireCustomerAuth = ({ children }) => {
  const location = useLocation();
  const [state, setState] = useState("checking");

  useEffect(() => {
    let active = true;
    fetch(apiUrl("/api/auth/me"), { credentials: "include" })
      .then((response) => { if (!response.ok) throw new Error("Unauthenticated"); return response.json(); })
      .then(({ user }) => { if (active) setState(user?.role === "customer" ? "authorized" : "denied"); })
      .catch(() => { if (active) setState("denied"); });
    return () => { active = false; };
  }, []);

  if (state === "checking") return (
    <div className="flex min-h-[55vh] items-center justify-center bg-[#f4f7f4]">
      <div className="rounded-2xl border border-slate-200 bg-white px-8 py-10 text-center shadow-sm">
        <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-primary" />
        <p className="mt-4 text-sm text-gray-500">Checking your account...</p>
      </div>
    </div>
  );
  if (state !== "authorized") return <Navigate to="/customer/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  return children;
};

function App() {
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith("/admin");
  const isAuthRoute = ["/account", "/login", "/register", "/customer/login", "/customer/register", "/reset-password"].includes(location.pathname);

  return (
    <>
      {!isAdminRoute && !isAuthRoute && <Navbar />}
      {!isAdminRoute && !isAuthRoute && <CartDrawer />}

      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/products" element={<Products />} />
        <Route path="/products/:productId" element={<ProductDetails />} />
        <Route path="/account" element={<Account initialMode="login" />} />
        <Route path="/login" element={<Navigate to="/customer/login" replace />} />
        <Route path="/register" element={<Navigate to="/customer/register" replace />} />
        <Route path="/customer/login" element={<Account initialMode="login" />} />
        <Route path="/customer/register" element={<Account initialMode="signup" />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/account/orders" element={<RequireCustomerAuth><CustomerOrders /></RequireCustomerAuth>} />
        <Route path="/wishlist" element={<RequireCustomerAuth><Wishlist /></RequireCustomerAuth>} />
        <Route path="/cart" element={<Cart />} />
        <Route path="/checkout" element={<RequireCustomerAuth><Checkout /></RequireCustomerAuth>} />
        <Route path="/payment" element={<RequireCustomerAuth><Payment /></RequireCustomerAuth>} />
        <Route path="/contact" element={<ContactUs />} />
        <Route path="/offers" element={<Offers />} />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/admin/reset-password" element={<ResetPassword />} />
        <Route path="/admin/register" element={<AdminRegister />} />
        <Route path="/admin/:tenantSlug" element={<TenantPathEntry redirectTo="/admin" />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="erp" element={<ErpDashboard />} />
          <Route path="stock-transfers" element={<AdminStockTransfers />} />
          <Route path="store-setup" element={<AdminStoreSetup />} />
          <Route path="database-setup" element={<AdminDatabaseSetup />} />
          <Route path="subscription-registration" element={<AdminSection section="settings" />} />
          <Route index element={<AdminDashboardOverview />} />
          <Route path="reports" element={<AdminReports />} />
          <Route path="reports/:reportType" element={<AdminReportModule />} />
          <Route path="sales-transactions" element={<AdminSalesTransactions />} />
          <Route path="products" element={<AdminSection section="products" />} />
          <Route path="inventory" element={<AdminInventory />} />
          <Route path="categories" element={<AdminCategories />} />
          <Route path="tax-categories" element={<AdminTaxCategories />} />
          <Route path="users" element={<AdminSection section="users" />} />
          <Route path="customers" element={<AdminSection section="customers" />} />
          <Route path="orders" element={<AdminSection section="orders" />} />
          <Route path="orders/:orderId" element={<AdminOrderDetails />} />
          <Route path="returns" element={<AdminReturns />} />
          <Route path="transaction-returns" element={<Navigate to="/admin/sales-return" replace />} />
          <Route path="sales-return" element={<AdminTransactionReturns type="Sales Return" />} />
          <Route path="replacements" element={<AdminTransactionReturns type="Replacement" />} />
          <Route path="purchase-return" element={<AdminTransactionReturns type="Purchase Return" />} />
          <Route path="pos" element={<AdminSection section="pos" />} />
          <Route path="purchase-entry" element={<AdminSection section="purchase-entry" />} />
          <Route path="purchase-order" element={<AdminTransactionDocuments documentType="Purchase Order" />} />
          <Route path="purchase-challan" element={<AdminTransactionDocuments documentType="Purchase Challan" />} />
          <Route path="sales-order" element={<AdminTransactionDocuments documentType="Sales Order" />} />
          <Route path="sales-challan" element={<AdminTransactionDocuments documentType="Sales Challan" />} />
          <Route path="payment-entry" element={<AdminSettlementEntry documentType="Payment Entry" />} />
          <Route path="receipt-entry" element={<AdminSettlementEntry documentType="Receipt Entry" />} />
          <Route path="vendors" element={<AdminSection section="vendors" />} />
          <Route path="payments" element={<AdminSection section="payments" />} />
          <Route path="store" element={<AdminSection section="store" />} />
          <Route path="store/share" element={<AdminShareStore />} />
          <Route path="stores" element={<AdminStores />} />
          <Route path="testimonials" element={<AdminTestimonials />} />
          <Route path="hero-slider" element={<AdminHeroSlider />} />
          <Route path="store/delivery" element={<AdminDeliveryArea />} />
          <Route path="settings" element={<AdminSection section="settings" />} />
          <Route path="transaction-series" element={<AdminTransactionSeries />} />
          <Route path="offers" element={<AdminSection section="offers" />} />
          <Route path="support" element={<AdminSection section="support" />} />
        </Route>
        <Route path="/:category" element={<Products />} />
      </Routes>
    </>
  );
}

export default App;
