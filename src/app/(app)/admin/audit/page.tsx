import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth/session";
import { getBusyAuditReport } from "@/lib/queries/busy-audit";
import { BusyAuditConsole } from "@/components/admin/busy-audit-console";

export const metadata: Metadata = { title: "BUSY POS Audit & Watchdog" };
export const dynamic = "force-dynamic";

export default async function BusyAuditPage() {
  await requireAdmin();
  const report = await getBusyAuditReport();
  return <BusyAuditConsole report={report} />;
}
