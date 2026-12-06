import type { MetadataRoute } from "next";
import { getBrand } from "@/lib/branding";

export const dynamic = "force-dynamic";

/**
 * Dynamic Web App Manifest so Chrome, Edge, Android, and iOS can install MKC Back Office
 * as a native standalone desktop/mobile app carrying the company name from Settings > Branding.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const brand = await getBrand();
  return {
    id: "/",
    name: brand.full,
    short_name: brand.company,
    description: brand.tagline || "Customers, prices, sales, stock and ledgers from the BUSY company database.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    display_override: ["window-controls-overlay", "standalone"],
    orientation: "any",
    background_color: "#0b1416",
    theme_color: "#1c2a2e",
    categories: ["business", "finance", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Dashboard", short_name: "Dashboard", url: "/dashboard", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Sales invoices", short_name: "Sales", url: "/sales", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Customers", short_name: "Customers", url: "/customers", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Admin Settings", short_name: "Settings", url: "/admin/settings", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
