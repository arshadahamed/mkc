"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  BookOpen,
  CalendarRange,
  ChartNoAxesCombined,
  Crown,
  Ellipsis,
  FileStack,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MonitorSmartphone,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  Receipt,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Tags,
  TrendingUp,
  UserRound,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { logoutAction } from "@/lib/auth/actions";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { LottieIcon } from "@/components/lottie/lottie-icon";
import { BrandMark } from "@/components/brand-mark";
import { PrivacyButton } from "@/components/privacy";
import { YearSwitcher } from "@/components/year-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { InstallAppButton } from "@/components/install-app-button";
import { QuickLookupTrigger } from "@/components/quick-lookup-modal";

/** Scrolls by wheel, touch and keyboard without showing a scrollbar in either direction. */
export const NO_SCROLLBAR = "overflow-x-hidden [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden";

/** Static Lucide icons: shown until the animated versions load (and with reduced motion). */
const ICONS = {
  customers: UserRound,
  pricelist: Tags,
  trend: TrendingUp,
  dashboard: LayoutDashboard,
  sales: Receipt,
  wallet: Wallet,
  vouchers: FileStack,
  items: Package,
  accounts: BookOpen,
  reports: Percent,
  users: Users,
  activity: Activity,
  system: Server,
  settings: Settings,
  password: KeyRound,
  devices: MonitorSmartphone,
  analysis: ChartNoAxesCombined,
  history: CalendarRange,
} as const;

export type IconKey = keyof typeof ICONS;

export interface NavItem {
  href: string;
  label: string;
  /** Shorter label for the phone tab bar. */
  short?: string;
  icon: IconKey;
  /** Small count after the label, e.g. devices waiting for approval. */
  badge?: number;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export interface ShellUser {
  displayName: string;
  username: string;
  role: "admin" | "viewer";
  superAdmin?: boolean;
  twoFactor: boolean;
}

function useActive() {
  const pathname = usePathname();
  return (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/"));
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** Replays the icon's drawing when hovered and each time its page becomes the current one. */
function usePlay(active: boolean) {
  const [n, setN] = useState(0);
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    if (active) setN((v) => v + 1);
  }
  return { play: n, replay: () => setN((v) => v + 1) };
}

/* ---------- desktop rail (lg and up) ---------- */

/**
 * Custom interactive vertical scrollbar for the Monsoon Slate sidebar:
 * - Zero React re-renders during scroll/drag (direct GPU transform updates)
 * - Auto-shows only when items overflow; adapts cleanly when collapsed
 * - Supports smooth track click-to-jump, 1:1 pointer thumb dragging, and dynamic top/bottom edge fades
 */
function SidebarScrollArea({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  const pathname = usePathname();
  const viewportId = useId();
  const shellRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{ pointerId: number; startY: number; startScrollTop: number } | null>(null);

  const syncMetrics = useCallback(() => {
    const vp = viewportRef.current;
    const shell = shellRef.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!vp || !shell || !track || !thumb) return;

    const { scrollTop, scrollHeight, clientHeight } = vp;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const hasOverflow = maxScroll > 2;

    shell.dataset.overflow = hasOverflow ? "true" : "false";
    shell.dataset.canUp = hasOverflow && scrollTop > 2 ? "true" : "false";
    shell.dataset.canDown = hasOverflow && scrollTop < maxScroll - 2 ? "true" : "false";

    if (!hasOverflow) {
      thumb.style.height = "0px";
      thumb.style.transform = "translate3d(0, 0, 0)";
      track.setAttribute("aria-valuenow", "0");
      return;
    }

    const trackH = track.clientHeight;
    if (trackH <= 0) return;

    const thumbH = Math.max(36, Math.min(trackH, Math.round((clientHeight / scrollHeight) * trackH)));
    const maxThumbTop = Math.max(1, trackH - thumbH);
    const ratio = maxScroll > 0 ? scrollTop / maxScroll : 0;
    const thumbTop = Math.round(ratio * maxThumbTop);

    thumb.style.height = `${thumbH}px`;
    thumb.style.transform = `translate3d(0, ${thumbTop}px, 0)`;
    track.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  }, []);

  useEffect(() => {
    syncMetrics();
    const raf = window.requestAnimationFrame(syncMetrics);
    const settleTimer = window.setTimeout(syncMetrics, 230);

    const ro = new ResizeObserver(syncMetrics);
    if (viewportRef.current) ro.observe(viewportRef.current);
    if (contentRef.current) ro.observe(contentRef.current);
    window.addEventListener("resize", syncMetrics);

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer);
      ro.disconnect();
      window.removeEventListener("resize", syncMetrics);
    };
  }, [syncMetrics, collapsed]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const active = vp.querySelector<HTMLElement>('[aria-current="page"]');
    if (!active) return;
    const vpRect = vp.getBoundingClientRect();
    const elRect = active.getBoundingClientRect();
    if (elRect.top < vpRect.top + 12 || elRect.bottom > vpRect.bottom - 12) {
      active.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    const raf = window.requestAnimationFrame(syncMetrics);
    return () => window.cancelAnimationFrame(raf);
  }, [pathname, syncMetrics]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const handleScroll = useCallback(() => {
    syncMetrics();
    const shell = shellRef.current;
    if (!shell) return;
    shell.dataset.scrolling = "true";
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      if (shellRef.current) shellRef.current.dataset.scrolling = "false";
    }, 900);
  }, [syncMetrics]);

  const handleTrackPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.target === thumbRef.current) return;
    const vp = viewportRef.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!vp || !track || !thumb) return;
    const maxScroll = Math.max(0, vp.scrollHeight - vp.clientHeight);
    if (maxScroll <= 0) return;

    const rect = track.getBoundingClientRect();
    const thumbH = thumb.offsetHeight || 36;
    const maxThumbTop = Math.max(1, rect.height - thumbH);
    const targetThumbTop = Math.min(maxThumbTop, Math.max(0, e.clientY - rect.top - thumbH / 2));
    vp.scrollTo({ top: (targetThumbTop / maxThumbTop) * maxScroll, behavior: "smooth" });
  }, []);

  const handleThumbPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const vp = viewportRef.current;
    const shell = shellRef.current;
    if (!vp || !shell) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { pointerId: e.pointerId, startY: e.clientY, startScrollTop: vp.scrollTop };
    shell.dataset.dragging = "true";
  }, []);

  const handleThumbPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const vp = viewportRef.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!vp || !track || !thumb) return;

    const maxScroll = Math.max(0, vp.scrollHeight - vp.clientHeight);
    const maxThumbTop = Math.max(1, track.clientHeight - (thumb.offsetHeight || 36));
    const deltaY = e.clientY - drag.startY;
    vp.scrollTop = drag.startScrollTop + deltaY * (maxScroll / maxThumbTop);
  }, []);

  const handleThumbPointerEnd = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    if (shellRef.current) shellRef.current.dataset.dragging = "false";
  }, []);

  return (
    <div
      ref={shellRef}
      data-overflow="false"
      data-can-up="false"
      data-can-down="false"
      data-scrolling="false"
      data-dragging="false"
      data-collapsed={collapsed ? "true" : "false"}
      className="rail-scroll-shell -mx-1"
    >
      <div aria-hidden className="rail-scroll-fade-top" />
      <div
        ref={viewportRef}
        id={viewportId}
        onScroll={handleScroll}
        className={`rail-scroll-viewport py-1 pl-1 ${collapsed ? "pr-2" : "pr-3.5"}`}
      >
        <div ref={contentRef}>{children}</div>
      </div>
      <div aria-hidden className="rail-scroll-fade-bottom" />

      <div
        ref={trackRef}
        role="scrollbar"
        aria-label="Sidebar scroll position"
        aria-controls={viewportId}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={0}
        onPointerDown={handleTrackPointerDown}
        className="rail-scroll-track"
      >
        <div aria-hidden className="rail-scroll-groove" />
        <div
          ref={thumbRef}
          onPointerDown={handleThumbPointerDown}
          onPointerMove={handleThumbPointerMove}
          onPointerUp={handleThumbPointerEnd}
          onPointerCancel={handleThumbPointerEnd}
          className="rail-scroll-thumb"
        />
      </div>
    </div>
  );
}

function RailLink({ item, active, collapsed }: { item: NavItem; active: boolean; collapsed: boolean }) {
  const { play, replay } = usePlay(active);
  const Icon = ICONS[item.icon];
  // Collapsed-menu tooltip, fixed to the viewport so it never widens (or gets clipped by) the scrolling menu.
  const [tip, setTip] = useState<{ top: number; left: number } | null>(null);
  const showTip = (el: HTMLElement) => {
    if (!collapsed) return;
    const r = el.getBoundingClientRect();
    setTip({ top: r.top + r.height / 2, left: r.right + 12 });
  };
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      onMouseEnter={(e) => {
        replay();
        showTip(e.currentTarget);
      }}
      onMouseLeave={() => setTip(null)}
      onFocus={(e) => {
        replay();
        showTip(e.currentTarget);
      }}
      onBlur={() => setTip(null)}
      className={`group relative flex h-10 items-center gap-3 rounded-lg text-[0.8125rem] transition-colors ${collapsed ? "justify-center px-0" : "px-3"} ${
        active ? "bg-white/10 font-semibold text-white" : "text-white/70 hover:bg-white/[0.06] hover:text-white"
      }`}
    >
      {active && <span aria-hidden className="absolute inset-y-2 left-0 w-1 rounded-r bg-coconut" />}
      <LottieIcon
        name={item.icon}
        size={19}
        play={play}
        strokeWidth={active ? 2.25 : 1.75}
        className={active ? "text-coconut" : ""}
        fallback={<Icon size={19} strokeWidth={active ? 2.25 : 1.75} />}
      />
      {!collapsed && <span className="truncate">{item.label}</span>}
      {item.badge ? (
        <span
          aria-label={`${item.badge} waiting`}
          className={`tnum grid h-5 min-w-5 place-items-center rounded-full bg-coconut px-1 text-xs font-bold text-white ${collapsed ? "absolute right-1 top-0.5" : "ml-auto"}`}
        >
          {item.badge}
        </span>
      ) : null}
      {/* Portalled to <body>: the menu's fade mask would otherwise hide anything drawn outside it. */}
      {collapsed &&
        tip &&
        createPortal(
          <span
            role="tooltip"
            style={{ position: "fixed", top: tip.top, left: tip.left, transform: "translateY(-50%)" }}
            className="pointer-events-none z-50 whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-xs font-medium text-white shadow-lg"
          >
            {item.label}
          </span>,
          document.body,
        )}
    </Link>
  );
}

function RailButton({ icon, label, collapsed, href, onClick, tone = "plain", fallback }: {
  icon: "password" | "logout";
  label: string;
  collapsed: boolean;
  href?: string;
  onClick?: () => void;
  tone?: "plain" | "danger";
  fallback: React.ReactNode;
}) {
  const [n, setN] = useState(0);
  const cls = `group relative flex h-9 items-center gap-2.5 rounded-lg text-xs transition-colors ${collapsed ? "w-9 justify-center" : "px-2.5"} ${
    tone === "danger" ? "text-white/70 hover:bg-danger/25 hover:text-white" : "text-white/70 hover:bg-white/[0.06] hover:text-white"
  }`;
  const inner = (
    <>
      <LottieIcon name={icon} size={16} play={n} strokeWidth={1.75} fallback={fallback} />
      {!collapsed && label}
      {collapsed && (
        <span role="tooltip" className="pointer-events-none absolute left-full z-50 ml-3 whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-xs font-medium text-white opacity-0 shadow-lg group-hover:opacity-100">
          {label}
        </span>
      )}
    </>
  );
  return href ? (
    <Link href={href} className={cls} aria-label={collapsed ? label : undefined} onMouseEnter={() => setN((v) => v + 1)}>
      {inner}
    </Link>
  ) : (
    <button type="submit" onClick={onClick} className={cls} aria-label={collapsed ? label : undefined} onMouseEnter={() => setN((v) => v + 1)}>
      {inner}
    </button>
  );
}

/** Matches Tailwind's `lg` breakpoint (64rem / 1024px) so only the visible navbar logo gets #nav-brand-svg. */
function subscribeDesktop(cb: () => void) {
  if (typeof window === "undefined") return () => {};
  const mql = window.matchMedia("(min-width: 1024px)");
  mql.addEventListener("change", cb);
  return () => mql.removeEventListener("change", cb);
}
function getDesktopSnapshot() {
  return typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)").matches : true;
}
function useIsDesktop() {
  return useSyncExternalStore(subscribeDesktop, getDesktopSnapshot, () => true);
}

/** Names and logo from Settings > Branding. */
export interface ShellBrand {
  company: string;
  system: string;
  logo: string | null;
}

export function Rail({ brand, groups, user, collapsed: initiallyCollapsed }: { brand: ShellBrand; groups: NavGroup[]; user: ShellUser; collapsed: boolean }) {
  const company = brand.company;
  const isActive = useActive();
  const isDesktop = useIsDesktop();
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);
  const [toggleN, setToggleN] = useState(0);
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    setToggleN((v) => v + 1);
    // Cookie, not localStorage, so the server renders the right width (no jump on reload).
    document.cookie = `mkc_rail=${next ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
  };

  return (
    <aside
      className={`brand-nav-shell sticky top-0 hidden h-screen shrink-0 flex-col overflow-hidden bg-slate pb-3 pt-4 text-white transition-[width] duration-200 lg:flex ${collapsed ? "w-[76px] px-2.5" : "w-64 px-3"}`}
      aria-label="Side menu"
    >
      {/* Brand */}
      <div className={`mb-5 flex items-center ${collapsed ? "flex-col gap-3" : "justify-between gap-2 px-1"}`}>
        <Link href="/dashboard" className="flex min-w-0 items-center gap-3" aria-label={`${company} home`}>
          <BrandMark logo={brand.logo} size={40} svgId={isDesktop ? "nav-brand-svg" : undefined} navTarget />
          {!collapsed && (
            <span className="min-w-0">
              <span className="block truncate font-display text-[1.05rem] font-bold leading-tight tracking-tight">{company}</span>
              <span className="block truncate text-xs text-white/65">{brand.system ? `${brand.system}, read-only` : "Read-only"}</span>
            </span>
          )}
        </Link>
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? "Expand menu" : "Collapse menu"}
          aria-expanded={!collapsed}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/65 hover:bg-white/10 hover:text-white"
        >
          <LottieIcon
            name={collapsed ? "expand" : "collapse"}
            size={17}
            play={toggleN}
            strokeWidth={1.75}
            fallback={collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          />
        </button>
      </div>

      {/* Navigation */}
      <SidebarScrollArea collapsed={collapsed}>
        {groups.map((g, gi) => (
          <div key={g.label} className={gi ? "mt-5" : ""}>
            {collapsed ? (
              gi > 0 && <div aria-hidden className="mx-3 mb-3 border-t border-white/10" />
            ) : (
              <div className="mb-1.5 px-3 text-xs font-medium text-white/60">{g.label}</div>
            )}
            <nav className="flex flex-col gap-0.5" aria-label={g.label}>
              {g.items.map((item) => (
                <RailLink key={item.href} item={item} active={isActive(item.href)} collapsed={collapsed} />
              ))}
            </nav>
          </div>
        ))}
      </SidebarScrollArea>

      {/* Admin Panel: Install as standalone app */}
      {groups.some((g) => g.label === "Administration") && (
        <InstallAppButton
          variant="rail"
          collapsed={collapsed}
          appName={brand.system ? `${brand.company} ${brand.system}` : brand.company}
        />
      )}

      {/* Account */}
      <div className={`mt-3 rounded-xl bg-white/[0.05] ${collapsed ? "flex flex-col items-center gap-1.5 px-1 py-2" : "p-2.5"}`}>
        <div className={`flex items-center gap-2.5 ${collapsed ? "" : "mb-2"}`}>
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand text-xs font-bold text-white ring-2 ring-white/10" title={collapsed ? `${user.displayName} (${user.username})` : undefined}>
            {initials(user.displayName)}
          </span>
          {!collapsed && (
            <span className="min-w-0 text-xs">
              <span className="block truncate font-semibold text-white">{user.displayName}</span>
              <span className="flex items-center gap-1 text-white/65">
                {isSuperAdmin(user) ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-[#fde68a]">
                    <Crown size={11.5} aria-hidden />
                    Super Admin
                  </span>
                ) : user.role === "admin" ? (
                  "Administrator"
                ) : (
                  "Viewer"
                )}
                {user.twoFactor && (
                  <span className="inline-flex items-center gap-0.5 text-brand-soft" title="Two-step sign-in is on">
                    <ShieldCheck size={12} /> 2-step
                  </span>
                )}
              </span>
            </span>
          )}
        </div>
        <div className={collapsed ? "flex flex-col items-center gap-1" : "grid grid-cols-2 gap-1"}>
          <RailButton icon="password" label="My account" collapsed={collapsed} href="/account" fallback={<KeyRound size={16} />} />
          <form action={logoutAction} className="contents">
            <RailButton icon="logout" label="Sign out" collapsed={collapsed} tone="danger" fallback={<LogOut size={16} />} />
          </form>
        </div>
      </div>
    </aside>
  );
}

/* ---------- desktop header search ---------- */

export function HeaderSearch({
  dataTo,
  copiedAt,
  privacy,
  years,
  canQuickLookup = false,
}: {
  dataTo: string | null;
  /** When the screens read the MySQL copy: when that copy was made ("02 Dec, 14:52"). */
  copiedAt?: string | null;
  privacy: boolean;
  /** Financial years this person may switch between (null: none listed, or not allowed). */
  years: { years: { database: string; label: string }[]; currentLabel: string; selected: string | null } | null;
  canQuickLookup?: boolean;
}) {
  const pathname = usePathname();
  return (
    <header className="brand-nav-shell sticky top-0 z-20 hidden h-14 items-center gap-3 overflow-hidden border-b border-rule bg-canvas/90 px-8 backdrop-blur lg:flex">
      <form action="/search" method="get" role="search" className="relative w-full max-w-md">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
        <input
          key={pathname}
          name="q"
          type="search"
          placeholder="Find a customer, product or bill number"
          aria-label="Search customers, products and bills"
          className="h-9 w-full rounded-md border border-rule bg-surface pl-9 pr-3 text-[0.8125rem] focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand-soft"
        />
      </form>
      {canQuickLookup && <QuickLookupTrigger variant="header" />}
      <span className="ml-auto" />
      {years && <YearSwitcher years={years.years} currentLabel={years.currentLabel} selected={years.selected} />}
      <ThemeToggle variant="pill" />
      <PrivacyButton initial={privacy} variant="header" />
      <span className="whitespace-nowrap rounded-full bg-sunken px-3 py-1 text-xs text-ink-2" title="Date of the latest voucher in the BUSY database">
        {dataTo ? `BUSY data to ${dataTo}` : "BUSY data unavailable"}
      </span>
      {copiedAt && (
        <span className="whitespace-nowrap rounded-full bg-coconut-soft px-3 py-1 text-xs font-medium text-coconut-ink" title={`The screens read the MySQL copy of BUSY made ${copiedAt}. Bills posted in BUSY since then show after the next copy.`}>
          MySQL copy, {copiedAt}
        </span>
      )}
    </header>
  );
}

/* ---------- phone chrome (below lg) ---------- */

export function MobileTopBar({ brand, privacy, canQuickLookup = false }: { brand: ShellBrand; privacy: boolean; canQuickLookup?: boolean }) {
  const isDesktop = useIsDesktop();
  return (
    <div className="brand-nav-shell sticky top-0 z-30 overflow-hidden bg-slate text-white lg:hidden" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <div className="flex h-14 items-center justify-between pl-3 pr-1">
        <Link href="/dashboard" className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight">
          <BrandMark logo={brand.logo} size={34} rounded="rounded-lg" svgId={!isDesktop ? "nav-brand-svg" : undefined} navTarget />
          {brand.company}
        </Link>
        <span className="flex items-center">
          {canQuickLookup && <QuickLookupTrigger variant="mobile" />}
          <ThemeToggle variant="compact" />
          <PrivacyButton initial={privacy} variant="phone" />
          <Link href="/search" aria-label="Search customers, products and bills" className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10">
            <Search size={20} />
          </Link>
        </span>
      </div>
    </div>
  );
}

function TabLink({ t, active }: { t: NavItem; active: boolean }) {
  const { play } = usePlay(active);
  const Icon = ICONS[t.icon];
  return (
    <Link
      href={t.href}
      aria-current={active ? "page" : undefined}
      className={`relative flex h-16 flex-col items-center justify-center gap-1 text-xs ${active ? "font-semibold text-brand-strong" : "text-ink-3"}`}
    >
      {active && <span aria-hidden className="absolute inset-x-5 top-0 h-0.5 rounded-b bg-coconut" />}
      <LottieIcon name={t.icon} size={22} play={play} strokeWidth={active ? 2.25 : 1.75} fallback={<Icon size={22} strokeWidth={active ? 2.25 : 1.75} />} />
      {t.short ?? t.label}
    </Link>
  );
}

export function BottomTabs({ tabs, groups, user, appName }: { tabs: NavItem[]; groups: NavGroup[]; user: ShellUser; appName?: string }) {
  const isActive = useActive();
  const pathname = usePathname();
  // The sheet remembers which page it was opened on, so navigating anywhere closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (v: boolean) => setOpenOn(v ? pathname : null);

  // Keep the page behind the sheet from scrolling.
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  const moreActive = !tabs.some((t) => isActive(t.href)) && pathname !== "/search";

  return (
    <>
      <nav aria-label="Main" className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-surface/95 backdrop-blur lg:hidden">
        <div className="grid" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
          {tabs.map((t) => (
            <TabLink key={t.href} t={t} active={isActive(t.href)} />
          ))}
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={open}
            className={`relative flex h-16 flex-col items-center justify-center gap-1 text-xs ${moreActive ? "font-semibold text-brand-strong" : "text-ink-3"}`}
          >
            {moreActive && <span aria-hidden className="absolute inset-x-5 top-0 h-0.5 rounded-b bg-coconut" />}
            <LottieIcon name="more" size={22} play={open} fallback={<Ellipsis size={22} />} />
            More
          </button>
        </div>
      </nav>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="All screens">
          <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="absolute inset-0 bg-slate/50" />
          <div className="sheet-scroll sheet-up safe-bottom absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-2xl bg-surface shadow-[0_-8px_30px_rgba(23,32,27,0.18)]">
            <div className="sticky top-0 flex items-center justify-between border-b border-rule bg-surface px-4 py-3">
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-brand text-sm font-bold text-white">{initials(user.displayName)}</span>
                <div>
                  <div className="font-semibold">{user.displayName}</div>
                  <div className="text-xs text-ink-3">
                    {user.username},{" "}
                    {isSuperAdmin(user)
                      ? "super administrator"
                      : user.role === "admin"
                        ? "administrator"
                        : "viewer"}
                    {user.twoFactor ? ", two-step on" : ""}
                  </div>
                </div>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-full hover:bg-sunken">
                <X size={20} />
              </button>
            </div>
            {groups.map((g) => (
              <div key={g.label} className="px-2 pt-3">
                <div className="px-3 pb-1 text-xs text-ink-3">{g.label}</div>
                <ul>
                  {g.items.map((item) => {
                    const Icon = ICONS[item.icon];
                    const active = isActive(item.href);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          className={`flex min-h-12 items-center gap-3 rounded-lg px-3 ${active ? "bg-brand-soft font-semibold text-brand-strong" : "text-ink hover:bg-sunken"}`}
                        >
                          <LottieIcon name={item.icon} size={20} autoplay strokeWidth={1.75} className={active ? "" : "text-ink-3"} fallback={<Icon size={20} strokeWidth={1.75} />} />
                          {item.label}
                          {item.badge ? <span className="tnum ml-auto grid h-6 min-w-6 place-items-center rounded-full bg-coconut px-1.5 text-xs font-bold text-white">{item.badge}</span> : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {groups.some((g) => g.label === "Administration") && (
              <div className="mt-3 border-t border-rule px-4 pt-3">
                <InstallAppButton variant="sheet" appName={appName} />
              </div>
            )}
            <div className="mt-3 border-t border-rule px-4 py-3">
              <div className="mb-2 text-xs font-medium text-ink-3">Appearance</div>
              <ThemeToggle variant="labeled" />
            </div>
            <div className="border-t border-rule px-2 py-2">
              <Link href="/account" className="flex min-h-12 items-center gap-3 rounded-lg px-3 hover:bg-sunken">
                <KeyRound size={20} strokeWidth={1.75} className="text-ink-3" />
                Account &amp; security
              </Link>
              <form action={logoutAction}>
                <button type="submit" className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-danger hover:bg-danger-soft">
                  <LogOut size={20} strokeWidth={1.75} />
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
