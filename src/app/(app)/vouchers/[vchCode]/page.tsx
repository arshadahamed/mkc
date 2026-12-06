import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { getVoucher } from "@/lib/queries/vouchers";
import { VCH, VOUCHER_TABS } from "@/lib/busy";
import { VoucherView } from "@/components/voucher-view";

export const metadata: Metadata = { title: "Voucher" };

export default async function VoucherPage({ params }: { params: Promise<{ vchCode: string }> }) {
  await requireUser("vouchers");
  const code = Number((await params).vchCode);
  if (!Number.isInteger(code)) notFound();
  const v = await getVoucher(code);
  if (!v) notFound();
  if (v.header.vchType === VCH.SALES) redirect(`/sales/${code}`);
  const tab = VOUCHER_TABS.find((t) => t.type === v.header.vchType);
  return <VoucherView v={v} backHref={tab ? `/vouchers?type=${tab.slug}` : "/vouchers"} backLabel={tab ? tab.label.toLowerCase() : "vouchers"} />;
}
