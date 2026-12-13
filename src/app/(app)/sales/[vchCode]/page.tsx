import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { getVoucher } from "@/lib/queries/vouchers";
import { getSettings } from "@/lib/store";
import { VCH } from "@/lib/busy";
import { SalesInvoiceView } from "@/components/sales-invoice-view";

export const metadata: Metadata = { title: "Sales invoice" };

export default async function SalesInvoicePage({ params }: { params: Promise<{ vchCode: string }> }) {
  await requireUser("sales");
  const code = Number((await params).vchCode);
  if (!Number.isInteger(code)) notFound();
  const [v, settings] = await Promise.all([getVoucher(code), getSettings()]);
  if (!v) notFound();
  if (v.header.vchType !== VCH.SALES) redirect(`/vouchers/${code}`);
  return <SalesInvoiceView v={v} backHref="/sales" backLabel="Sales invoices" companyName={settings.companyName} />;
}
