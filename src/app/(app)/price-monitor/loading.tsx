import { LoadingBrandBadge } from "@/components/loading-brand-badge";

const bar = "skel-shimmer rounded-md";

export default function PriceMonitorLoading() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-5">
      <span className="sr-only">Loading Price monitor</span>
      <LoadingBrandBadge label="Loading price monitor" />
      <div className="h-44 rounded-2xl border border-slate-2/50 bg-slate p-6">
        <div className="h-5 w-48 rounded-full bg-white/15" />
        <div className="mt-3 h-7 w-64 rounded-md bg-white/20" />
        <div className="mt-2 h-4 w-96 max-w-full rounded-md bg-white/10" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-xl border border-rule bg-surface p-4">
            <div className={`${bar} h-3 w-28`} />
            <div className={`${bar} mt-2.5 h-7 w-24`} />
            <div className={`${bar} mt-2 h-3 w-32`} />
          </div>
        ))}
      </div>
      <div className="-mx-4 border-y border-rule bg-surface sm:mx-0 sm:rounded-xl sm:border">
        <div className="flex items-center justify-between border-b border-rule px-4 py-3">
          <div className={`${bar} h-5 w-48`} />
          <div className={`${bar} h-4 w-24`} />
        </div>
        <div className="divide-y divide-rule">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div className={`${bar} h-4`} style={{ width: `${42 + ((i * 11) % 34)}%` }} />
              <div className={`${bar} h-4 w-28`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
