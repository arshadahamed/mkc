"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  Banknote,
  BookOpen,
  Building2,
  Calculator,
  CalendarRange,
  ChartNoAxesCombined,
  Crown,
  FileSpreadsheet,
  FileStack,
  HeartPulse,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  Lock,
  LogOut,
  MonitorSmartphone,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  Receipt,
  Route,
  Search,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Tags,
  TrendingUp,
  UserRound,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { logoutAction } from "@/lib/auth/actions";
import { lockSessionAction } from "@/lib/auth/quick-pin-actions";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { LottieIcon } from "@/components/lottie/lottie-icon";
import { BrandMark } from "@/components/brand-mark";
import { PrivacyButton } from "@/components/privacy";
import { YearSwitcher } from "@/components/year-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { InstallAppButton } from "@/components/install-app-button";
import { QuickLookupTrigger } from "@/components/quick-lookup-modal";
import { AiCopilotTrigger } from "@/components/ai-copilot-drawer";
import { NotificationCenterTrigger } from "@/components/notification-center";

/** Scrolls by wheel, touch and keyboard without showing a scrollbar in either direction. */
export const NO_SCROLLBAR = "overflow-x-hidden [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden";

/** Static Lucide icons: shown until the animated versions load (and with reduced motion). */
const ICONS = {
  customers: UserRound,
  collections: Banknote,
  routes: Route,
  pricelist: Tags,
  quotes: FileSpreadsheet,
  trend: TrendingUp,
  dashboard: LayoutDashboard,
  sales: Receipt,
  closeday: Calculator,
  wallet: Wallet,
  suppliers: Building2,
  vouchers: FileStack,
  items: Package,
  accounts: BookOpen,
  reports: Percent,
  users: Users,
  activity: Activity,
  audit: ShieldAlert,
  health: HeartPulse,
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
  hasQuickPin?: boolean;
  baseAuthLevel?: "full" | "quick";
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
  icon?: "password" | "logout";
  label: string;
  collapsed: boolean;
  href?: string;
  onClick?: () => void;
  tone?: "plain" | "danger" | "amber";
  fallback: React.ReactNode;
}) {
  const [n, setN] = useState(0);
  const cls = `group relative flex h-9 items-center gap-2 rounded-lg text-xs transition-colors ${collapsed ? "w-9 justify-center" : "justify-center px-2"} ${
    tone === "danger"
      ? "text-white/70 hover:bg-danger/25 hover:text-white"
      : tone === "amber"
        ? "text-[#fde68a]/90 hover:bg-white/[0.1] hover:text-[#fde68a]"
        : "text-white/70 hover:bg-white/[0.06] hover:text-white"
  }`;
  const inner = (
    <>
      {icon ? <LottieIcon name={icon} size={16} play={n} strokeWidth={1.75} fallback={fallback} /> : fallback}
      {!collapsed && <span className="truncate">{label}</span>}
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
    document.cookie = `mkc_rail=${next ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax${window.location.protocol === "https:" ? "; secure" : ""}`;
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
        <div
          className={
            collapsed
              ? "flex flex-col items-center gap-1"
              : user.hasQuickPin
                ? "grid grid-cols-3 gap-1"
                : "grid grid-cols-2 gap-1"
          }
        >
          <RailButton icon="password" label={user.hasQuickPin ? "Account" : "My account"} collapsed={collapsed} href="/account" fallback={<KeyRound size={16} />} />
          {user.hasQuickPin && (
            <form action={lockSessionAction} className="contents">
              <RailButton label="Lock" collapsed={collapsed} tone="amber" fallback={<Lock size={15} />} />
            </form>
          )}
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
  canAskAi = false,
  notificationCount = 0,
}: {
  dataTo: string | null;
  /** When the screens read the MySQL copy: when that copy was made ("02 Dec, 14:52"). */
  copiedAt?: string | null;
  privacy: boolean;
  /** Financial years this person may switch between (null: none listed, or not allowed). */
  years: { years: { database: string; label: string }[]; currentLabel: string; selected: string | null } | null;
  canQuickLookup?: boolean;
  canAskAi?: boolean;
  notificationCount?: number;
}) {
  const pathname = usePathname();
  return (
    <header className="brand-nav-shell sticky top-0 z-20 hidden h-14 items-center gap-2 overflow-hidden border-b border-rule bg-canvas/90 px-4 backdrop-blur lg:flex xl:gap-3 xl:px-6 2xl:px-8">
      <form action="/search" method="get" role="search" className="relative min-w-[10rem] max-w-md flex-1">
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
      {canAskAi && <AiCopilotTrigger variant="header" />}
      <div className="ml-auto flex shrink-0 items-center gap-2 xl:gap-2.5">
        {years && <YearSwitcher years={years.years} currentLabel={years.currentLabel} selected={years.selected} />}
        <ThemeToggle variant="pill" />
        <NotificationCenterTrigger variant="header" initialCount={notificationCount} />
        <PrivacyButton initial={privacy} variant="header" />
        <span className="hidden whitespace-nowrap rounded-full bg-sunken px-3 py-1 text-xs text-ink-2 xl:inline-flex" title="Date of the latest voucher in the BUSY database">
          {dataTo ? `BUSY data to ${dataTo}` : "BUSY data unavailable"}
        </span>
        {copiedAt && (
          <span className="hidden whitespace-nowrap rounded-full bg-coconut-soft px-3 py-1 text-xs font-medium text-coconut-ink 2xl:inline-flex" title={`The screens read the MySQL copy of BUSY made ${copiedAt}. Bills posted in BUSY since then show after the next copy.`}>
            MySQL copy, {copiedAt}
          </span>
        )}
      </div>
    </header>
  );
}

/* ---------- phone chrome (below lg) ---------- */

export function MobileTopBar({
  brand,
  dataTo,
  privacy,
  canQuickLookup = false,
  canAskAi = false,
  notificationCount = 0,
}: {
  brand: ShellBrand;
  dataTo?: string | null;
  privacy: boolean;
  canQuickLookup?: boolean;
  canAskAi?: boolean;
  notificationCount?: number;
}) {
  const isDesktop = useIsDesktop();
  return (
    <header
      className="brand-nav-shell sticky top-0 z-30 overflow-hidden border-b border-white/10 bg-gradient-to-b from-slate to-[#152226] text-white shadow-[0_6px_22px_-10px_rgba(0,0,0,0.5)] dark:from-[#0c171a] dark:to-[#0f1d21] lg:hidden"
      style={{ paddingTop: "env(safe-area-inset-top)" }}
    >
      {/* Subtle emerald top edge sheen */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#6be2a3]/45 to-transparent" />
      <div className="flex h-14 items-center justify-between gap-2 pl-3 pr-2.5">
        <Link href="/dashboard" className="group flex min-w-0 flex-1 items-center gap-2.5 active:opacity-85">
          <BrandMark logo={brand.logo} size={34} rounded="rounded-xl" svgId={!isDesktop ? "nav-brand-svg" : undefined} navTarget />
          <span className="min-w-0">
            <span className="block truncate font-display text-[0.98rem] font-bold leading-tight tracking-tight text-white">{brand.company}</span>
            <span className="mt-0.5 flex items-center gap-1.5 text-[0.66rem] leading-none text-white/60">
              {dataTo ? (
                <>
                  <span className="size-1.5 shrink-0 rounded-full bg-[#6be2a3]" aria-hidden />
                  <span className="truncate">Data to {dataTo}</span>
                </>
              ) : (
                <span className="truncate">{brand.system || "Back Office"}</span>
              )}
            </span>
          </span>
        </Link>
        <div className="flex shrink-0 items-center gap-1.5">
          {canQuickLookup && <QuickLookupTrigger variant="mobile" />}
          {canAskAi && <AiCopilotTrigger variant="mobile" />}
          <NotificationCenterTrigger variant="mobile" initialCount={notificationCount} />
          <ThemeToggle variant="compact" />
          <PrivacyButton initial={privacy} variant="phone" />
          <Link
            href="/search"
            aria-label="Search customers, products and bills"
            className="grid h-10 w-10 place-items-center rounded-xl border border-white/12 bg-white/[0.08] text-white/90 transition-all hover:bg-white/15 active:scale-95"
          >
            <Search size={18} strokeWidth={2} aria-hidden />
          </Link>
        </div>
      </div>
    </header>
  );
}

function TabLink({ t, active }: { t: NavItem; active: boolean }) {
  const { play } = usePlay(active);
  const Icon = ICONS[t.icon];
  return (
    <Link
      href={t.href}
      aria-current={active ? "page" : undefined}
      className="group relative flex min-h-[3.625rem] min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-0.5 py-1.5 transition-transform duration-150 active:scale-95"
    >
      <span
        className={`relative grid h-7 w-12 place-items-center rounded-full transition-all duration-200 ${
          active
            ? "bg-brand-soft text-brand-strong shadow-[0_2px_10px_-2px_rgba(31,107,71,0.35)] ring-1 ring-brand/20 dark:bg-[#1f734a]/30 dark:text-[#6be2a3] dark:ring-[#6be2a3]/25"
            : "text-ink-3 group-hover:bg-sunken/80 group-hover:text-ink-2"
        }`}
      >
        <LottieIcon
          name={t.icon}
          size={20}
          play={play}
          strokeWidth={active ? 2.25 : 1.75}
          fallback={<Icon size={20} strokeWidth={active ? 2.25 : 1.75} />}
        />
      </span>
      <span
        className={`max-w-full truncate text-[0.66rem] leading-none tracking-[-0.01em] transition-colors ${
          active ? "font-semibold text-brand-strong dark:text-[#6be2a3]" : "font-medium text-ink-3"
        }`}
      >
        {t.short ?? t.label}
      </span>
      {active && <span aria-hidden className="absolute bottom-1 h-0.5 w-4 rounded-full bg-coconut" />}
    </Link>
  );
}

export function BottomTabs({
  tabs,
  groups,
  user,
  appName,
  dataTo,
  copiedAt,
  years,
}: {
  tabs: NavItem[];
  groups: NavGroup[];
  user: ShellUser;
  appName?: string;
  dataTo?: string | null;
  copiedAt?: string | null;
  years?: { years: { database: string; label: string }[]; currentLabel: string; selected: string | null } | null;
}) {
  const isActive = useActive();
  const pathname = usePathname();
  // The sheet remembers which page it was opened on, so navigating anywhere closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (v: boolean) => setOpenOn(v ? pathname : null);

  // Keep the page behind the sheet from scrolling, and allow Escape to close cleanly.
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    if (!open) return () => { document.body.style.overflow = ""; };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenOn(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const moreActive = open || (!tabs.some((t) => isActive(t.href)) && pathname !== "/search");
  const pendingBadges = groups.reduce((sum, g) => sum + g.items.reduce((s, item) => s + (item.badge ?? 0), 0), 0);

  return (
    <>
      {/* Floating frosted-glass mobile dock */}
      <nav
        aria-label="Main"
        className="no-print pointer-events-none fixed inset-x-0 bottom-0 z-30 px-2.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        <div
          className="pointer-events-auto mx-auto grid max-w-lg items-center rounded-[1.35rem] border border-rule/90 bg-surface/92 px-1 py-1 shadow-[0_12px_32px_-8px_rgba(23,32,27,0.22),0_2px_6px_-1px_rgba(23,32,27,0.08)] backdrop-blur-xl dark:border-white/12 dark:bg-[#0e1b1f]/92 dark:shadow-[0_16px_40px_-8px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.08)]"
          style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}
        >
          {tabs.map((t) => (
            <TabLink key={t.href} t={t} active={isActive(t.href)} />
          ))}
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-haspopup="dialog"
            aria-expanded={open}
            className="group relative flex min-h-[3.625rem] min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-0.5 py-1.5 transition-transform duration-150 active:scale-95"
          >
            <span
              className={`relative grid h-7 w-12 place-items-center rounded-full transition-all duration-200 ${
                moreActive
                  ? "bg-brand-soft text-brand-strong shadow-[0_2px_10px_-2px_rgba(31,107,71,0.35)] ring-1 ring-brand/20 dark:bg-[#1f734a]/30 dark:text-[#6be2a3] dark:ring-[#6be2a3]/25"
                  : "text-ink-3 group-hover:bg-sunken/80 group-hover:text-ink-2"
              }`}
            >
              <LayoutGrid size={19} strokeWidth={moreActive ? 2.25 : 1.75} aria-hidden />
              {pendingBadges > 0 && (
                <span
                  aria-label={`${pendingBadges} pending`}
                  className="tnum absolute -right-0.5 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-coconut px-1 text-[0.6rem] font-bold leading-none text-white ring-2 ring-surface dark:ring-[#0e1b1f]"
                >
                  {pendingBadges > 9 ? "9+" : pendingBadges}
                </span>
              )}
            </span>
            <span
              className={`max-w-full truncate text-[0.66rem] leading-none tracking-[-0.01em] transition-colors ${
                moreActive ? "font-semibold text-brand-strong dark:text-[#6be2a3]" : "font-medium text-ink-3"
              }`}
            >
              More
            </span>
            {moreActive && <span aria-hidden className="absolute bottom-1 h-0.5 w-4 rounded-full bg-coconut" />}
          </button>
        </div>
      </nav>

      {/* Redesigned Mobile App Launcher Drawer */}
      {open && (
        <div className="no-print fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="All screens">
          <button
            type="button"
            aria-label="Close"
            onClick={() => setOpen(false)}
            className="sheet-fade absolute inset-0 bg-slate/60 backdrop-blur-[3px]"
          />
          <div className="sheet-scroll sheet-up safe-bottom absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto rounded-t-[1.75rem] border-t border-rule/80 bg-surface shadow-[0_-16px_48px_rgba(10,20,18,0.36)] dark:border-white/10 dark:bg-[#101d20]">
            {/* Sticky Sheet Header with Grabber + Profile + Quick Search */}
            <div className="sticky top-0 z-10 border-b border-rule/85 bg-surface/95 px-4 pb-3 pt-2.5 backdrop-blur-md dark:bg-[#101d20]/95">
              <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-ink-3/25" />

              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand font-display text-sm font-bold text-white shadow-xs ring-2 ring-brand-soft">
                    {initials(user.displayName)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-[0.95rem] font-bold leading-tight text-ink">{user.displayName}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[0.72rem] text-ink-3">
                      <span className="truncate font-mono">@{user.username}</span>
                      <span aria-hidden className="opacity-45">·</span>
                      {isSuperAdmin(user) ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-coconut-ink">
                          <Crown size={11} aria-hidden />
                          Super Admin
                        </span>
                      ) : (
                        <span className="font-medium text-ink-2">{user.role === "admin" ? "Administrator" : "Viewer"}</span>
                      )}
                      {user.twoFactor && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-brand-soft px-1.5 py-0.25 text-[0.65rem] font-semibold text-brand-strong">
                          <ShieldCheck size={10} aria-hidden />
                          2-step
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close menu"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-rule bg-canvas text-ink-2 transition-colors hover:border-brand/40 hover:text-ink active:scale-95"
                >
                  <X size={18} aria-hidden />
                </button>
              </div>

              {/* Quick search shortcut + live data / FY status row */}
              <div className="mt-3 flex flex-col gap-2">
                <Link
                  href="/search"
                  className="flex h-10 items-center gap-2.5 rounded-xl border border-rule bg-canvas px-3 text-xs font-medium text-ink-3 transition-colors hover:border-brand/50 hover:text-ink"
                >
                  <Search size={15} className="shrink-0 text-ink-3" aria-hidden />
                  <span className="truncate">Find a customer, product or bill number…</span>
                </Link>

                {(dataTo || copiedAt || years) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {years && <YearSwitcher years={years.years} currentLabel={years.currentLabel} selected={years.selected} />}
                    {dataTo && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-sunken/70 px-2.5 py-1 text-[0.7rem] font-medium text-ink-2">
                        <span className="size-1.5 rounded-full bg-brand" aria-hidden />
                        BUSY data to {dataTo}
                      </span>
                    )}
                    {copiedAt && (
                      <span className="inline-flex items-center rounded-full bg-coconut-soft px-2.5 py-1 text-[0.7rem] font-medium text-coconut-ink">
                        MySQL copy, {copiedAt}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 2-Column Tactile Module Tile Grid */}
            <div className="space-y-4 px-4 py-4">
              {groups.map((g) => (
                <section key={g.label} aria-label={g.label}>
                  <div className="mb-2 flex items-center justify-between px-0.5">
                    <h2 className="text-[0.6875rem] font-semibold uppercase tracking-[0.09em] text-ink-3">{g.label}</h2>
                    <span className="tnum text-[0.68rem] text-ink-3/70">{g.items.length}</span>
                  </div>
                  <ul className="grid grid-cols-2 gap-2">
                    {g.items.map((item) => {
                      const Icon = ICONS[item.icon];
                      const active = isActive(item.href);
                      return (
                        <li key={item.href}>
                          <Link
                            href={item.href}
                            aria-current={active ? "page" : undefined}
                            className={`group relative flex min-h-[3.35rem] items-center gap-2.5 rounded-2xl border p-2.5 transition-all active:scale-[0.98] ${
                              active
                                ? "border-brand/35 bg-brand-soft/70 text-brand-strong shadow-2xs dark:border-[#6be2a3]/30 dark:bg-brand/20 dark:text-[#6be2a3]"
                                : "border-rule/80 bg-canvas/65 text-ink hover:border-brand/35 hover:bg-surface dark:bg-white/[0.03] dark:hover:bg-white/[0.06]"
                            }`}
                          >
                            <span
                              className={`grid size-9 shrink-0 place-items-center rounded-xl transition-colors ${
                                active
                                  ? "bg-brand text-white shadow-xs"
                                  : "bg-surface text-ink-2 shadow-2xs ring-1 ring-rule/70 group-hover:text-brand-strong dark:bg-white/[0.06] dark:ring-white/10"
                              }`}
                            >
                              <LottieIcon
                                name={item.icon}
                                size={18}
                                autoplay
                                strokeWidth={active ? 2.1 : 1.75}
                                fallback={<Icon size={18} strokeWidth={active ? 2.1 : 1.75} />}
                              />
                            </span>
                            <span className="min-w-0 flex-1 text-[0.78rem] font-semibold leading-tight">
                              <span className="line-clamp-2">{item.label}</span>
                            </span>
                            {item.badge ? (
                              <span className="tnum absolute right-2 top-2 grid h-5 min-w-5 place-items-center rounded-full bg-coconut px-1 text-[0.65rem] font-bold text-white shadow-xs">
                                {item.badge}
                              </span>
                            ) : null}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>

            {/* Install App Card (Admins) */}
            {groups.some((g) => g.label === "Administration") && (
              <div className="border-t border-rule/80 px-4 py-3">
                <InstallAppButton variant="sheet" appName={appName} />
              </div>
            )}

            {/* Theme + Account & Sign Out Footer */}
            <div className="space-y-3 border-t border-rule/80 bg-canvas/55 px-4 py-3.5 dark:bg-black/20">
              <div>
                <div className="mb-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.09em] text-ink-3">Appearance</div>
                <ThemeToggle variant="labeled" />
              </div>
              <div className={`grid gap-2 pt-0.5 ${user.hasQuickPin ? "grid-cols-3" : "grid-cols-2"}`}>
                <Link
                  href="/account"
                  className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-rule bg-surface px-2.5 text-xs font-semibold text-ink transition-colors hover:border-brand/50 hover:text-brand-strong active:scale-[0.98]"
                >
                  <KeyRound size={15} strokeWidth={2} className="shrink-0 text-ink-3" aria-hidden />
                  <span className="truncate">{user.hasQuickPin ? "Account" : "My account"}</span>
                </Link>
                {user.hasQuickPin && (
                  <form action={lockSessionAction} className="contents">
                    <button
                      type="submit"
                      title="Lock screen (keeps Quick PIN active on this device)"
                      className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-coconut/40 bg-coconut-soft/65 px-2.5 text-xs font-semibold text-coconut-ink transition-colors hover:bg-coconut-soft active:scale-[0.98]"
                    >
                      <Lock size={15} strokeWidth={2} className="shrink-0" aria-hidden />
                      <span className="truncate">Lock</span>
                    </button>
                  </form>
                )}
                <form action={logoutAction} className="contents">
                  <button
                    type="submit"
                    title={user.hasQuickPin ? "Sign out (also turns off Quick PIN on this device)" : "Sign out"}
                    className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-danger/25 bg-danger-soft/65 px-2.5 text-xs font-semibold text-danger transition-colors hover:bg-danger-soft active:scale-[0.98]"
                  >
                    <LogOut size={15} strokeWidth={2} className="shrink-0" aria-hidden />
                    <span className="truncate">Sign out</span>
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
