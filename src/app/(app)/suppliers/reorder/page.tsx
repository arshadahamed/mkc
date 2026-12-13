import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import { canAccess, requireUser } from "@/lib/auth/session";
import { num, type SearchParams } from "@/lib/queries/common";
import { getReorderPlan } from "@/lib/queries/suppliers";
import { listPurchaseOrders, listSupplierContacts } from "@/lib/procurement-store";
import { getSettings } from "@/lib/store";
import { localDay } from "@/lib/format";
import { ButtonLink, PageHeader } from "@/components/ui";
import { ReorderPoBuilder } from "@/components/reorder-po-builder";

export const metadata: Metadata = { title: "Auto-reorder & purchase orders" };

export default async function SupplierReorderPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  if (!canAccess(user, "vouchers") && !canAccess(user, "items") && !canAccess(user, "accounts")) {
    redirect("/no-access");
  }

  const sp = await searchParams;
  const initialSupplier = Math.max(0, Math.floor(num(sp, "supplier", 0)));

  const [plan, contacts, orders, settings] = await Promise.all([
    getReorderPlan(),
    listSupplierContacts(),
    listPurchaseOrders(),
    getSettings(),
  ]);

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          back={{ href: "/suppliers", label: "Suppliers & payables" }}
          title="Auto-Reorder Engine & Purchase Orders"
          description="Calculates 30d/90d sales velocity and days of stock cover from BUSY, flags negative and critical SKUs, and builds printable or WhatsApp Purchase Orders."
          actions={
            <ButtonLink href="/suppliers" icon={<Building2 size={16} />}>
              Suppliers &amp; Payables
            </ButtonLink>
          }
        />
      </div>

      <ReorderPoBuilder
        companyName={settings.companyName}
        shopPhone={settings.business.phone || ""}
        shopAddress={settings.business.address || ""}
        todayIso={localDay()}
        plan={plan}
        initialSupplierCode={initialSupplier}
        contacts={contacts}
        initialOrders={orders}
      />
    </>
  );
}
