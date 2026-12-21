"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { hrefWith } from "@/lib/url";
import type { SearchParams } from "@/lib/queries/common";

export const CUSTOMER_PAGE_SIZES = {
  "10": 10,
  "25": 25,
  "50": 50,
  "100": 100,
  all: 5000,
} as const;

export type CustomerPageSizeKey = keyof typeof CUSTOMER_PAGE_SIZES;

export function parseCustomerPageSize(raw: string): { key: CustomerPageSizeKey; size: number } {
  const k = (raw in CUSTOMER_PAGE_SIZES ? raw : "10") as CustomerPageSizeKey;
  return { key: k, size: CUSTOMER_PAGE_SIZES[k] };
}

/**
 * Compact rows-per-page combo box that updates the table's URL page-size param immediately
 * (resetting that table back to page 1 without scrolling the viewport).
 */
export function PerPageSelect({
  base,
  sp,
  perParam,
  pageParam,
  value,
  defaultValue = "10",
  unit = "rows",
  ariaLabel,
}: {
  base: string;
  sp: SearchParams;
  perParam: string;
  pageParam: string;
  value: CustomerPageSizeKey;
  defaultValue?: CustomerPageSizeKey;
  unit?: string;
  ariaLabel?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <label
      data-public
      className="no-print inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-ink-3"
    >
      <span>Show</span>
      <select
        value={value}
        disabled={pending}
        aria-label={ariaLabel ?? `${unit} per page`}
        onChange={(e) => {
          const next = e.target.value as CustomerPageSizeKey;
          const url = hrefWith(base, sp, {
            [perParam]: next === defaultValue ? null : next,
            [pageParam]: null,
          });
          startTransition(() => {
            router.replace(url, { scroll: false });
          });
        }}
        className="tnum h-8 cursor-pointer rounded-lg border border-rule bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:border-brand focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft disabled:opacity-60"
      >
        <option value="10">10 {unit}</option>
        <option value="25">25 {unit}</option>
        <option value="50">50 {unit}</option>
        <option value="100">100 {unit}</option>
        <option value="all">All {unit}</option>
      </select>
    </label>
  );
}
