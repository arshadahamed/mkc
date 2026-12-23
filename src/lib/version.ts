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

const semver = process.env.NEXT_PUBLIC_APP_VERSION || "1.11.0";
const build = process.env.NEXT_PUBLIC_APP_BUILD || "";
const buildDate = process.env.NEXT_PUBLIC_APP_BUILD_DATE || "2026-12-23";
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
    version: "1.11.0",
    date: "2026-12-23",
    title: "Dashboard Date Fix, Stock on the Price List, Daily Encrypted Backups & Stronger Two-Step",
    highlights: [
      "Fixed the Dashboard and other dated screens on SQL Servers whose login language uses day-month order (such as British English): from the 13th of a month they failed to load, and on the 1st to the 12th they showed another day's figures. Customer pages load again, and two saves at the same moment no longer undo each other.",
      "Added current stock to every product on the Price list with out-of-stock and below-zero tags, a stock filter and stock sorting, plus a daily encrypted backup of the app's data under Settings → Maintenance.",
      "Two-step codes now also protect restores, password and two-step resets, and administrator access. The Activity log shows whether any entry was changed or removed, and repeated wrong sign-ins lock for longer each time.",
    ],
  },
  {
    version: "1.10.0",
    date: "2026-12-21",
    title: "Customer Table Pagination, Live-Safe Demo Sandbox Seeder, Quick PIN Security Hardening & SQL Speedups",
    highlights: [
      "Added independent server-side pagination and 10 / 25 / 50 / 100 / All rows-per-page select combo boxes to both 'Last discount on each product' and 'Latest bills' tables on individual Customer pages (/customers/[code]), plus live-safe npm run demo:sandbox seeding with automatic mkc_webapp read-only SQL grants.",
      "Hardened Quick PIN 15-minute server idle locks against background polling heartbeats, masked raw purchase costs, stock values, GRN cost drift, margins, and SMS history logs during un-elevated quick sessions, and moved Quick PIN session status into a non-overlapping responsive layout banner.",
      "Accelerated Dashboard & Analysis SQL (grouped FIFO debtor ageing 61% faster, scoped single-pass purchase cost & stock scans), eliminated PeriodSection server waterfalls across 5 core screens, polished 320px mobile responsiveness, and excluded local Windows launcher/tunnel scripts (.bat/.ps1) from Git pulls.",
    ],
  },
  {
    version: "1.9.0",
    date: "2026-12-20",
    title: "Device-Bound 4-Digit Quick PIN Login, Limited Quick Sessions & Latest Day Dashboard Default",
    highlights: [
      "Added an optional per-device 4-digit Quick PIN (Settings → Security → Enable Quick PIN & My Account) with password re-entry, double confirmation, weak-PIN blocking (0000/1111 & sequences), SHA-256 httpOnly device token binding, bcrypt PIN hashing, 5-attempt lockout, 30-day password freshness, and a CSPRNG-shuffled 3×4 keypad on /login.",
      "Implemented tamper-proof `auth_level: \"quick\"` sessions (15-minute idle lock) that keep hidden figures and raw purchase costs masked and enforce HTTP 403 (`STEP_UP_REQUIRED`) on exports, security/gateway/payment settings, and data deletions until a 10-minute password confirmation step-up.",
      "Added a shell Lock button (keeps Quick PIN) alongside Sign out (revokes device PIN), cross-device PIN cancellation on password changes, and defaulted post-login Dashboard landing to Latest day.",
    ],
  },
  {
    version: "1.8.0",
    date: "2026-12-20",
    title: "Super Admin Demo Mode Request Workflow, Isolated Per-Session Sandbox & Instant Settings Toggles",
    highlights: [
      "Added a 'Request Demo Mode from Super Admin' button on /login with IP-rate-limited request submission, verification codes (DM-XXX-XXX), and a live waiting screen that enters Demo Mode automatically upon Super Admin approval.",
      "Added two instant 1-click toggle switches on the Settings page (Super Admin only) to Activate/Deactivate Demo Mode across the app and independently Show/Hide the Demo Request button on /login, plus an auto-refreshing approval queue, +1h Extend, instant Revoke, Notification Bell alerts, and 1-click Sandbox Data Reset.",
      "Built per-session SQL & JSON sandbox routing (BusyComp_Demo_2026 + data/demo/) with strict JWT token isolation so approved demo visitors explore screens and Demo Settings while live staff stay uninterrupted on BusyComp0021_db12026 and live infrastructure/SMS/AI/webhooks remain locked.",
    ],
  },
  {
    version: "1.7.0",
    date: "2026-12-18",
    title: "Isolated Demo Database Seeder, Live Sale Simulator & One-Command Live Restore",
    highlights: [
      "Added a self-contained, production-guarded SQL Server demo seeder (scripts/seed-demo-db.mjs, npm run demo:seed) that creates and seeds BusyComp_Demo_2026 with balanced double-entry accounting across 14 BUSY v21 tables, bilingual items, Apriori baskets, Yala/Maha seasonal curves, PDC cheques, Data Health edge cases, and POS Audit Watchdog records while refusing any non-demo target database.",
      "Added automatic pre-demo backup of live data/ files (users, devices, settings, routes, quotes, CRM, Z-reports, price monitor) with matching demo JSON fixtures and ready-made demo admin and staff logins.",
      "Added a live demo sale trigger (npm run demo:sale) to showcase real-time New Sale popups & Windows notifications, plus one-command restoration back to the untouched live BUSY database (npm run demo:restore-live).",
    ],
  },
  {
    version: "1.6.2",
    date: "2026-12-17",
    title: "Security Audit Hardening & Reliability Bug Fixes",
    highlights: [
      "Redacted sealed Telegram/Webhook credentials from Settings backups, enforced ai.enabled and multi-turn customer name anonymization on BusyPos AI Copilot, and hardened outbound Webhook/Telegram/Text.lk clients against SSRF, redirects, and token leaks.",
      "Fixed brute-force login lockout eviction under username floods, prevented viewers from overwriting admin Price Monitor thresholds, blocked prototype keys in Cheque Tracker, and added WAITFOR protection to sql-guard.",
      "Fixed Text.lk SMS resend concurrency, burst watermarks, braces in real customer names, Sri Lanka local-date fallbacks, Market Basket default clamping/privacy mutation, and midnight (00:00) digest hour saving.",
    ],
  },
  {
    version: "1.6.1",
    date: "2026-12-17",
    title: "Minimal Live Sales Popup Customizer & Notification Visibility Controls",
    highlights: [
      "Redesigned the Live Sales corner popup (/api/sales/live, LiveSalesNotifier) into a compact modern ticker card showing minimal details by default: Counter name, Customer name, Invoice number, and Amount.",
      "Added a Customize Popup Details studio under Settings → Alerts & limits (/admin/settings?tab=alerts) with Minimal / Standard / Full presets, 9 individual field toggles, a real-time Retail & Wholesale card preview, and live test triggers synced across in-app popups and Windows notifications.",
      "Added per-user Hide & Show controls for Notices & System Alerts inside the Notifications modal, keeping category tabs, unread counts, and header/mobile/hero bell badges in sync.",
    ],
  },
  {
    version: "1.6.0",
    date: "2026-12-16",
    title: "Text.lk v3 SMS Gateway, Editable Templates & Thermal Live Sale Popups",
    highlights: [
      "Integrated Text.lk v3 SMS Gateway (/admin/settings?tab=sms, /api/admin/sms) with server-only Bearer token security, rate-limited connection test button, Sri Lanka 947XXXXXXXX mobile normalization, and 10 non-blocking deduplicated post-save event triggers (all off by default).",
      "Added an Editable SMS Template Studio with click-to-insert field placeholders, live sample preview, GSM-7 (160) vs Sinhala/Tamil/Emoji Unicode (70) SMS part counter & multi-part billing warnings, plus filterable SMS Delivery History with manual Resend and Text.lk Delivered status checks.",
      "Redesigned Live Sale corner popups into a 4-zone light/dark thermal settlement ticket showing customer links, top billed items, discount savings, split tender chips, cashier attribution, Pin keep-open toggle, and floating queue controls.",
    ],
  },
  {
    version: "1.5.1",
    date: "2026-12-15",
    title: "Live New Sale Corner Popup & Background Windows Notifications",
    highlights: [
      "Upgraded Live New Sale alerts (/api/sales/live, LiveSalesNotifier) with exact integer-cent Total, POSDet.CashRecdAmt Tendered, and arm's-length Balance / Balance due calculations, 8-second hover-pausing timer, sticky Balance due cards, and a max-3 newest-on-top stack with FIFO overflow queueing.",
      "Added background Service Worker Windows notifications (public/sw.js notificationclick focus + direct /sales/[vchCode] routing), cross-tab BroadcastChannel/localStorage single-alert deduplication, Settings toggles (Windows notifications on, sound off by default), and 5 scenario test buttons.",
    ],
  },
  {
    version: "1.5.0",
    date: "2026-12-13",
    title: "Operations, Supply Chain, Bilingual Quotations, AI Copilot & Push Platform",
    highlights: [
      "Added Credit Collections Workbench & CHQ IN HAND Cheque/PDC Register (/collections) with Tran3 aging, promise-to-pay CRM, and 1-click English/Sinhala WhatsApp reminders across Collections, Customer cards, and Sales invoices.",
      "Added Admin POS Integrity Watchdog (/admin/audit) monitoring BUSY DeletedInfo, CheckList (>24h late & repeated edits), and EventLog, plus BUSY Master Data Hygiene Center (/admin/data-health) and live Deactivated/Blocked/Below-Cost badges.",
      "Added End-of-Day Counter Z-Report & Physical Cash Drawer Reconciliation (/close-day) with LKR denomination counter, live over/short variance, printable Z-Report, and WhatsApp owner summary.",
      "Unlocked bilingual Sinhala (NameSL) search and display across Items, Quick Lookup, and Price List, plus a Multi-Item Counter Quotation & WhatsApp Order Cart (/quotes) with customer discount auto-fill.",
      "Added Smart Supplier Hub & Payables Aging (/suppliers, /suppliers/[code]) with Rep Directory and 30d/90d velocity Auto-Reorder Purchase Order Generator (/suppliers/reorder).",
      "Upgraded Delivery Routes (/routes) with Live Delivery Dispatch, Warehouse Van Load Pick-List, stop-by-stop POD & cash/cheque check-in, and BUSY Receipt reconciliation.",
      "Added Ask BusyPos AI Conversational Copilot (Alt+A, EN/SI/TA) grounded in 8 allowlisted read-only BUSY tools, Yala/Maha Agricultural Seasonal Planner (/analysis#seasons), encrypted Telegram/Webhook Owner Push Digests, and cost-free Offline Price List PWA snapshots.",
    ],
  },
  {
    version: "1.4.3",
    date: "2026-12-10",
    title: "Loading Screen Logo Animation & Built-in Vector Mark Fix",
    highlights: [
      "Fixed the fullscreen BrandIntro loading screen so the MKC logo SVG mounts before GSAP initializes, restoring the full multi-stage construction animation and FLIP dock flight into the navbar while keeping SSR HTML lean.",
      "Added exact-match browser-cached public/brand-mark.svg (viewBox 10 10 160 160 with embedded Sinhala glyph outlines) for crisp built-in header logos on all devices.",
    ],
  },
  {
    version: "1.4.2",
    date: "2026-12-08",
    title: "Shop Google Maps Latitude & Longitude Settings",
    highlights: [
      "Added Shop Google Maps location (Latitude & Longitude) configuration panel under Settings → Business details (/admin/settings?tab=business).",
      "Supports direct decimal Latitude/Longitude entry, Google Maps URL & maps.app.goo.gl short-link coordinate extraction, 1-click live device GPS capture, and a live embedded Google Maps preview synced with /routes.",
    ],
  },
  {
    version: "1.4.1",
    date: "2026-12-08",
    title: "Exact M.K.C. Trade Center Shop HQ GPS Coordinates",
    highlights: [
      "Updated the default Google Maps Routes Start & End shop HQ pin to 7.991188, 80.268813 (No. 69, Kurunegala Road, Galgamuwa).",
    ],
  },
  {
    version: "1.4.0",
    date: "2026-12-08",
    title: "Apriori Market Basket Analysis & Page Loading Speed Boost",
    highlights: [
      "Added multi-pass Apriori Market Basket Analysis (/analysis#basket) mining frequent 2-item pairs (L2), 3-item combos (L3), and Support/Confidence/Lift/Conviction association rules with live interactive parameter tuning.",
      "Added an interactive 'What Goes With…?' counter product recommender, basket size mix chart, and version-cached /api/analysis/market-basket endpoint (~40ms live re-mining).",
      "Eliminated ~200 KB of repeated inline SVG per page HTML (up to 67% smaller payloads) and moved 82 KB of Lottie icon data off the critical JS path.",
      "Optimized SQL version checks (1 scan per table), collapsed Dashboard Hazard Zone to a single SQL batch, and reduced overall warm page render time by 31%.",
    ],
  },
  {
    version: "1.3.0",
    date: "2026-12-07",
    title: "Negative Stock Hazard Alarm, Notification Center & Google Maps Routes",
    highlights: [
      "Added real-time Negative Stock Hazard Warning Alarm System with continuous industrial siren / klaxon burst audio, instant Silence/Ack controls, OS desktop notifications, and full Settings → Alerts & limits configuration.",
      "Added a dedicated Stock Hazard Zone section to the Dashboard highlighting products sold under negative stock with severity filters, worst-deficit telemetry, and live real-time updates.",
      "Added a Header Notification Bell Icon & Modal across the Dashboard hero, desktop header, and mobile top bar combining negative-stock hazards, live sales, shop notices, and system alerts with per-user isolation.",
      "Added JSON-backed Customer Locations CRUD (data/customer-locations.json) with Google Maps link & short-link parsing, live GPS capture, and direct pinning on Customer cards.",
      "Added Delivery Routes & Maps menu (/routes) with full route CRUD, Nearest-Neighbor + 2-opt stop optimization, live embedded Google Maps preview, driver WhatsApp links, and Our Shop → Customers → Our Shop round-trip routing.",
    ],
  },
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
