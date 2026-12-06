"use client";

import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import { History } from "lucide-react";

const KEY = "mkc.recentCustomers";
const MAX = 8;

type Recent = { code: number; name: string };

function read(): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v.filter((r) => typeof r?.code === "number" && typeof r?.name === "string").slice(0, MAX) : [];
  } catch {
    return [];
  }
}

// Tiny store so every chip list on the page re-renders when the list changes.
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: Recent[] } = { raw: null, value: [] };
function snapshot(): Recent[] {
  const raw = typeof window === "undefined" ? null : localStorage.getItem(KEY);
  if (raw !== cache.raw) cache = { raw, value: read() };
  return cache.value;
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", fn);
  };
}
const EMPTY: Recent[] = [];

/** Remembers this customer on this device so it shows up under "Recently opened". */
export function TrackRecentCustomer({ code, name }: Recent) {
  useEffect(() => {
    const next = [{ code, name }, ...read().filter((r) => r.code !== code)].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
    listeners.forEach((fn) => fn());
  }, [code, name]);
  return null;
}

export function RecentCustomers({ title = "Recently opened" }: { title?: string }) {
  const recent = useSyncExternalStore(subscribe, snapshot, () => EMPTY);
  if (!recent.length) return null;
  return (
    <section className="no-print mb-4" aria-label={title}>
      <div className="mb-2 flex items-center gap-1.5 text-xs text-ink-3">
        <History size={14} /> {title}
      </div>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {recent.map((r) => (
          <Link
            key={r.code}
            href={`/customers/${r.code}`}
            className="inline-flex h-10 shrink-0 items-center rounded-full border border-rule bg-surface px-4 text-sm font-medium text-ink hover:border-brand md:h-8 md:text-[0.8125rem]"
          >
            {r.name}
          </Link>
        ))}
      </div>
    </section>
  );
}
