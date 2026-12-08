import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { StoreContext } from "./storeContext";
import { getTenantId } from "../utils/tenant";
const API_URL = import.meta.env.VITE_API_URL || "";
const themes = {
  teal: ["#00796b", "#00695c"],
  blue: ["#2563eb", "#1d4ed8"],
  emerald: ["#059669", "#047857"],
  amber: ["#d97706", "#b45309"],
};

export const StoreProvider = ({ children }) => {
  const [store, setStore] = useState({ businessType: "pharmacy", heroSlidesConfigured: false, name: "E-Cart", tagline: "Your Health, Our Priority", theme: "teal", logo: "", deliveryFee: 49, freeDeliveryAbove: 999 });
  const location = useLocation();

  const loadStore = () => {
    fetch(`${API_URL}/api/catalog/store?updated=${Date.now()}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((result) => {
        if (!result.data) return;
        setStore({
          ...result.data,
          deliveryFee: Number(result.data.deliveryFee ?? 49),
          freeDeliveryAbove: Number(result.data.freeDeliveryAbove ?? 999),
        });
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (location.pathname === "/admin/register" && !getTenantId()) return undefined;
    loadStore();
    window.addEventListener("store-settings-updated", loadStore);
    return () => window.removeEventListener("store-settings-updated", loadStore);
  }, [location.pathname]);

  useEffect(() => {
    const [primary, dark] = themes[store.theme] || themes.teal;
    document.documentElement.style.setProperty("--color-primary", primary);
    document.documentElement.style.setProperty("--color-primary-dark", dark);
  }, [store.theme]);

  useEffect(() => {
    document.title = ["/admin/register", "/admin/store-setup", "/admin/database-setup"].includes(location.pathname)
      ? "E-Cart"
      : store.name || "E-Cart";
  }, [location.pathname, store.name]);

  const value = { ...store, logoUrl: store.logo ? `${API_URL}${store.logo}` : "", refreshStore: loadStore };
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
};
