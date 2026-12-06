import { LoadingBrandBadge } from "@/components/loading-brand-badge";

const bar = "skel-shimmer rounded-md";

export default function AnalysisLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading sales and margin analysis</span>
      <LoadingBrandBadge label="Crunching sales & margin analysis" />

      {/* Monsoon Slate Intelligence Hero skeleton */}
      <div className="mb-5 rounded-[1.3rem] border border-rule bg-surface p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2">
            <div className={`${bar} h-6 w-56 rounded-full`} />
            <div className={`${bar} h-8 w-36`} />
            <div className={`${bar} h-4 w-[28rem] max-w-full`} />
          </div>
          <div className="flex gap-2">
            <div className={`${bar} h-9 w-28 rounded-xl`} />
            <div className={`${bar} h-9 w-24 rounded-xl`} />
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-2xl border border-rule/80 bg-canvas/70 p-3.5">
              <div className={`${bar} h-3 w-24`} />
              <div className={`${bar} mt-3 h-7 w-28`} />
              <div className={`${bar} mt-2 h-3 w-32 max-w-full`} />
            </div>
          ))}
        </div>
      </div>

      {/* Sticky jump ribbon skeleton */}
      <div className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-rule bg-surface p-2.5">
        {[88, 72, 78, 82, 84, 86, 90, 68, 74].map((w, i) => (
          <div key={i} className={`${bar} h-8 rounded-full`} style={{ width: w }} />
        ))}
      </div>

      {/* Findings deck skeleton */}
      <div className="mb-8 grid gap-3 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-2xl border border-rule bg-surface p-4">
            <div className="flex items-start gap-3">
              <div className={`${bar} size-8 shrink-0 rounded-xl`} />
              <div className="flex-1 space-y-2">
                <div className={`${bar} h-4 w-16 rounded-full`} />
                <div className={`${bar} h-4 w-full`} />
                <div className={`${bar} h-4 w-3/4`} />
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Bento KPI grid */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="rounded-2xl border border-rule bg-surface p-4">
            <div className={`${bar} h-3 w-20`} />
            <div className={`${bar} mt-3 h-7 w-24`} />
            <div className={`${bar} mt-2 h-3 w-16`} />
          </div>
        ))}
      </div>

      {/* Chart pair */}
      <div className="grid gap-4 xl:grid-cols-2">
        {[0, 1].map((c) => (
          <div key={c} className="rounded-2xl border border-rule bg-surface p-4">
            <div className={`${bar} mb-4 h-5 w-44`} />
            <div className={`${bar} h-56 w-full rounded-xl`} />
          </div>
        ))}
      </div>
    </div>
  );
}
