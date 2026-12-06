import { LoadingBrandBadge } from "@/components/loading-brand-badge";

const bar = "skel-shimmer rounded-md";
const darkBar = "rounded-md bg-white/10 animate-pulse";

export default function AccountsLoading() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-4">
      <span className="sr-only">Loading accounts and ledgers</span>
      <LoadingBrandBadge label="Loading accounts & ledgers" />

      {/* Monsoon Slate Double-Entry Hero Skeleton */}
      <div className="acc-hero p-5 sm:p-6">
        <div className="acc-rim-beam" aria-hidden />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className={`${darkBar} h-6 w-28 rounded-full`} />
            <div className={`${darkBar} h-6 w-40 rounded-full`} />
          </div>
          <div className="flex items-center gap-2">
            <div className={`${darkBar} h-9 w-24 rounded-lg`} />
            <div className={`${darkBar} h-9 w-20 rounded-lg`} />
          </div>
        </div>
        <div className="mt-4">
          <div className={`${darkBar} h-8 w-56`} />
          <div className={`${darkBar} mt-2 h-4 w-96 max-w-full`} />
        </div>
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="acc-hero-tile">
              <div className={`${darkBar} h-3.5 w-24`} />
              <div className={`${darkBar} mt-3 h-7 w-36`} />
              <div className={`${darkBar} mt-2 h-3 w-32`} />
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3">
          <div className={`${darkBar} h-3 w-40`} />
          <div className={`${darkBar} mt-2.5 h-2.5 w-full rounded-full`} />
        </div>
      </div>

      {/* Book & Balance Side Command Bar */}
      <div className="acc-command-bar space-y-3 p-3 sm:px-4">
        <div className="flex flex-wrap gap-2">
          {[92, 88, 108, 104, 96].map((w, i) => (
            <div key={i} className={`${bar} h-8 rounded-full`} style={{ width: w }} />
          ))}
        </div>
        <div className="flex flex-wrap gap-2 border-t border-rule/80 pt-2.5">
          {[90, 82, 82, 84, 78].map((w, i) => (
            <div key={i} className={`${bar} h-7 rounded-lg`} style={{ width: w }} />
          ))}
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-rule bg-surface p-3 md:px-4">
        <div className={`${bar} h-10 w-full md:h-9 md:w-64`} />
        <div className={`${bar} hidden h-9 w-36 md:block`} />
        <div className={`${bar} hidden h-9 w-36 md:block`} />
        <div className={`${bar} h-10 w-24 md:h-9`} />
      </div>

      {/* Sculpted Directory Ledger */}
      <div className="acc-ledger-card -mx-4 sm:mx-0">
        <div className="acc-ledger-head">
          <div className="flex items-center gap-2.5">
            <div className={`${bar} h-8 w-8 rounded-lg`} />
            <div>
              <div className={`${bar} h-4 w-36`} />
              <div className={`${bar} mt-1.5 h-3 w-44`} />
            </div>
          </div>
          <div className={`${bar} h-6 w-32 rounded-full`} />
        </div>
        <div className="divide-y divide-rule">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className={`${bar} h-8 w-8 rounded-lg`} />
                <div className={`${bar} h-4`} style={{ width: `${30 + ((i * 9) % 34)}%` }} />
              </div>
              <div className={`${bar} h-6 w-28 rounded-lg`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
