import { LoadingBrandBadge } from "@/components/loading-brand-badge";

const bar = "skel-shimmer rounded-md";
const darkBar = "rounded-md bg-white/10 animate-pulse";

export default function UserActivityDossierLoading() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-4">
      <span className="sr-only">Loading user activity dossier</span>
      <LoadingBrandBadge label="Loading user activity & logs" />

      <div className="uact-hero p-5 sm:p-6">
        <div className="uact-rim-beam" aria-hidden />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className={`${darkBar} h-7 w-32 rounded-full`} />
            <div className={`${darkBar} h-7 w-28 rounded-full`} />
          </div>
          <div className="flex items-center gap-2">
            <div className={`${darkBar} h-9 w-28 rounded-lg`} />
            <div className={`${darkBar} h-9 w-20 rounded-lg`} />
          </div>
        </div>

        <div className="mt-4 flex items-center gap-3.5">
          <div className={`${darkBar} size-14 rounded-2xl`} />
          <div>
            <div className={`${darkBar} h-7 w-48`} />
            <div className={`${darkBar} mt-2 h-3.5 w-64`} />
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="uact-kpi-card">
              <div className={`${darkBar} h-3.5 w-24`} />
              <div className={`${darkBar} mt-3 h-7 w-20`} />
              <div className={`${darkBar} mt-2 h-3 w-32`} />
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="uact-intel-card p-4 lg:col-span-7">
          <div className={`${bar} h-5 w-44`} />
          <div className="mt-4 space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className={`${bar} h-12 w-full rounded-xl`} />
            ))}
          </div>
        </div>
        <div className="uact-intel-card p-4 lg:col-span-5">
          <div className={`${bar} h-5 w-40`} />
          <div className="mt-4 space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={`${bar} h-6 w-full`} />
            ))}
          </div>
        </div>
      </div>

      <div className="sys-panel">
        <div className="sys-panel-header">
          <div className={`${bar} h-5 w-56`} />
          <div className={`${bar} h-6 w-24 rounded-full`} />
        </div>
        <div className="divide-y divide-rule">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div className={`${bar} h-4 w-32`} />
              <div className={`${bar} h-5 w-24 rounded-full`} />
              <div className={`${bar} h-4 flex-1`} />
              <div className={`${bar} hidden h-5 w-24 md:block`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
