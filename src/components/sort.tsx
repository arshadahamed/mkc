import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { hrefWith } from "@/lib/url";
import type { SearchParams } from "@/lib/queries/common";
import type { SortDir } from "@/lib/sort";
import { Field } from "./ui";
import { InfoTip } from "./tip";

/**
 * A table header you can click to sort by that column; clicking again reverses the order.
 * Keeps the page's other filters, goes back to page 1.
 */
export function SortHeader({
  label,
  k,
  sort,
  base,
  sp,
  dir = "asc",
  className = "",
  tip,
}: {
  label: ReactNode;
  k: string;
  sort: { key: string; dir: SortDir };
  base: string;
  sp: SearchParams;
  /** Direction when this column is first clicked (numbers and dates usually start high-to-low). */
  dir?: SortDir;
  className?: string;
  /** Explains the column: an (i) next to the heading with a tooltip. */
  tip?: ReactNode;
}) {
  const active = sort.key === k;
  const next: SortDir = active ? (sort.dir === "asc" ? "desc" : "asc") : dir;
  const Icon = active ? (sort.dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  const right = className.includes("num");
  return (
    <th className={className} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <span className={`inline-flex items-center gap-1 ${right ? "flex-row-reverse" : ""}`}>
        <Link
          href={hrefWith(base, sp, { sort: k, dir: next, page: null })}
          scroll={false}
          className={`group inline-flex items-center gap-1 whitespace-nowrap hover:text-ink ${right ? "flex-row-reverse" : ""} ${active ? "text-ink" : ""}`}
          title={`Sort by ${typeof label === "string" ? label.toLowerCase() : "this column"}`}
        >
          {label}
          <Icon size={13} aria-hidden className={active ? "text-brand" : "text-ink-3/40 group-hover:text-ink-3"} />
        </Link>
        {tip && <InfoTip text={tip} label={`About ${typeof label === "string" ? label.toLowerCase() : "this column"}`} />}
      </span>
    </th>
  );
}

/**
 * "Sort by" menu for the filter bar: the way to sort on phones, where tables become lists.
 * Each choice is "key:dir".
 */
export function SortSelect({ choices, sort, label = "Sort by" }: { choices: [key: string, dir: SortDir, label: string][]; sort: { key: string; dir: SortDir }; label?: string }) {
  const current = `${sort.key}:${sort.dir}`;
  const known = choices.some(([k, d]) => `${k}:${d}` === current);
  return (
    <Field label={label}>
      <select name="sort" defaultValue={current} className="field-input">
        {!known && <option value={current}>Current order</option>}
        {choices.map(([k, d, l]) => (
          <option key={`${k}:${d}`} value={`${k}:${d}`}>
            {l}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Two number inputs for a range filter, e.g. bill amount from / to. */
export function RangeFields({ label, minName, maxName, min, max, placeholderMin = "Any", placeholderMax = "Any" }: {
  label: string;
  minName: string;
  maxName: string;
  min: number | null;
  max: number | null;
  placeholderMin?: string;
  placeholderMax?: string;
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-xs font-medium text-ink-3">{label}</legend>
      <div className="grid grid-cols-2 gap-2 md:flex">
        <input name={minName} type="number" inputMode="decimal" step="any" defaultValue={min ?? ""} placeholder={placeholderMin} aria-label={`${label} from`} className="field-input md:w-28" />
        <input name={maxName} type="number" inputMode="decimal" step="any" defaultValue={max ?? ""} placeholder={placeholderMax} aria-label={`${label} to`} className="field-input md:w-28" />
      </div>
    </fieldset>
  );
}
