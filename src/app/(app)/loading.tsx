import { LoadingBrandBadge } from "@/components/loading-brand-badge";

/**
 * Shown immediately while the server prepares a screen so navigation feels instant and never stalls.
 * Uses directional shimmer waves calibrated for both Light and Dark themes.
 */
const bar = "skel-shimmer rounded-md";

export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading</span>
      <LoadingBrandBadge label="Loading screen" />
      <div className="mb-5">
        <div className={`${bar} h-8 w-56`} />
        <div className={`${bar} mt-2 h-4 w-80 max-w-full`} />
      </div>
      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-rule bg-surface p-3 md:px-4">
        <div className={`${bar} h-10 w-full md:h-9 md:w-72`} />
        <div className={`${bar} hidden h-9 w-36 md:block`} />
        <div className={`${bar} hidden h-9 w-36 md:block`} />
        <div className={`${bar} h-10 w-24 md:h-9`} />
      </div>
      <div className="-mx-4 mb-5 grid grid-cols-2 gap-px overflow-hidden border-y border-rule bg-rule sm:mx-0 sm:rounded-xl sm:border lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-surface px-4 py-3.5">
            <div className={`${bar} h-3 w-24`} />
            <div className={`${bar} mt-2.5 h-7 w-32`} />
            <div className={`${bar} mt-2 h-2.5 w-20`} />
          </div>
        ))}
      </div>
      <div className="-mx-4 border-y border-rule bg-surface sm:mx-0 sm:rounded-xl sm:border">
        <div className="flex items-center justify-between border-b border-rule px-4 py-3">
          <div className={`${bar} h-5 w-40`} />
          <div className={`${bar} h-4 w-24`} />
        </div>
        <div className="divide-y divide-rule">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className={`${bar} h-4`} style={{ width: `${38 + ((i * 13) % 36)}%` }} />
              <div className={`${bar} h-4 w-24`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
