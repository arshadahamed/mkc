import { LoadingBrandBadge } from "@/components/loading-brand-badge";

const bar = "skel-shimmer rounded-md";
const darkBar = "rounded-md bg-white/10 animate-pulse";

export default function DiscountsPrintLoading() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-4">
      <span className="sr-only">Preparing A4 customer discount sheet</span>
      <LoadingBrandBadge label="Preparing A4 print sheet" />

      <div className="a4d-studio-bar p-4">
        <div className="a4d-studio-rim" aria-hidden />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`${darkBar} h-9 w-36 rounded-lg`} />
            <div>
              <div className={`${darkBar} h-3 w-24`} />
              <div className={`${darkBar} mt-1.5 h-4 w-56`} />
            </div>
          </div>
          <div className={`${darkBar} h-9 w-40 rounded-lg`} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2 border-t border-white/10 pt-3">
          <div className={`${darkBar} h-9 w-60 rounded-lg`} />
          <div className={`${darkBar} h-9 w-44 rounded-lg`} />
          <div className={`${darkBar} h-9 w-36 rounded-lg`} />
        </div>
      </div>

      <div className="a4d-desk">
        <div className="a4d-sheet">
          <div className="a4d-top-ribbon" aria-hidden />
          <div className="flex items-start justify-between border-b border-rule pb-4">
            <div className="flex items-center gap-3">
              <div className={`${bar} h-11 w-11 rounded-lg`} />
              <div>
                <div className={`${bar} h-5 w-44`} />
                <div className={`${bar} mt-1.5 h-3 w-64`} />
              </div>
            </div>
            <div className="space-y-1.5 text-right">
              <div className={`${bar} ml-auto h-4 w-40 rounded-full`} />
              <div className={`${bar} ml-auto h-3 w-36`} />
            </div>
          </div>
          <div className="mt-4 grid grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={`${bar} h-16`} />
            ))}
          </div>
          <div className="mt-5 space-y-2.5">
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={i} className={`${bar} h-8 w-full`} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
