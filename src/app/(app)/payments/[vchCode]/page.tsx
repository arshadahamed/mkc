import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { getVoucher } from "@/lib/queries/vouchers";
import { VCH } from "@/lib/busy";
import { VoucherView } from "@/components/voucher-view";

export const metadata: Metadata = { title: "Payment / Receipt" };

export default async function PaymentVoucherPage({ params }: { params: Promise<{ vchCode: string }> }) {
  await requireUser("vouchers");
  const code = Number((await params).vchCode);
  if (!Number.isInteger(code)) notFound();
  const v = await getVoucher(code);
  if (!v) notFound();
  if (v.header.vchType !== VCH.RECEIPT && v.header.vchType !== VCH.PAYMENT) {
    redirect(v.header.vchType === VCH.SALES ? `/sales/${code}` : `/vouchers/${code}`);
  }
  return <VoucherView v={v} backHref="/payments" backLabel="payments & receipts" />;
}
