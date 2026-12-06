"use client";

import { useRouter } from "next/navigation";

/** Jump straight to another customer's card without going back to the list. */
export function CustomerSwitcher({ current, customers }: { current: number; customers: { code: number; name: string }[] }) {
  const router = useRouter();
  return (
    <label className="no-print flex items-center gap-2 text-xs text-ink-3">
      Switch to
      <select
        className="field-input max-w-60"
        value={current}
        onChange={(e) => router.push(`/customers/${e.target.value}`)}
        aria-label="Switch to another customer"
      >
        {customers.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}
