import { LoadingBrandBadge } from "@/components/loading-brand-badge";

const bar = "skel-shimmer rounded-md";

export default function CustomerDiscountsLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading customer discounts</span>
      <LoadingBrandBadge label="Loading customer discounts" />

      {/* Monsoon Slate Hero skeleton */}
      <div className="mb-5 rounded-[1.25rem] border border-rule bg-surface p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2">
            <div className={`${bar} h-6 w-52 rounded-full`} />
            <div className={`${bar} h-8 w-64`} />
            <div className={`${bar} h-4 w-96 max-w-full`} />
          </div>
          <div className="flex gap-2">
            <div className={`${bar} h-9 w-32 rounded-xl`} />
            <div className={`${bar} h-9 w-28 rounded-xl`} />
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-2xl border border-rule/80 bg-canvas/70 p-3.5">
              <div className={`${bar} h-3 w-24`} />
              <div className={`${bar} mt-3 h-7 w-28`} />
              <div className={`${bar} mt-2 h-3 w-36 max-w-full`} />
            </div>
          ))}
        </div>
      </div>

      {/* Period + quick lens */}
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-rule bg-surface p-3 md:px-4">
        {[88, 76, 94, 86, 78, 96].map((w, i) => (
          <div key={i} className={`${bar} h-8 rounded-full`} style={{ width: w }} />
        ))}
      </div>

      {/* Ledger skeleton */}
      <div className="-mx-4 border-y border-rule bg-surface sm:mx-0 sm:rounded-[1.15rem] sm:border">
        <div className="flex items-center justify-between border-b border-rule px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className={`${bar} size-9 rounded-xl`} />
            <div className="space-y-1.5">
              <div className={`${bar} h-4 w-56`} />
              <div className={`${bar} h-3 w-36`} />
            </div>
          </div>
          <div className="flex gap-2">
            <div className={`${bar} h-9 w-24 rounded-lg`} />
            <div className={`${bar} h-9 w-20 rounded-lg`} />
          </div>
        </div>
        <div className="divide-y divide-rule">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-5 py-3.5">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className={`${bar} size-6 rounded-md`} />
                <div className={`${bar} h-4`} style={{ width: `${32 + ((i * 13) % 34)}%` }} />
              </div>
              <div className="flex items-center gap-3">
                <div className={`${bar} h-6 w-16 rounded-md`} />
                <div className={`${bar} h-6 w-20 rounded-md`} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
