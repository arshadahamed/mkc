import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth/session";
import { getBusyDataHealth } from "@/lib/queries/data-health";
import { DataHealthBoard } from "@/components/admin/data-health-board";

export const metadata: Metadata = { title: "BUSY Data Health" };
export const dynamic = "force-dynamic";

export default async function BusyDataHealthPage() {
  await requireAdmin();
  const report = await getBusyDataHealth();
  return <DataHealthBoard report={report} />;
}
