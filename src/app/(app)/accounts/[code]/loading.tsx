import { LoadingBrandBadge } from "@/components/loading-brand-badge";

const bar = "skel-shimmer rounded-md";
const darkBar = "rounded-md bg-white/10 animate-pulse";

export default function LedgerDetailLoading() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-5">
      <span className="sr-only">Loading account ledger</span>
      <LoadingBrandBadge label="Loading account ledger" />

      <div className="acc-hero p-5 sm:p-6">
        <div className="acc-rim-beam" aria-hidden />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className={`${darkBar} h-8 w-36 rounded-full`} />
            <div className={`${darkBar} h-6 w-28 rounded-full`} />
          </div>
          <div className={`${darkBar} h-9 w-28 rounded-lg`} />
        </div>
        <div className="mt-4">
          <div className={`${darkBar} h-8 w-64 max-w-full`} />
          <div className={`${darkBar} mt-2 h-4 w-80 max-w-full`} />
        </div>
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="acc-hero-tile">
              <div className={`${darkBar} h-3.5 w-24`} />
              <div className={`${darkBar} mt-3 h-6 w-28`} />
              <div className={`${darkBar} mt-2 h-3 w-24`} />
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="acc-ledger-card -mx-4 sm:mx-0 xl:col-span-2">
          <div className="acc-ledger-head">
            <div className={`${bar} h-5 w-36`} />
            <div className={`${bar} h-5 w-28 rounded-full`} />
          </div>
          <div className="divide-y divide-rule">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex flex-1 items-center gap-3">
                  <div className={`${bar} h-4 w-20`} />
                  <div className={`${bar} h-5 w-20 rounded-md`} />
                  <div className={`${bar} h-4`} style={{ width: `${26 + ((i * 11) % 32)}%` }} />
                </div>
                <div className={`${bar} h-6 w-24 rounded-md`} />
              </div>
            ))}
          </div>
        </div>
        <div className="acc-ledger-card -mx-4 sm:mx-0">
          <div className="acc-ledger-head">
            <div className={`${bar} h-5 w-28`} />
            <div className={`${bar} h-5 w-20 rounded-md`} />
          </div>
          <div className="space-y-3 p-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={`${bar} h-10 w-full`} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
