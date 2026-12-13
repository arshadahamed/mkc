import type { Metadata } from "next";
import { adminAllowedHere, requireUser } from "@/lib/auth/session";
import { getDataRange, str, type SearchParams } from "@/lib/queries/common";
import { getDayCloseReport } from "@/lib/queries/day-close";
import { listDayCloses } from "@/lib/day-close-store";
import { getSettings } from "@/lib/store";
import { DayCloseWorkspace } from "@/components/day-close-workspace";

export const metadata: Metadata = { title: "Daily Close & Z-Report" };
export const dynamic = "force-dynamic";

export default async function DayClosePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser("sales");
  const sp = await searchParams;
  const [range, closes, settings] = await Promise.all([getDataRange(), listDayCloses(), getSettings()]);
  const requestedDay = str(sp, "day");
  const targetDay = /^\d{4}-\d{2}-\d{2}$/.test(requestedDay) ? requestedDay : range.last;
  const report = await getDayCloseReport(targetDay, range.last);
  const savedForDay = closes.find((c) => c.date === report.dayIso) ?? null;

  return (
    <DayCloseWorkspace
      key={report.dayIso}
      report={report}
      savedForDay={savedForDay}
      recentCloses={closes}
      companyName={settings.companyName}
      isAdmin={user.role === "admin" && adminAllowedHere(user)}
    />
  );
}
