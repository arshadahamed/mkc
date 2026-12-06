import { LoadingBrandBadge } from "@/components/loading-brand-badge";

const bar = "skel-shimmer rounded-md";

export default function ItemsLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading items and stock</span>
      <LoadingBrandBadge label="Loading items & stock" />
      <div className="mb-4">
        <div className={`${bar} h-8 w-44`} />
        <div className={`${bar} mt-2 h-4 w-84 max-w-full`} />
      </div>
      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-rule bg-surface p-3 md:px-4">
        <div className={`${bar} h-10 w-full md:h-9 md:w-72`} />
        <div className={`${bar} hidden h-9 w-32 md:block`} />
        <div className={`${bar} hidden h-9 w-36 md:block`} />
        <div className={`${bar} h-10 w-24 md:h-9`} />
      </div>
      <div className="-mx-4 border-y border-rule bg-surface sm:mx-0 sm:rounded-xl sm:border">
        <div className="divide-y divide-rule">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className={`${bar} h-4`} style={{ width: `${36 + ((i * 15) % 34)}%` }} />
                <div className={`${bar} h-3 w-28`} />
              </div>
              <div className="flex items-center gap-4">
                <div className={`${bar} hidden h-4 w-20 sm:block`} />
                <div className={`${bar} h-5 w-20`} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
