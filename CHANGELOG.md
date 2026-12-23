# Changelog

All notable changes to the **MKC Trade Center POS System** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning 2.0.0](https://semver.org/).

To cut a new release version automatically:

```bash
npm run version:patch   # Bug fixes (e.g. 1.2.0 -> 1.2.1)
npm run version:minor   # New features (e.g. 1.2.0 -> 1.3.0)
npm run version:major   # Breaking changes (e.g. 1.2.0 -> 2.0.0)
```

---

## [1.11.0] - 2026-12-23

### Added
- **Current Stock on the Price List** (`/price-list`): every product shows its BUSY stock with its unit (and the loose amount for items sold loose), "Out of stock" and "Below zero" tags, a stock filter that the CSV export follows, and "Most in stock" / "Least in stock" sorting. Stock stays off printed price lists.
- **Daily Encrypted Backups of the App's Data** (`Settings → Maintenance`, `npm run backup:restore`): an AES-256-GCM backup of the data folder every day, a status panel and "Back up now". Restoring always unpacks into a new private folder.
- **Tamper Check on the Activity Log** (`Admin → Activity`): entries are signed and linked to the one before, and the screen shows whether any were changed, removed or cut off.

### Fixed
- **Dashboard Failing, or Showing Another Day's Figures, on Some SQL Servers** (`src/lib/db.ts`): when the SQL Server login's language uses day-month order (for example British English), dates from the 13th of a month onwards failed with "This screen failed to load", and the 1st to the 12th quietly showed a different day. Every BUSY query now sets the date order itself, so the login's language no longer matters.
- **Customer Pages Failing to Load** (`/customers/[code]`): fixed the page-size menu that broke every customer page in 1.10.0.
- **Saves Undoing Each Other** (`src/lib/store.ts`, `src/lib/write-queue.ts`): saves always start from the file on disk and wait for each other, so two changes at the same moment are both kept.

### Security
- With two-step sign-in on, a current code is also asked for before a database restore, cloud sync or settings import, before resetting another account's password or two-step, and before giving anyone administrator access or switching a disabled administrator back on.
- Sign-in lockouts double on each repeat (up to 24 hours) and survive restarts; devices an account already uses are counted separately, so nobody else can lock the owner out.
- Database restore is limited to the Super Administrator, and first-time setup works only from the shop PC or shop network.
- The full Content-Security-Policy is enforced (`CSP_REPORT_ONLY=true` reverts), and visits over HTTPS get Secure cookies and HSTS.
- Optional `EDGE_SHARED_SECRET` so the visitor's address is believed only from the Cloudflare Tunnel, a daily limit for automatic SMS (default 200), and webhooks to private addresses are refused.
- Weekly dependency checks and `npm run audit`.

---
## [1.10.0] - 2026-12-21

### Added
- **Customer Card Table Pagination & Per-Page Combo Boxes** (`/customers/[code]`, `src/components/per-page-select.tsx`, `src/components/pagination.tsx`, `src/lib/queries/customers.ts`):
  - Added independent server-side pagination (`page` / `bpage`) and `Show: 10 / 25 / 50 / 100 / All` select combo boxes to both **"Last discount on each product"** and **"Latest bills"** tables on individual customer pages (defaulting to 10 rows per page without resetting the other table's page or scrolling the viewport).
  - Replaced the fixed `TOP 40` bills query with an optimized two-stage `customerBillsPage()` SQL query that paginates all historical customer invoices cleanly (~330 ms even on walk-in accounts with >30,000 bills).
- **Live-Safe Demo Sandbox Seeder & Auto-Grant for `mkc_webapp`** (`scripts/seed-demo-db.mjs`, `package.json`, `/api/admin/demo-requests`, `src/components/admin/demo-mode-panel.tsx`):
  - Updated `npm run demo:sandbox` to create and seed `BusyComp_Demo_2026` + `data/demo/` without switching the live `.env.local` connection, reading encrypted `data/connection.json` when needed, falling back to Windows Authentication if a read-only SQL login lacks `CREATE DATABASE`, and automatically granting `db_datareader` (with explicit write `DENY`) on `BusyComp_Demo_2026` to `mkc_webapp` and configured SQL logins.

### Security
- **Quick PIN Background Polling Idle Enforcement & Cost/SMS Redaction** (`src/lib/auth/quick-pin-store.ts`, `src/lib/auth/session.ts`, `/api/presence`, `/api/sales/live`, `/api/alerts/negative-stock`, `/api/notifications`, `/items`, `/items/[code]`, `/price-monitor`, `/api/price-monitor`, `/admin/settings`):
  - Prevented periodic background pollers (Presence heartbeat, Live Sales, Negative Stock, Notification Center) from resetting the 15-minute Quick PIN server inactivity clock, and taught `PresencePing` to redirect idle Quick PIN tabs cleanly to `/login?reason=quick-idle`.
  - Gated raw purchase cost, stock value, below-cost warnings, GRN cost drift, margin percentages, and SMS delivery history logs behind `user.role === "admin" && user.authLevel === "full"` (showing password step-up triggers in `quick` PIN sessions and enforcing `403 STEP_UP_REQUIRED` on admin Price Monitor notes/thresholds).
  - Added a modal re-entrancy guard in `StepUpModal` so concurrent 403 background responses never reset an already-open password prompt.

### Changed
- **SQL Query Speedups & Parallel Server Period Prefetching** (`src/lib/queries/dashboard.ts`, `src/lib/queries/analysis.ts`, `src/components/period-picker.tsx`, `/dashboard`, `/sales`, `/vouchers`, `/analysis`, `/reports/customer-discounts`):
  - Pre-aggregated FIFO debtor ageing debits per customer/age in SQL (**61% faster** on live `BusyComp0021_db12026`, cutting row transfer by >95% with identical FIFO totals), merged and scoped `@pc` purchase-cost scans to items sold in the active/comparison window, and deduplicated `STOCK_NOW` into a single `@st` table pass.
  - Eliminated sequential `<PeriodSection>` DB round-trip waterfalls across Dashboard, Sales, Purchases/Vouchers, Analysis, and Customer Discounts by prefetching monthly totals and adjacent trading days inside each page's top-level `Promise.all`.
- **Mobile & Desktop Responsive Polish + Git Exclusion of Local Launcher Scripts** (`src/components/step-up-modal.tsx`, `src/app/(app)/layout.tsx`, `src/components/pagination.tsx`, `src/components/dashboard-clock.tsx`, `src/components/collections-workspace.tsx`, `.gitignore`):
  - Replaced the fixed bottom-left Quick PIN floating pill with a responsive inline `<QuickSessionBanner>` at the top of `<main>`, eliminating overlaps with the mobile bottom tab bar, floating privacy pill, and collapsed desktop sidebar, and refined 320px phone pagination/grid wrapping.
  - Untracked and added `setup-windows.bat`, `start-app.ps1`, `start-busy-tunnel.bat`, and `stop-busy-tunnel.bat` to `.gitignore` so `git pull` never pulls or overwrites per-machine Windows launcher and tunnel scripts.

---
## [1.9.0] - 2026-12-20

### Added
- **Device-Bound 4-Digit Quick PIN & CSPRNG Shuffled Keypad** (`Settings → Security → "Enable Quick PIN"`, `/account#quick-pin`, `/login`, `src/lib/auth/quick-pin-policy.ts`, `src/lib/auth/quick-pin-store.ts`, `src/lib/auth/quick-pin-actions.ts`, `src/components/shuffled-pin-keypad.tsx`, `src/components/quick-pin-settings.tsx`):
  - Added per-device 4-digit Quick PIN setup (requires full password login, password re-entry, and double PIN confirmation; blocks repeated digits `0000`–`9999` and ascending/descending sequences `0123`, `1234`…`9876`).
  - Added a mobile-friendly 3×4 on-screen keypad (`0–9`, `Clear`, `Back`) shuffled with `crypto.getRandomValues` + unbiased Fisher–Yates on every open and after every wrong attempt, showing 4 masked dots only, blocking physical keyboard digit entry/paste/autocomplete, and auto-submitting on the 4th digit in a single request.
  - Stored only SHA-256 `tokenHash` (matching an `httpOnly`, `SameSite=Lax`, `Secure`/`__Host-` device cookie) and `bcrypt` (cost 12) `pinHash` in `data/quick-pins.json`, with 5-wrong-attempt auto-disable, 30-day full-login freshness, **Lock** button (keeps PIN) vs **Sign out** (revokes PIN), password-change / sign-out-all revocation across all devices, and full audit logging (`PIN enabled`, `PIN disabled`, `PIN success`, `PIN failure`, `PIN lockout`, `Password confirmation`).
- **Limited Quick Session (`auth_level: "quick"`) & 10-Minute Password Step-Up** (`src/lib/auth/token.ts`, `src/lib/auth/session.ts`, `src/components/step-up-modal.tsx`, `src/components/idle-watch.tsx`):
  - Enforced backend `403 STEP_UP_REQUIRED` restrictions on `quick` sessions across all exports/downloads, hidden figure & purchase-cost reveals, password/profile/2FA/PIN/admin/SMS/push/DB settings, payment/cheque/day-close mutations, and `DELETE` endpoints, plus a 15-minute server- and client-enforced inactivity lock.
  - Added a global **"Confirm your password"** step-up modal that elevates a `quick` session to `full` for **10 minutes** before automatically dropping back to `quick`.

### Changed
- **Default Post-Login Dashboard Period Set to Latest Day** (`src/app/(app)/dashboard/page.tsx`, `src/lib/queries/common.ts`, `src/lib/auth/session.ts`, `src/lib/store.ts`):
  - Updated post-login default start screens to `/dashboard` and set the Dashboard's default date filter to **Latest day** (`period: "day"`).

---
## [1.8.0] - 2026-12-20

### Added
- **Login Page Demo Mode Request Flow & Live Waiting Screen** (`/login`, `src/components/login-form.tsx`, `src/lib/demo-actions.ts`):
  - Added a **"Request Demo Mode from Super Admin"** button and inline request form on `/login` with per-IP rate limiting, human-readable verification codes (`DM-XXX-XXX`), and a live 4-second polling waiting screen that enters Demo Mode automatically upon Super Admin approval.
- **Super Admin Demo Mode Approval Center & Instant Settings Toggles** (`Settings → Demo mode`, `src/components/admin/demo-mode-panel.tsx`, `/api/admin/demo-requests`):
  - Added two instant 1-click toggle switches right on the Settings header bar and inside `Settings → Demo mode` (Super Admin only): **Demo Mode (`Active` / `Deactivated`)** (deactivating immediately pauses all active demo sessions and blocks new requests) and **Login Page Request Button (`Shown` / `Hidden`)** (hides `/login` requests while keeping approved demo sessions alive).
  - Added a live 6-second auto-refreshing approval queue (choose `Demo Admin (Sandbox)` vs `Demo Viewer` and duration `30m`–`24h`), active session monitor with **+1h Extend** & instant **Revoke**, Header Notification Bell alerts + sidebar badge, target `*demo*` SQL DB selector, and 1-click **Reset Demo Sandbox Data** (`data/demo/.baseline/` → `data/demo/`).
- **Per-Session Isolated Demo Mode Sandbox & Production Safety Locks** (`src/lib/demo-mode.ts`, `src/lib/demo-context.ts`, `src/lib/db.ts`, `src/lib/store.ts`, `src/lib/auth/session.ts`, `src/lib/auth/token.ts`):
  - Routes 100% of SQL queries in an approved Demo Session to the isolated demo database (`BusyComp_Demo_2026`) and routes operational & settings JSON stores to `data/demo/`, keeping live users on `BusyComp0021_db12026` + `data/` completely uninterrupted.
  - Enforces strict JWT token separation (`demo` / `demowait` vs `session`) and locks live infrastructure in Demo Mode (live users, devices, activity logs, SQL connection/restore/MySQL, prior FY DBs, brand uploads, real Text.lk SMS, Telegram/Webhooks, and DeepSeek AI calls).

---
## [1.7.0] - 2026-12-18

### Added
- **Isolated Demo Database Seeder & Live-Safe Backup Workflow** (`scripts/seed-demo-db.mjs`, `npm run demo:seed`):
  - Builds and populates an isolated SQL Server BUSY v21 demo database (`BusyComp_Demo_2026`) with balanced double-entry accounting across 14 tables (~2,894 vouchers across Yala/Inter/Maha seasons, 50 bilingual English/Sinhala agro-inputs & hardware products, 30 fictional customers, 8 suppliers, Apriori multi-item baskets, PDC cheques in `CHQ IN HAND`, Data Health edge cases, Negative Stock Hazard Zone items, and POS Audit Watchdog logs).
  - Enforces a hard production safety guard that refuses any database name lacking `"demo"` or matching the live `DB_NAME` (`BusyComp0021_db12026`), and preserves the original live pre-demo backup across repeated demo runs.
  - Seeds matching local companion demo JSON files (demo `admin` + `staff` logins, customer GPS locations, 4 round-trip delivery routes, dispatches, quotations, Collections CRM, Cheque Tracker, Supplier Contacts & POs, Day-Close Z-Reports, Price Monitor events, and mock SMS history with safe watermarks and automatic SMS disabled).
- **Live Demo Sale Simulator & One-Command Live Restore** (`npm run demo:sale`, `scripts/restore-live-mode.mjs`, `npm run demo:restore-live`, `README.md`):
  - Added `--add-live-sale` (`npm run demo:sale`) to insert a real-time demo sale into `BusyComp_Demo_2026` and trigger the in-app Live Sale popup and Windows notification during client demos.
  - Added `scripts/restore-live-mode.mjs` (`npm run demo:restore-live`) to restore backed-up live users, devices, settings, and companion JSON files and switch right back to the untouched live BUSY database.

---
## [1.6.2] - 2026-12-17

### Security
- **Settings Backup Credential Redaction** (`/api/admin/settings-export`): Redacted sealed `pushChannels.telegramBotTokenSealed` and `pushChannels.webhookUrlSealed` ciphertexts from exported settings JSON backups alongside `ai.apiKeySealed`.
- **AI Copilot Privacy & Enablement Enforcement** (`src/lib/ai/chat.ts`, `src/lib/ai/tools.ts`): Enforced `settings.ai.enabled` on `/api/ai/chat`, persisted per-thread `maskMap` + `maskedContent` so customer names stay anonymized across multi-turn follow-ups when *"Hide customer names"* is enabled, and prevented raw tool errors from leaking to DeepSeek.
- **Outbound SSRF, Redirect & Token-Leak Hardening** (`src/lib/push-channels.ts`, `src/lib/sms-service.ts`): Required HTTPS with no embedded credentials, blocked RFC1918 LAN, CGNAT, IPv6 private/mapped loopback, and integer IP targets, blocked HTTP redirects (`redirect: "error"`) on outbound webhook/Telegram/Text.lk requests, and redacted Telegram bot tokens from error logs.
- **Login Lockout Flood Resistance & Store Hardening** (`src/lib/auth/lockouts.ts`, `src/lib/collections-store.ts`, `src/lib/sql-guard.ts`, `src/components/live-sales-notifier.tsx`): Prevented unknown-username flooding from resetting in-progress failure counters or evicting active lockouts, blocked prototype keys and bounded Cheque Tracker records (`2,000` max), blocked `WAITFOR` in `sql-guard`, and guarded Service Worker navigation against protocol-relative `//` URLs.

### Fixed
- **Price Monitor Watchlist & Error Safety** (`/api/price-monitor`, `src/lib/price-monitor.ts`): Preserved admin-configured cost/margin thresholds when non-admin viewers pin or annotate watched items, sanitized returned entries for viewers, and avoided returning raw SQL driver errors on scan failure.
- **Text.lk SMS Concurrency, Watermarks, Braces & Sri Lanka Dates** (`src/lib/sms-service.ts`, `src/lib/sms-templates.ts`, `src/components/admin/sms-settings-panel.tsx`, `src/lib/quotes-store.ts`, `src/lib/dispatch-store.ts`): Added concurrent resend locking, sanitized `{`/`}` inside runtime party names, advanced BUSY voucher watermarks in ascending order per processed batch, prevented false 5s cooldowns on HTTP `400` phone-format errors, and switched UTC date fallbacks to local Sri Lanka shop dates (`localDay()`).
- **Market Basket & Push Digest Fixes** (`/api/analysis/market-basket`, `/api/admin/push-channels`, `src/lib/branding.ts`): Fixed missing query params clamping to minimum thresholds (`Number(null) -> 0`), stopped mutating shared basket results in privacy mode, fixed midnight (`00:00`) daily digest hour resetting to `20:00`, and made brand image writes Windows-safe with unique temp names and retryable rename.

---
## [1.6.1] - 2026-12-17

### Added
- **Customizable Live Sales Popup Details & Live Card Preview** (`Settings → Alerts & limits`, `src/components/admin/live-sales-settings.tsx`, `src/lib/live-sale-math.ts`):
  - Added a **Customize popup details** studio with 1-click presets (**Minimal**, **Standard**, **Full breakdown**), 9 individual field toggles (Counter name, Customer name, Invoice number, Amount, Payment mode, Tendered & balance, Billed items, Discount badge, Time & cashier), a real-time Retail/Wholesale visual preview card, and live test triggers.
- **Hide & Show Notices & System Alerts in Notifications Modal** (`src/components/notification-center.tsx`, `src/lib/prefs-actions.ts`):
  - Added one-click **Hide notices** / **Show Notices & System** controls in the Notifications modal category bar, section header, and collapsed indicator, synced per user (`user.prefs.hideSystemNotifications` + `localStorage`) and keeping header/mobile/hero unread bell badges accurate.

### Changed
- **Minimal Live Sales Popup UI/UX Redesign** (`src/components/live-sales-notifier.tsx`, `src/app/globals.css`, `/api/sales/live`):
  - Streamlined the live sales corner popup into a compact modern ticker card showing minimal details by default (**Counter name**, **Customer name**, **Invoice number**, and **Amount**), dynamically adapting both the in-app popup and background Windows toast to the administrator's selected details.

---
## [1.6.0] - 2026-12-16

### Added
- **Text.lk v3 SMS Gateway, Editable Templates & Delivery History** (`Settings → SMS gateway`, `/api/admin/sms`, `src/lib/sms-service.ts`, `src/lib/sms-templates.ts`):
  - Server-only Text.lk v3 REST client (`POST https://app.text.lk/api/v3/sms/send` with `Authorization: Bearer <token>` and `type: "plain"` supporting English GSM-7, Sinhala `සිංහල`, and Tamil `தமிழ்` Unicode), handling both documented response formats (`status: "success" | true` and `data.uid | data.sms_id`), 10-second timeout without auto-retry, and automatic token redaction.
  - Reusable Sri Lanka mobile normalizer (`0771234567`, `+94771234567` → `94771234567`), skipping missing/landline/invalid numbers with recorded reasons, and resolving party phones across record fields, Collections overrides, Customer Locations, Supplier Contacts, and read-only BUSY `MasterAddressInfo`.
  - Non-blocking post-save event triggers (all starting switched **off**) with at-most-once `(event, recordKey)` deduplication across 10 system events: BUSY Sales (`sale_completed`, `credit_sale_due`), BUSY Receipts (`payment_received`), Collections promises & cheque status changes, Quotations (`quote_sent`), Route Dispatches & POD check-ins, Purchase Orders (`po_sent`), and End-of-Day Z-Reports (`day_close_saved`).
  - Admin SMS Settings Studio (`/admin/settings?tab=sms`) with connection status, rate-limited **Send test SMS** button with credit warning, master & per-event switches, editable templates with click-to-insert `{placeholder}` chips, live sample preview, GSM-7 (`160`/`153`) vs Unicode (`70`/`67`) part counter & multi-part cost warning, reset-to-default, and filterable SMS history (`data/sms-history.json`) with manual **Resend** and **Check status** (`Delivered` confirmation).

### Changed
- **Live Sale Thermal Ticket Popup Redesign** (`src/components/live-sales-notifier.tsx`, `src/app/globals.css`, `/api/sales/live`, `src/lib/queries/vouchers.ts`):
  - Upgraded in-app Live Sale corner popups to a 4-zone light/dark thermal settlement ticket featuring channel-tinted rims (Retail, Wholesale, Balance Due), clickable customer link (`ParentGrp = 116`), item mini-tape (`topItems` with `+N more` expander), line-discount savings pill, split tender chips (`Cash / Card / Chq / Credit`), cashier attribution (`Tran1.CreatedBy` / `CheckList`), keep-open `Pin`, and floating `+N queued` / `Dismiss all` controls.

---
## [1.5.1] - 2026-12-15

### Added
- **Live "New Sale" In-App Popup & Background Windows Notifications** (`/api/sales/live`, `src/lib/live-sale-math.ts`, `src/components/live-sales-notifier.tsx`, `public/sw.js`):
  - Computes exact integer-cent **Total** (`Tran1.VchAmtBaseCur`), **Tendered** (`POSDet.CashRecdAmt` + Card + Cheque), and arm's-length **`Balance`** (`>= 0` change) or warning **`Balance due`** (`< 0` positive amount) plus BUSY `CreationTime` (`Cash · 2:45 PM`).
  - Light/dark non-blocking corner popup with 8-second hover/focus-pausing timer, sticky **`Balance due`** cards, max-3 newest-on-top stack with FIFO overflow queue, `prefers-reduced-motion` support, and screen-reader announcements.
  - Background polling with cross-tab `BroadcastChannel` + `localStorage` lease/ledger deduplication (at-most-once per `VchCode`) and native Service Worker Windows notifications when minimized/unfocused that restore the app and open `/sales/[vchCode]` on click.
  - Added **Windows notifications** switch (with click-to-grant permission button & denied/HTTP hints), **Sound** switch (**off by default**), and 5 scenario test buttons under **Settings → Alerts & limits**.

---
## [1.5.0] - 2026-12-13

### Added
- **Credit Collections Workbench, 1-Click WhatsApp Reminders & `CHQ IN HAND` Cheque Register** (`/collections`, `/api/collections`): Prioritized `Tran3` customer receivables aging queue (`0–30`, `31–60`, `61–90`, `90+d`), unadjusted credit detector, follow-up & promise-to-pay CRM (`data/collections-crm.json`), 1-click English & Sinhala (`සිංහල`) WhatsApp reminders across `/collections`, `/customers/[code]`, and `/sales/[vchCode]`, and a `CHQ IN HAND` Cheque/PDC Register auto-parsing Sri Lankan bank names, cheque numbers, and post-dates (`data/cheque-tracker.json`).
- **BUSY POS Integrity, Deleted-Bill & Post-Edit Fraud Watchdog** (`/admin/audit`): Admin-only oversight reading BUSY's native `DeletedInfo`, `DeletedMasters`, `CheckList`, `EventLog`, and high-value sales returns with automatic Header Notification Center alerts for recent deletions and late (>24h) voucher edits.
- **BUSY Master Data Hygiene Center & Live Item Status Badges** (`/admin/data-health`): Real-time 8-category master integrity monitor (`0–100` score + copyable BUSY Desktop fix guides) and inline **`Deactivated in BUSY`**, **`Blocked`**, and **`Below cost`** badges across Items, Price List, and `Alt+P` Quick Lookup.
- **End-of-Day Counter Z-Report & Physical Cash Drawer Reconciliation** (`/close-day`, `/api/close-day`): Per-counter shift totals (`RETAIL 1–3`, `WHOLE SALE`, `VAN`), cashbook waterfall, interactive LKR note denomination counter (`Rs. 5,000`–`10` + coins), live over/short variance, 30-day close archive (`data/day-closes.json`), A4 Z-Report printout, and 1-click WhatsApp summary.
- **Bilingual Sinhala (`NameSL`) Search & Multi-Item Counter Quotation Cart** (`/quotes`, `/api/quotes`): Unlocked BUSY `Master1.NameSL` Sinhala product names across search, Items, `Alt+P` Quick Lookup, and Price List (with `English + Sinhala / English only / Sinhala first` display toggle), plus a multi-item pro-forma Quotation Cart (`QT-YYYY-####`, `data/quotes.json`) that auto-applies each customer's last BUSY discount, switches main/loose units, prints A4 quotes, and shares English or Sinhala WhatsApp quotes.
- **Smart Supplier Hub, Payables Aging & Auto-Reorder PO Generator** (`/suppliers`, `/suppliers/[code]`, `/suppliers/reorder`, `/api/purchase-orders`): Dedicated Sundry Creditors (`Group 117`) directory with `Tran3` bill due-date aging & maturity calendar, local Supplier Rep Contacts directory (`data/supplier-contacts.json`), and a 30d/90d velocity Auto-Reorder Engine generating sequential `PO-YYYY-####` purchase orders (`data/purchase-orders.json`), printable A4 POs, and 1-click WhatsApp POs.
- **Live Delivery Dispatch, Van Load Manifest & Driver POD / Collection Sheet** (`/routes` → *Dispatch & Van Load*, `/api/routes/dispatches`): Generates sequential `DSP-YYYY-####` runs (`data/route-dispatches.json`) directly from BUSY invoices (`VchType = 9`) for any saved route, aggregates an English/Sinhala Warehouse Van Load Pick-List, prints A4 Van Load + Driver Collection & Signature sheets, records stop-by-stop POD status & cash/cheque collections, and reconciles driver totals against live BUSY Receipts (`VchType = 14`).
- **Interactive "Ask BusyPos AI" Conversational Copilot** (`Alt+A`, `/api/ai/chat`): Admin-only slide-over drawer in English, Sinhala (`සිංහල`), or Tamil (`தமிழ்`) grounded in 8 strictly allowlisted read-only BUSY business tools (zero raw SQL from the LLM), reversible customer-name anonymization, and per-user thread storage (`data/ai-chats.json`).
- **Multi-Year Yala / Maha Agricultural Seasonal Planner** (`/analysis#seasons`): Cross-FY & intra-year Yala (Apr–Aug) / Maha (Oct–Feb) scorecards, monthly agro-sales rhythm, 45-day Seasonal Stock-Up Radar, and Lost-Season Dealer Rescue.
- **Proactive Owner Push Alerts & Offline Price List PWA Snapshot** (`Settings → Alerts`, `/api/admin/push-channels`, `/api/price-list/offline-snapshot`): Encrypted Telegram Bot & HTTPS Webhook delivery with SSRF guard, scheduled 8:00 PM Daily Owner Closing Digest, deleted-bill & 48h cheque maturity alerts (`data/push-sent.json`), and admin-controlled cost-free IndexedDB offline price snapshots on `/price-list`.

---
## [1.4.3] - 2026-12-10

### Fixed
- **Fullscreen Loading Screen Logo & Animation** (`src/components/brand-intro.tsx`): Fixed a React 19 hydration timing bug where GSAP ran before the client-only `<BrandLogoSvg>` mounted, leaving the loading screen center blank. Restored the full multi-stage MKC logo construction animation and FLIP navbar dock flight while keeping SSR HTML payloads lean.
- **Built-in Navbar Brand Mark** (`public/brand-mark.svg`, `src/components/brand-mark.tsx`): Replaced raw `FMBasuru` font text with an exact-match `viewBox="10 10 160 160"` static SVG containing embedded Sinhala glyph outlines and browser `Cache-Control` headers.

---
## [1.4.2] - 2026-12-08

### Added
- **Shop Google Maps Location Settings** (`Settings → Business details`, `/admin/settings?tab=business`): Added a dedicated panel to configure the shop's Google Maps **Latitude** and **Longitude**, paste full or `maps.app.goo.gl` short Google Maps links, capture live device GPS, preview the shop pin live on an embedded Google Map, and automatically sync the Start/End origin with `/routes` and customer cards.

---
## [1.4.1] - 2026-12-08

### Changed
- Updated default M.K.C. Trade Center shop HQ GPS start/end pin to 7.991188, 80.268813 (No. 69, Kurunegala Road, Galgamuwa).

---
## [1.4.0] - 2026-12-08

### Added
- **Apriori Algorithm Market Basket Analysis** (`/analysis#basket`, `/api/analysis/market-basket`): Multi-pass Apriori association rule mining (`L1 → C2 → L2 → C3 → L3` with downward-closure subset pruning) computing exact **Support**, **Confidence**, **Lift**, **Leverage**, and **Conviction** across BUSY sales invoices (`52,477` bills / `20,247` multi-item baskets in ~40ms). Includes live interactive parameter controls (Channel, Min Support %, Min Confidence %, Min Lift, Pairs vs. 3-Item Combos), **Frequent Bundles (`L2` & `L3`)**, an interactive **"What Goes With…?" Counter Recommender**, and invoice basket size distribution.

### Changed
- **System-Wide Page Loading Speed Optimizations:**
  - Replaced repeated 74 KB inline `BrandLogoSvg` instances across navbar, mobile top bar, print header, and SSR intro shell with browser-cached `/logo.svg`, trimming **~200 KB of HTML per page** (up to **-67%** on `/login`, **-42%** on Settings, **-41%** on Routes, **-31%** on Dashboard) and cutting total warm SSR load time by **31%** across all screens.
  - Lazy-loaded the 82 KB Lottie icon JSON catalog (`icons.generated.ts`) off the critical first-paint JS bundle and enabled `optimizePackageImports` + static media `Cache-Control` headers.
  - Collapsed `refreshVersion()` from 7 separate subqueries to 1 scan per table, merged Dashboard Hazard Zone's 3 full `Tran2` scans into a single `queryMany` batch, added a 250ms `fs.stat` throttle in `store.ts` (invalidated immediately on writes), and cached parsed market-basket transactions via `onQueryCacheChange`.

---

## [1.3.0] - 2026-12-07

### Added
- **Negative Stock Sale Hazard Warning Alarm System** (`Settings → Alerts & limits`, `/api/alerts/negative-stock`): Real-time BUSY invoice monitoring (`Tran1` / `Tran2`) that triggers an industrial caution hazard banner, continuous repeating Web Audio hazard siren or triple-klaxon burst with instant `0ms` **Silence** / **Ack** controls, optional native OS desktop notifications, Activity log recording, and full configuration (alarm mode, check frequency, audience, deficit threshold, quiet hours, and live simulation test).
- **Dashboard Special Stock Hazard Zone** (`/dashboard#stock-hazard`): Dedicated high-visibility hazard panel on the Dashboard with 4-tile deficit telemetry, worst negative SKU highlight, live real-time injection, severity filters (`Critical · Already negative` vs `Dropped below 0`), archived financial year sync, and an All Clear status strip when stock is healthy.
- **Header Notification Center Bell Icon & Modal** (`/api/notifications`): Live unread & hazard badge bell button in the Dashboard hero header, desktop sticky header, and mobile top bar opening a categorized modal (`All`, `Stock Hazards`, `Live Sales`, `Notices & System`) with per-user read-state isolation and automatic privacy-mode refresh.
- **Customer Locations JSON CRUD & Google Maps Delivery Routes** (`/routes`, `/api/locations`, `/api/routes`, `/customers/[code]`): Atomic JSON storage (`data/customer-locations.json`, `data/delivery-routes.json`), **Routes & maps** navigation menu, multi-customer route CRUD, Nearest-Neighbor + 2-opt **Auto-optimize order**, smart Google Maps URL & mobile `maps.app.goo.gl` short-link coordinate parser, live device GPS capture, embedded Google Maps preview, printable dispatch itinerary, and turn-by-turn **Our Shop → Customers → Our Shop** Google Maps navigation links.

---

## [1.2.0] - 2026-12-06

### Added
- **Enhanced Alerts & Limits and Security Hardening** (`Settings → Alerts & limits`, `Settings → Security`): Smart live-sale filtering (channel filter, minimum bill amount, VIP high-value badge, overnight quiet-hours chime mute), expanded business risk guardrails (min healthy margin %, price/cost drift %, overdue credit days, customer balance watch limit), 1-click security posture presets (`Balanced Shop`, `Strict Counter`, `Maximum Lockdown`), anti-leak diagonal `@username` screen watermark, browser print protection, password rotation reminders, viewer network IP allowlist fence, and live recent security events feed.
- **Whole-System Maintenance Mode** (`Settings → Maintenance`, `/maintenance`): 1-click enable/disable, custom headline, public message, optional expected return time, admin preview mode (`/maintenance?preview=1`), persistent admin banner, viewer/API 503 gating, and guaranteed zero-lockout admin access.
- **Shopfront Login Stage** (`/login`, `/setup`): Integrated the real M.K.C. Trade Center storefront photograph with GSAP aperture focus-in, Ken Burns parallax, interactive cursor daylight spotlight lens, sunlight glint sweep, and unobstructed "View shop" showcase mode.
- **Strategic Business Analysis** (`/analysis`): 5-pillar Executive Health Index (`0–100`), Quantified What-If Financial Levers, interactive Strategic Manager Playbook, Profit Bridge waterfall, Working Capital & GMROI/DIO/Cash Cycle panel, Wholesale Dealer vs. Retail Counter channel economics, Mon–Sun Trading Rhythm chart, Sales Returns tracking, Supplier GMROI/Strategic Roles, and per-chapter specialist takeaways.
- Semantic Versioning 2.0.0 release system (`src/lib/version.ts`, `CHANGELOG.md`, `scripts/bump-version.mjs`) with automatic build-time Git SHA & date injection in `next.config.ts`.
- Persistent footer with clickable release & build metadata dialog (`src/components/site-footer.tsx`) and version reporting in `/api/health`.
- Mobile Financial Year switcher and live BUSY freshness indicators inside the mobile shell.

### Changed
- Redesigned mobile app shell (`< lg`): floating frosted-glass bottom navigation dock with **Dashboard** placed first (`Dashboard · Customers · Prices · Sales · More`), active emerald icon pill, pending admin badge indicator, and 2-column tactile app-launcher drawer.
- Completed system-wide mobile, tablet, and compact-desktop responsiveness pass across all 31 pages and 71 components.

---

## [1.1.0] - 2026-12-06

### Added
- Dual-engine **Price & Cost Monitor** (`/price-monitor`) tracking automatic `Master1` edits and live BUSY `Tran2` GRN cost drift with interactive charts, watchlist, and CSV exports.
- Interactive Windows 11 portable deployment wizard (`setup-windows.bat` + `scripts/setup-windows.mjs`) for automated Node setup, SQL Server configuration/testing, and Cloudflare Tunnel setup.

### Changed
- Refactored all T-SQL queries for full Microsoft SQL Server 2008 R2 compatibility (removed SQL 2012+ `OFFSET/FETCH`, `CONCAT`, `DATEFROMPARTS`, and window frame clauses) and added `DB_LEGACY_TLS` support.

---

## [1.0.0] - 2026-12-06

### Added
- Initial production release of MKC Trade Center Back Office (portable native Windows deployment without Docker).
- Read-only BUSY SQL Server and MySQL mirror covering Dashboard, Sales, Payments, Vouchers, Customers, Price List, Items & Stock, Accounts & Ledgers, Customer Discounts, Analysis, and Financial Years.
- RBAC authentication, TOTP two-step verification, device approval workflow, Super Admin governance, privacy figure blur (`Ctrl+Shift+H`), live sales notifications, and Cloudflare Tunnel compatibility (`busy.mkctc.cc`).
