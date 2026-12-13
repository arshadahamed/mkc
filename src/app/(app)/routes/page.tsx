import type { Metadata } from "next";
import { adminAllowedHere, requireUser } from "@/lib/auth/session";
import { num, type SearchParams } from "@/lib/queries/common";
import { listCustomersForRouting } from "@/lib/queries/customers";
import { DEFAULT_SHOP_LOCATION, getLocationsData, listDeliveryRoutes } from "@/lib/routes-store";
import { listDispatches } from "@/lib/dispatch-store";
import { getSettings } from "@/lib/store";
import { localDay } from "@/lib/format";
import { RoutesWorkspace } from "@/components/routes-workspace";

export const metadata: Metadata = { title: "Delivery Routes & Maps" };

export default async function RoutesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser("customers");
  const isAdmin = user.role === "admin" && adminAllowedHere(user);
  const sp = await searchParams;
  const preAdd = num(sp, "add", 0);

  const [locData, routes, dispatches, customers, settings] = await Promise.all([
    getLocationsData(),
    listDeliveryRoutes(),
    listDispatches(),
    listCustomersForRouting().catch(() => []),
    getSettings(),
  ]);

  const shop =
    !locData.shop.updatedAt && settings.companyName
      ? {
          ...locData.shop,
          name: `${settings.companyName} (Our Shop)`,
          address: settings.business.address || DEFAULT_SHOP_LOCATION.address,
        }
      : locData.shop;

  return (
    <RoutesWorkspace
      key={preAdd > 0 ? `add-${preAdd}` : "default"}
      initialShop={shop}
      initialLocations={locData.customers}
      initialRoutes={routes}
      initialDispatches={dispatches}
      companyName={settings.companyName}
      todayIso={localDay()}
      customers={customers}
      isAdmin={isAdmin}
      preAddPartyCode={preAdd > 0 ? preAdd : null}
    />
  );
}
