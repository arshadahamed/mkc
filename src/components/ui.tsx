import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { money } from "@/lib/format";

export { FilterBar } from "./filter-bar";

export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <header className="mb-4 md:mb-5">
      {back && (
        <Link href={back.href} className="no-print -ml-1 mb-1 inline-flex min-h-9 items-center gap-0.5 text-sm text-ink-3 hover:text-ink">
          <ChevronLeft size={16} /> {back.label}
        </Link>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 sm:min-w-[14rem]">
          <h1 className="font-display text-[1.6rem] font-bold leading-tight tracking-tight text-ink md:text-[1.85rem]">{title}</h1>
          {description && <p className="mt-1 max-w-[72ch] text-sm text-ink-3 md:text-[0.9rem]">{description}</p>}
        </div>
        {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/** Content block. On phones it runs edge to edge like a native list; from sm up it's a framed panel. */
export function Panel({ title, aside, children, className = "" }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`-mx-4 min-w-0 border-y border-rule bg-surface sm:mx-0 sm:rounded-xl sm:border ${className}`}>
      {(title || aside) && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-rule px-4 py-3">
          {title && <h2 className="font-display text-base font-semibold text-ink">{title}</h2>}
          {aside && <div className="ml-auto text-xs text-ink-3 sm:text-right">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * Desktop table wrapper: hidden on small screens, where a MobileList shows the same rows.
 * Wide tables pass at="lg" so tablets get the list too instead of a cramped table.
 */
export function DesktopTable({ children, className = "", at = "md" }: { children: ReactNode; className?: string; at?: "md" | "lg" }) {
  return <div className={`print-table hidden overflow-x-auto ${at === "lg" ? "lg:block" : "md:block"} ${className}`}>{children}</div>;
}

export function MobileList({ children, at = "md" }: { children: ReactNode; at?: "md" | "lg" }) {
  return <ul className={`print-hide divide-y divide-rule ${at === "lg" ? "lg:hidden" : "md:hidden"}`}>{children}</ul>;
}

/** "#" heading of a table's row-number column. */
export function NoHead({ rowSpan }: { rowSpan?: number }) {
  return (
    <th scope="col" rowSpan={rowSpan} className="row-no">
      #
    </th>
  );
}

/** Row number, 1-based and already counting the rows on earlier pages. Pass nothing for an empty cell (totals rows). */
export function NoCell({ n }: { n?: number }) {
  return <td className="row-no">{n ?? ""}</td>;
}

/**
 * One phone list row. The whole row is the link. Title and subtitle on the left,
 * the figure that matters on the right, and an optional line of small details underneath.
 */
export function MobileRow({
  href,
  title,
  subtitle,
  value,
  valueNote,
  meta,
  badge,
}: {
  href?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  value?: ReactNode;
  valueNote?: ReactNode;
  meta?: ReactNode;
  badge?: ReactNode;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-medium leading-snug text-ink">{title}</div>
          {subtitle && <div className="mt-0.5 text-[0.8125rem] text-ink-3">{subtitle}</div>}
        </div>
        {(value !== undefined || badge) && (
          <div className="shrink-0 text-right">
            {badge}
            {value !== undefined && <div className="tnum text-base font-semibold leading-snug text-ink">{value}</div>}
            {valueNote && <div className="text-xs text-ink-3">{valueNote}</div>}
          </div>
        )}
      </div>
      {meta && <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-3">{meta}</div>}
    </>
  );
  return (
    <li>
      {href ? (
        <Link href={href} className="flex items-center gap-2 px-4 py-3 active:bg-sunken">
          <div className="min-w-0 flex-1">{body}</div>
          <ChevronRight size={16} className="shrink-0 text-ink-3/60" aria-hidden />
        </Link>
      ) : (
        <div className="px-4 py-3">{body}</div>
      )}
    </li>
  );
}

/** Small "label value" pair for MobileRow meta lines. */
export function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span>
      {label} <span className="tnum font-medium text-ink-2">{children}</span>
    </span>
  );
}

/** Signed money: negative numbers in red. */
export function Money({ value, signed = false }: { value: unknown; signed?: boolean }) {
  const n = Number(value ?? 0);
  return <span className={signed && n < -0.004 ? "text-danger" : undefined}>{money(n)}</span>;
}

/** BUSY balance: Dr (negative, owed to the shop) in coconut, Cr (positive) in teal. */
export function DrCr({ value }: { value: unknown }) {
  const n = Number(value ?? 0);
  if (Math.abs(n) < 0.005) return <span className="text-ink-3">0.00</span>;
  return (
    <span className="tnum">
      {money(Math.abs(n))} <span className={`text-xs font-semibold ${n < 0 ? "text-coconut-ink" : "text-credit"}`}>{n < 0 ? "Dr" : "Cr"}</span>
    </span>
  );
}

const TONES = {
  green: "bg-brand-soft text-brand-strong",
  amber: "bg-coconut-soft text-coconut-ink",
  red: "bg-danger-soft text-danger",
  teal: "bg-credit-soft text-credit",
  grey: "bg-sunken text-ink-2",
} as const;

export function Tag({ tone = "grey", children, size = "sm" }: { tone?: keyof typeof TONES; children: ReactNode; size?: "sm" | "lg" }) {
  const s = size === "lg" ? "px-2 py-0.5 text-sm" : "px-1.5 py-0.5 text-xs";
  return <span className={`tnum inline-flex items-center rounded-md font-semibold ${s} ${TONES[tone]}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-12 text-center text-ink-3">{children}</div>;
}

export function Notice({ tone = "amber", children }: { tone?: "amber" | "red" | "green"; children: ReactNode }) {
  const cls =
    tone === "red" ? "border-danger/30 bg-danger-soft text-danger" : tone === "green" ? "border-brand/30 bg-brand-soft text-brand-strong" : "border-coconut/40 bg-coconut-soft text-coconut-ink";
  return <div className={`rounded-lg border px-3 py-2 text-sm ${cls}`}>{children}</div>;
}

export { Pagination, pageWindow } from "./pagination";

/** Button-styled link. With an icon, the text label hides on phones and becomes the accessible name. */
export function ButtonLink({
  href,
  children,
  icon,
  variant = "plain",
  prefetch,
}: {
  href: string;
  children: ReactNode;
  icon?: ReactNode;
  variant?: "plain" | "primary";
  prefetch?: boolean;
}) {
  const cls = variant === "primary" ? "bg-brand text-white hover:bg-brand-strong border-brand" : "bg-surface text-ink-2 hover:border-brand border-rule";
  const label = typeof children === "string" ? children : undefined;
  return (
    <Link
      prefetch={prefetch}
      href={href}
      aria-label={icon ? label : undefined}
      title={icon ? label : undefined}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-[0.8125rem] font-medium md:min-h-9 md:rounded-md md:py-1.5 ${cls}`}
    >
      {icon}
      {icon ? <span className="hidden sm:inline">{children}</span> : children}
    </Link>
  );
}

export function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-xs font-medium text-ink-3 ${className}`}>
      {label}
      {children}
    </label>
  );
}

/**
 * A name in a list row: a link when allowed, cut short with "…" when long, and a touch area at least 24px tall
 * (WCAG 2.5.8) that doesn't move anything around it.
 */
export function RowLink({ href, children, className = "" }: { href?: string | null; children: ReactNode; className?: string }) {
  return href ? (
    <Link href={href} className={`-my-1.5 block truncate py-1.5 hover:underline ${className}`}>
      {children}
    </Link>
  ) : (
    <span className={`block truncate ${className}`}>{children}</span>
  );
}

export function Check({ name, value = "1", defaultChecked, children }: { name: string; value?: string; defaultChecked?: boolean; children: ReactNode }) {
  return (
    <label className="flex min-h-11 items-center gap-2.5 text-sm text-ink-2 md:min-h-6 md:text-[0.8125rem]">
      <input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} className="h-5 w-5 shrink-0 accent-brand md:h-4 md:w-4" />
      {children}
    </label>
  );
}

export function SubmitButton({ children }: { children: ReactNode }) {
  return (
    <button type="submit" className="h-11 rounded-lg bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-strong md:h-9 md:rounded-md md:px-4 md:text-[0.8125rem]">
      {children}
    </button>
  );
}

export function DateFields({ from, to, min, max }: { from: string; to: string; min: string; max: string }) {
  return (
    <div className="grid grid-cols-1 gap-3 xs:grid-cols-2 md:flex">
      <Field label="From">
        <input className="field-input" type="date" name="from" defaultValue={from} min={min} max={max} />
      </Field>
      <Field label="To">
        <input className="field-input" type="date" name="to" defaultValue={to} min={min} max={max} />
      </Field>
    </div>
  );
}

/** A strip of key figures: two per row on phones, all in one row on wide screens. */
export function Figures({ children, cols = 4, className = "" }: { children: ReactNode; cols?: 3 | 4 | 5 | 6; className?: string }) {
  const lg = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5", 6: "lg:grid-cols-6" }[cols];
  return (
    <section className={`-mx-4 grid grid-cols-2 gap-px overflow-hidden border-y border-rule bg-rule sm:mx-0 sm:rounded-xl sm:border md:grid-cols-3 ${lg} ${className}`}>
      {children}
    </section>
  );
}

export function Figure({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: "danger" | "owed" | "credit" }) {
  const color = tone === "danger" ? "text-danger" : tone === "owed" ? "text-coconut-ink" : tone === "credit" ? "text-credit" : "text-ink";
  return (
    <div className="min-w-0 bg-surface px-4 py-3">
      <div className="text-xs text-ink-3">{label}</div>
      <div data-sensitive className={`mt-0.5 truncate font-display text-lg font-semibold md:text-xl ${color}`}>{value}</div>
      {note && <div data-sensitive className="mt-0.5 text-xs text-ink-3">{note}</div>}
    </div>
  );
}
