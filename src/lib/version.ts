/**
 * Centralized application versioning metadata (Semantic Versioning 2.0.0).
 *
 * The version number is baked at build time from `package.json` via `next.config.ts`.
 * To cut a new release, run:
 *   npm run version:patch   # bug fixes (1.2.0 -> 1.2.1)
 *   npm run version:minor   # new features (1.2.0 -> 1.3.0)
 *   npm run version:major   # breaking changes (1.2.0 -> 2.0.0)
 */

export interface ReleaseEntry {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

const semver = process.env.NEXT_PUBLIC_APP_VERSION || "1.2.0";
const build = process.env.NEXT_PUBLIC_APP_BUILD || "";
const buildDate = process.env.NEXT_PUBLIC_APP_BUILD_DATE || "2026-12-06";
const isProd = process.env.NODE_ENV === "production";

export const APP_VERSION = {
  semver,
  label: `v${semver}`,
  build: build || null,
  buildDate,
  channel: isProd ? ("Production" as const) : ("Development" as const),
  full: build ? `v${semver} (${build})` : `v${semver}`,
} as const;

export const RELEASE_HISTORY: readonly ReleaseEntry[] = [
  {
    version: "1.2.0",
    date: "2026-12-06",
    title: "Strategic Business Analysis, Mobile Redesign & Versioning",
    highlights: [
      "Added whole-system Maintenance Mode under Settings → Maintenance with a branded /maintenance screen, custom message/ETA, 1-click admin toggle, and zero-lockout admin access.",
      "Expanded Settings → Alerts & limits (live sales channel/amount filters, VIP highlight, quiet hours, margin/credit/price-drift guardrails) and Settings → Security (1-click presets, anti-leak screen watermark, print protection, password rotation, viewer IP fence, and live security feed).",
      "Upgraded Analysis (/analysis) with a 5-pillar Executive Health Scorecard, Channel Economics, Working Capital/GMROI, Profit Bridge, Weekday Rhythm, Returns tracking, and a prioritized Strategic Manager Playbook.",
      "Redesigned mobile bottom navigation dock with Dashboard first, floating frosted glass bar, and 2-column app launcher drawer.",
      "Added real MKC Trade Center shopfront photograph with interactive cursor spotlight lens and showcase mode on /login.",
      "Completed system-wide mobile, tablet, and compact-desktop responsiveness pass across all 31 pages and 71 components, plus SemVer release versioning.",
    ],
  },
  {
    version: "1.1.0",
    date: "2026-12-06",
    title: "Price & Cost Monitor + SQL Server 2008 R2 Portability",
    highlights: [
      "Added dual-engine Price & Cost Monitor (/price-monitor) tracking live Master1 edits and historical GRN cost drift with interactive charts.",
      "Refactored all SQL queries for full Microsoft SQL Server 2008 R2 compatibility and legacy TLS negotiation.",
      "Added interactive Windows 11 portable setup wizard (setup-windows.bat) with live DB testing and Cloudflare Tunnel setup.",
    ],
  },
  {
    version: "1.0.0",
    date: "2026-12-06",
    title: "MKC Trade Center Production Back Office",
    highlights: [
      "Read-only BUSY SQL Server & MySQL mirror covering Dashboard, Sales, Payments, Customers, Price List, Stock, Ledgers, and Analysis.",
      "Role-based access control, TOTP two-step verification, device approvals, privacy blur mode, and live sales notifications.",
      "Portable native Windows deployment with Cloudflare Tunnel support (busy.mkctc.cc).",
    ],
  },
];
