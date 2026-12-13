import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { FileSpreadsheet, Tag } from "lucide-react";
import { canAccess, requireUser } from "@/lib/auth/session";
import { num, type SearchParams } from "@/lib/queries/common";
import { listCustomersForRouting } from "@/lib/queries/customers";
import { listQuotes } from "@/lib/quotes-store";
import { getSettings } from "@/lib/store";
import { localDay } from "@/lib/format";
import { ButtonLink, PageHeader } from "@/components/ui";
import { QuoteBuilder } from "@/components/quote-builder";

export const metadata: Metadata = { title: "Quotations & order builder" };

export default async function QuotesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  if (!canAccess(user, "pricelist") && !canAccess(user, "customers") && !canAccess(user, "sales")) {
    redirect("/no-access");
  }

  const sp = await searchParams;
  const initialParty = Math.max(0, Math.floor(num(sp, "party", 0)));

  const [customers, quotes, settings] = await Promise.all([
    canAccess(user, "customers") ? listCustomersForRouting() : Promise.resolve([]),
    listQuotes(),
    getSettings(),
  ]);

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Bilingual Quotations & Order Cart"
          description="Search BUSY products in English or සිංහල, auto-apply a customer's last BUSY discount, check live stock, print A4 pro-forma quotes, or send via WhatsApp."
          actions={
            <>
              <ButtonLink href="/price-list" icon={<Tag size={16} />}>
                Price list
              </ButtonLink>
              <ButtonLink href="/items" icon={<FileSpreadsheet size={16} />}>
                Items &amp; stock
              </ButtonLink>
            </>
          }
        />
      </div>

      <QuoteBuilder
        companyName={settings.companyName}
        shopPhone={settings.business.phone || ""}
        shopAddress={settings.business.address || ""}
        todayIso={localDay()}
        initialPartyCode={initialParty}
        customers={customers.map((c) => ({
          code: c.code,
          name: c.name,
          town: c.town,
          mobile: c.mobile,
          balance: c.balance,
        }))}
        initialQuotes={quotes}
        priceListNote={settings.business.priceListNote || ""}
      />
    </>
  );
}
