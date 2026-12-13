import type { Metadata } from "next";
import { canAccess, requireUser } from "@/lib/auth/session";
import { str, type SearchParams } from "@/lib/queries/common";
import { getCollectionsData } from "@/lib/queries/collections";
import { getChequeTracker, getCollectionsCrm } from "@/lib/collections-store";
import { getSettings } from "@/lib/store";
import { localDay } from "@/lib/format";
import { CollectionsWorkspace } from "@/components/collections-workspace";

export const metadata: Metadata = { title: "Collections & Cheques" };
export const dynamic = "force-dynamic";

export default async function CollectionsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser("customers");
  const sp = await searchParams;
  const initialTab = str(sp, "tab") === "cheques" ? "cheques" : "queue";

  const [bundle, crm, cheques, settings] = await Promise.all([
    getCollectionsData(),
    getCollectionsCrm(),
    getChequeTracker(),
    getSettings(),
  ]);

  return (
    <CollectionsWorkspace
      bundle={bundle}
      initialFollowUps={crm.followUps}
      initialPhones={crm.phoneOverrides}
      initialChequeRecords={cheques.records}
      companyName={settings.companyName}
      shopPhone={settings.business.phone}
      overdueAlertDays={settings.thresholds.overdueAlertDays}
      creditExposureLimit={settings.thresholds.creditExposureLimit}
      initialTab={initialTab}
      todayIso={localDay()}
      canAccounts={canAccess(user, "accounts")}
    />
  );
}
