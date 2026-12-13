import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { BookOpen, PackagePlus } from "lucide-react";
import { canAccess, requireUser } from "@/lib/auth/session";
import { getSuppliersHub } from "@/lib/queries/suppliers";
import { listSupplierContacts } from "@/lib/procurement-store";
import { ButtonLink, PageHeader } from "@/components/ui";
import { SuppliersWorkspace } from "@/components/suppliers-workspace";

export const metadata: Metadata = { title: "Suppliers & payables" };

export default async function SuppliersPage() {
  const user = await requireUser();
  if (!canAccess(user, "vouchers") && !canAccess(user, "items") && !canAccess(user, "accounts")) {
    redirect("/no-access");
  }

  const [bundle, contacts] = await Promise.all([getSuppliersHub(), listSupplierContacts()]);

  return (
    <>
      <PageHeader
        title="Suppliers & Payables Hub"
        description="Track Sundry Creditors from BUSY, upcoming supplier bill due dates (Tran3), sales rep contacts, and low-stock items by supplier."
        actions={
          <>
            <ButtonLink href="/suppliers/reorder" variant="primary" icon={<PackagePlus size={16} />}>
              Auto-Reorder PO Engine
            </ButtonLink>
            {canAccess(user, "accounts") && (
              <ButtonLink href="/accounts?grp=117" icon={<BookOpen size={16} />}>
                Creditors ledger
              </ButtonLink>
            )}
          </>
        }
      />

      <SuppliersWorkspace bundle={bundle} initialContacts={contacts} />
    </>
  );
}
