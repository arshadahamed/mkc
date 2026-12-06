import { LoadingBrandBadge } from "@/components/loading-brand-badge";

const bar = "skel-shimmer rounded-md";
const darkBar = "rounded-md bg-white/10 animate-pulse";

export default function SalesLoading() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-4">
      <span className="sr-only">Loading sales invoices</span>
      <LoadingBrandBadge label="Loading sales invoices" />

      {/* Monsoon Slate Register Hero Skeleton */}
      <div className="sls-hero p-5 sm:p-6">
        <div className="sls-rim-beam" aria-hidden />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className={`${darkBar} h-6 w-28 rounded-full`} />
            <div className={`${darkBar} h-6 w-36 rounded-full`} />
          </div>
          <div className="flex items-center gap-2">
            <div className={`${darkBar} h-9 w-24 rounded-lg`} />
            <div className={`${darkBar} h-9 w-20 rounded-lg`} />
          </div>
        </div>

        <div className="mt-4">
          <div className={`${darkBar} h-8 w-52`} />
          <div className={`${darkBar} mt-2 h-4 w-96 max-w-full`} />
        </div>

        {/* 4 Frosted KPI Tiles */}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="sls-hero-tile">
              <div className={`${darkBar} h-3.5 w-24`} />
              <div className={`${darkBar} mt-3 h-7 w-36`} />
              <div className={`${darkBar} mt-2 h-3 w-32`} />
            </div>
          ))}
        </div>

        {/* Payment Mix Track */}
        <div className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3">
          <div className={`${darkBar} h-3 w-24`} />
          <div className={`${darkBar} mt-2.5 h-2.5 w-full rounded-full`} />
          <div className="mt-2.5 flex flex-wrap gap-3">
            {[84, 76, 82, 92].map((w, i) => (
              <div key={i} className={`${darkBar} h-4 rounded-full`} style={{ width: w }} />
            ))}
          </div>
        </div>
      </div>

      {/* Period picker strip */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-rule bg-surface p-3 md:px-4">
        {[72, 64, 84, 78, 92].map((w, i) => (
          <div key={i} className={`${bar} h-8 rounded-full`} style={{ width: w }} />
        ))}
        <div className={`${bar} ml-auto hidden h-8 w-56 md:block`} />
      </div>

      {/* Quick-filter command bar */}
      <div className="sls-command-bar p-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          {[96, 84, 82, 90, 108].map((w, i) => (
            <div key={i} className={`${bar} h-8 rounded-full`} style={{ width: w }} />
          ))}
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-rule bg-surface p-3 md:px-4">
        <div className={`${bar} h-10 w-full md:h-9 md:w-64`} />
        <div className={`${bar} hidden h-9 w-36 md:block`} />
        <div className={`${bar} hidden h-9 w-36 md:block`} />
        <div className={`${bar} hidden h-9 w-32 md:block`} />
        <div className={`${bar} h-10 w-24 md:h-9`} />
      </div>

      {/* Sculpted Invoice Ledger */}
      <div className="sls-ledger-card -mx-4 sm:mx-0">
        <div className="sls-ledger-head">
          <div className="flex items-center gap-2.5">
            <div className={`${bar} h-8 w-8 rounded-lg`} />
            <div>
              <div className={`${bar} h-4 w-32`} />
              <div className={`${bar} mt-1.5 h-3 w-44`} />
            </div>
          </div>
          <div className={`${bar} h-6 w-36 rounded-full`} />
        </div>
        <div className="divide-y divide-rule">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className={`${bar} hidden h-3.5 w-16 lg:block`} />
                <div className={`${bar} h-6 w-20 rounded-md`} />
                <div className={`${bar} h-7 w-7 rounded-lg`} />
                <div className={`${bar} h-4`} style={{ width: `${28 + ((i * 11) % 34)}%` }} />
              </div>
              <div className="flex flex-col items-end gap-1.5">
                <div className={`${bar} h-4 w-24`} />
                <div className={`${bar} h-1 w-16 rounded-full`} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
