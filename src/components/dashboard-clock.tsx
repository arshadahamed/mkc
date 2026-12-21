"use client";

import { useSyncExternalStore } from "react";
import { CalendarDays, Clock } from "lucide-react";

let nowSec = Math.floor(Date.now() / 1000);
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!timer) {
    nowSec = Math.floor(Date.now() / 1000);
    timer = setInterval(() => {
      const next = Math.floor(Date.now() / 1000);
      if (next !== nowSec) {
        nowSec = next;
        listeners.forEach((fn) => fn());
      }
    }, 500);
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

const getSnapshot = () => nowSec;
const getServerSnapshot = () => null;

const DATE_FMT = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const TIME_FMT = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
});

export function DashboardClock() {
  const sec = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  if (sec === null) {
    return (
      <div
        data-public
        aria-hidden="true"
        className="dash-clock inline-flex h-[2.25rem] max-w-full items-center justify-center gap-2.5 self-start sm:min-w-[16rem] lg:self-end"
      >
        <span className="h-3 w-28 animate-pulse rounded bg-white/12" />
        <span className="h-3.5 w-px bg-white/15" />
        <span className="h-3 w-20 animate-pulse rounded bg-white/12" />
      </div>
    );
  }

  const d = new Date(sec * 1000);
  const dateLabel = DATE_FMT.format(d);
  const parts = TIME_FMT.formatToParts(d);
  const timeCore = parts
    .filter((p) => p.type !== "dayPeriod" && p.type !== "literal" ? true : p.value.trim() !== "")
    .filter((p) => p.type !== "dayPeriod")
    .map((p) => p.value)
    .join("")
    .trim();
  const period = parts.find((p) => p.type === "dayPeriod")?.value ?? "";

  return (
    <time
      data-public
      dateTime={d.toISOString()}
      className="dash-clock inline-flex max-w-full flex-wrap items-center gap-x-2.5 gap-y-1 self-start lg:self-end"
      title="Current local date and time"
    >
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#d5e7de]">
        <CalendarDays size={13} className="shrink-0 text-[#a9d986]" aria-hidden />
        <span className="tnum whitespace-nowrap">{dateLabel}</span>
      </span>

      <span className="hidden h-3.5 w-px bg-white/16 xs:inline-block" aria-hidden />

      <span className="inline-flex items-center gap-1.5 text-xs">
        <Clock size={13} className="shrink-0 text-[#ffd07a]" aria-hidden />
        <span className="tnum whitespace-nowrap font-mono text-[0.8rem] font-bold tracking-wide text-white">
          {timeCore}
        </span>
        {period && (
          <span className="rounded bg-white/10 px-1 py-0.25 font-mono text-[0.65rem] font-bold uppercase tracking-wider text-[#ffd07a]">
            {period}
          </span>
        )}
      </span>
    </time>
  );
}
