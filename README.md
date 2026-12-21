# MKC Trade Center POS Back Office

**Version:** `v1.5.1` · **Status:** Production-Ready Native Windows Deployment (No Docker Required)  
**Location:** No. 69, Kurunegala Road, Galgamuwa · **Credit:** Designed By [ArshaD AhameD](https://arshadahamed.com)

A fast, **strictly read-only** web back-office & business intelligence portal for the **BUSY Accounting** SQL Server database (`BusyComp0021_db12026`, compatible with **SQL Server 2008 R2 through SQL Server 2025** and optional MySQL/MariaDB mirror).

> **Zero Write Access Guarantee:** Every database query is verified by [`src/lib/sql-guard.ts`](src/lib/sql-guard.ts) and executed as read-only `SELECT` under `READ UNCOMMITTED`. Nothing in this web app can ever edit, delete, or lock BUSY desktop records.

---

## Quick Navigation

- [1. System URLs & Quick Reference](#1-system-urls--quick-reference)
- [2. Safely Updating an Existing Installation (Keep `.env.local` & Settings)](#2-safely-updating-an-existing-installation-keep-envlocal--settings)
- [3. First-Time Setup on a New Windows PC](#3-first-time-setup-on-a-new-windows-pc)
- [4. Environment Variables (`.env.local`)](#4-environment-variables-envlocal)
- [5. Daily Startup, Shutdown & Windows Boot Auto-Start](#5-daily-startup-shutdown--windows-boot-auto-start)
- [6. Maintenance Mode (Turn ON & Turn OFF)](#6-maintenance-mode-turn-on--turn-off)
- [7. Screens & Features Guide](#7-screens--features-guide)
- [8. Alerts, Limits & Security Controls](#8-alerts-limits--security-controls)
- [9. Versioning & Release Workflow](#9-versioning--release-workflow)
- [10. Optional MySQL / MariaDB Copy & Previous Financial Years](#10-optional-mysql--mariadb-copy--previous-financial-years)
- [11. Scripts & Project Map](#11-scripts--project-map)

Additional guides:
- [`PORTABLE_DEPLOYMENT.md`](PORTABLE_DEPLOYMENT.md) — Step-by-step portable Windows migration, SQL Server 2008 R2 TCP/IP setup & Cloudflare Tunnel checklist
- [`CHANGELOG.md`](CHANGELOG.md) — Full Semantic Versioning (`SemVer 2.0.0`) release history

---

## 1. System URLs & Quick Reference

| Purpose | URL / Path |
| --- | --- |
| **Local Dashboard** | `http://localhost:3002/dashboard` |
| **Public Dashboard (Cloudflare Tunnel)** | `https://busy.mkctc.cc/dashboard` |
| **Sign-In Screen** | `/login` (always open for administrators, even in Maintenance Mode) |
| **Maintenance Status Screen** | `/maintenance` (admins can preview anytime at `/maintenance?preview=1`) |
| **Readiness / Health JSON** | `/api/health` (returns HTTP `200`, `status`, `maintenance`, `version`) |
| **Runtime Secrets (Never in Git)** | `.env.local` |
| **Runtime App Data (Never in Git)** | `data\` (users, 2FA, devices, settings, price history, collections/cheques, day closes, quotes, supplier contacts/POs, customer locations, delivery routes & dispatches, AI chats, push log, activity log, branding) |

**Tech Stack:** Next.js 16 (App Router + Turbopack) · React 19 · TypeScript 5 · Tailwind CSS 4 · `mssql` (`tedious` for SQL login + `msnodesqlv8` for Windows Auth) · `mysql2` (optional copy) · `jose` JWT sessions · `bcryptjs` · Recharts · GSAP · Lucide icons.

---

## 2. Safely Updating an Existing Installation (Keep `.env.local` & Settings)

If this system is **already installed and configured** with your **Cloudflare Tunnel token**, **DeepSeek API key**, **SQL Server connection**, and **`SESSION_SECRET`**, you do **not** need to reconfigure anything when upgrading to newer code.

### Protected Files & Folders (Never Delete or Overwrite)

| File / Folder | What It Stores | Why You Must Keep It |
| --- | --- | --- |
| **`.env.local`** | `CLOUDFLARE_TUNNEL_TOKEN`, `DEEPSEEK_API_KEY`, SQL Server config, `SESSION_SECRET`, URLs | Keeping the same `SESSION_SECRET` preserves all existing 2FA secrets, approved devices, and encrypted keys without re-setup. |
| **`data\`** | `users.json`, `devices.json`, `settings.json`, `activity.jsonl`, `price-history.json`, `branding\`, `connection.json` | Holds all accounts, permissions, custom settings, uploaded logos, and tracked price history. |
| **`%USERPROFILE%\.cloudflared\`** | Cloudflare Tunnel config/credentials (if using named tunnel config) | Keeps your public domain (`busy.mkctc.cc`) routing intact. |

> **Recommended 2-second safety step before any update:** Copy `.env.local` and `data\` to a backup folder outside the project (for example `C:\MKC-Backup`).

### Method A — Updating via Git (Recommended & Safest)

Both `.env.local` and `data\` are listed in [`.gitignore`](.gitignore), so `git pull` **never touches or overwrites them**.

Open **PowerShell** in the installed project folder:

```powershell
# 1. Stop the running app (or close the start-busy-tunnel.bat window)
.\stop-app.bat

# 2. Pull the latest code from GitHub
git pull origin main

# 3. Install any updated dependencies and rebuild production bundle
npm install
npm run build

# 4. Restart the app and Cloudflare Tunnel
.\start-busy-tunnel.bat
```

*(If Git warns about a local edit to a tracked file such as `AGENTS.md`, run `git checkout -- .` first, then `git pull origin main`. This still never touches `.env.local` or `data\`.)*

### Method B — Manual Copy-Paste / USB / ZIP Overwrite (No Git on Target PC)

1. **Stop the running app** (`.\stop-app.bat` or close `start-busy-tunnel.bat`).
2. **Copy only the new source code** using PowerShell `robocopy`, which explicitly skips your existing `.env.local`, `data\`, `logs\`, `.next\`, and `node_modules\`:
   ```powershell
   robocopy "E:\new-mkc-code" "C:\MKC-POS" /E /XD data logs .next node_modules .git /XF .env .env.local
   ```
   *(Replace `E:\new-mkc-code` with your USB/extracted folder and `C:\MKC-POS` with your installed folder.)*
3. **Do NOT re-run `setup-windows.bat`** unless you intentionally want to change SQL Server or tunnel credentials.
4. **Install dependencies, rebuild, and start:**
   ```powershell
   npm install
   npm run build
   .\start-busy-tunnel.bat
   ```

> **Automatic Settings Upgrade:** New settings added in newer versions (such as Maintenance Mode, Risk Guardrails, or Security DLP options) are automatically merged with safe defaults on startup via `withDefaults()` in [`src/lib/store.ts`](src/lib/store.ts). Check the footer version badge on `/dashboard` to confirm the new version is live.

---

## 3. First-Time Setup on a New Windows PC

### Option A — Interactive Windows Setup Wizard (Recommended)

Double-click **`setup-windows.bat`** (or run `npm run setup` in PowerShell). The wizard guides you through:
1. Checking Node.js and installing dependencies (`npm install`)
2. Configuring SQL Server (supports **SQL Server 2008 R2** with Legacy TLS and newer SQL Server versions, SQL login or Windows auth)
3. Generating a secure `SESSION_SECRET` and writing `.env.local`
4. Running a live read-only database connectivity test
5. Optional Cloudflare Tunnel setup (`cloudflared`)
6. Building the production bundle (`npm run build`)

### Option B — Manual SQL Server Preparation (One Time)

1. Open **SQL Server Configuration Manager** → *SQL Server Network Configuration* → enable **TCP/IP**.
2. Open **TCP/IP → Properties → IP Addresses → IPAll**: clear *TCP Dynamic Ports* and set **TCP Port = `1433`**.
3. Restart the **SQL Server** service (and keep **SQL Server Browser** running if connecting by named instance).
4. Copy `.env.example` to `.env.local`, fill in your values (see [Section 4](#4-environment-variables-envlocal)), then run:
   ```powershell
   npm install
   npm run verify
   npm run build
   .\start-busy-tunnel.bat
   ```
5. Open `http://localhost:3002` — on first launch the app prompts you to create the **Super Administrator** account.

> For a least-privilege SQL Server login script, see [`sql/create-readonly-login.sql`](sql/create-readonly-login.sql).

---

## 4. Environment Variables (`.env.local`)

Start from [`.env.example`](.env.example). Never commit `.env.local` to Git.

| Variable | Example / Default | Purpose |
| --- | --- | --- |
| `DB_AUTH` | `sql` or `windows` | Authentication mode (`sql` uses `DB_USER` / `DB_PASSWORD`; `windows` uses ODBC Driver 18) |
| `DB_SERVER` | `localhost` or `192.168.1.10` | SQL Server hostname or IP |
| `DB_PORT` | `1433` | Fixed SQL TCP port (overrides `DB_INSTANCE` when set) |
| `DB_INSTANCE` | `SQLEXPRESS` / `SQLSERVER2025` | Named instance (leave `DB_PORT` empty to use instance name) |
| `DB_NAME` | `BusyComp0021_db12026` | BUSY company database name |
| `DB_USER`, `DB_PASSWORD` | `sa` / read-only login | SQL login credentials (only when `DB_AUTH=sql`) |
| `DB_LEGACY_TLS` | `true` (SQL 2008 R2) / `false` | Enables legacy TLS / unencrypted local fallback required by SQL Server 2008 R2 |
| `DB_ODBC_DRIVER` | `ODBC Driver 18 for SQL Server` | ODBC driver for `DB_AUTH=windows` |
| `PORT` | `3002` | Local HTTP port |
| `LOCAL_APP_URL` | `http://localhost:3002` | Local base URL |
| `PUBLIC_APP_URL` | `https://busy.mkctc.cc` | Public Cloudflare Tunnel URL |
| `SESSION_SECRET` | *(64+ random hex chars)* | Signs session cookies & encrypts 2FA/API secrets. **Never change after setup.** |
| `COOKIE_SECURE` | `true` (HTTPS) / `false` (LAN HTTP) | Sets `Secure` / `__Host-` cookie flags |
| `TRUST_PROXY` | `true` | Enables reading `X-Forwarded-*` & `CF-Connecting-IP` behind Cloudflare Tunnel |
| `SESSION_HOURS` | `12` | Default session lifetime (hours) |
| `DEEPSEEK_API_KEY` | `sk-...` *(optional)* | Powers daily BusyPos AI insights on the Dashboard (can also be saved encrypted in Settings) |
| `CLOUDFLARE_TUNNEL_TOKEN` | *(optional)* | Token used by `start-busy-tunnel.bat` if running a token-managed Cloudflare Tunnel |

---

## 5. Daily Startup, Shutdown & Windows Boot Auto-Start

| Action | Command |
| --- | --- |
| **Start Production App + Cloudflare Tunnel** | Double-click **`start-busy-tunnel.bat`** (or `.\start-busy-tunnel.bat`) |
| **Start Production App Only (LAN / Local)** | `.\start-app.ps1` (auto-builds if code changed, serves on port `3002`) |
| **Stop All App Processes Cleanly** | `.\stop-app.bat` (or close the launcher window) |
| **Development Mode (Coding Only)** | `npm run dev` (stop production app first; both use port `3002`) |
| **Verify Config & Database Connection** | `npm run verify` |

### Optional: Auto-Start When Windows Boots
Press `Win + R`, type `shell:startup`, and create a shortcut pointing to:
```bat
"<Path-To-Project>\start-busy-tunnel.bat" /no-browser
```

---

## 6. Maintenance Mode (Turn ON & Turn OFF)

Use **Maintenance Mode** during BUSY restores, stock counts, or upgrades to pause viewer & non-admin API access without stopping the server. **Administrators can never lock themselves out.**

### Turn ON
1. Open **Admin → Settings → Maintenance** (`/admin/settings?tab=maintenance`).
2. Customize the **Headline**, **Message**, and optional **Expected back** time.
3. Click **`Preview screen`** (`/maintenance?preview=1`) if desired, then click **`Turn ON maintenance mode`**.

### Turn OFF
- **Already signed in as Admin:** Click **`Manage / Turn off`** on the red top banner (shown on every page) → click **`Turn OFF & resume live`**.
- **Signed out / on another device:** Open **`/login`** (or click **`Administrator sign-in`** on the `/maintenance` screen), sign in with an **Administrator** account, then click **`Manage / Turn off` → `Turn OFF & resume live`**.
- **Emergency offline recovery (no browser):** Open `data\settings.json` in Notepad, set `"maintenance" → "mode" → "enabled": false`, and save. The system goes live immediately on the next request.

---

## 7. Screens & Features Guide

| Module | Route | Highlights |
| --- | --- | --- |
| **Dashboard** | `/dashboard` | Net sales, returns, purchases, receipts, daily charts, channel mix, payment split, stock health, **Stock Hazard Zone** (negative-stock sales), **Notification Center Bell & Modal**, quick links to **Close day** & **Auto-reorder**, BusyPos AI daily briefing |
| **Collections & Cheques** | `/collections` | `Tran3` credit aging workbench (`0–30` / `31–60` / `61–90` / `90+d`), unadjusted credits, follow-up & promise-to-pay CRM, 1-click **English & Sinhala WhatsApp reminders**, and **`CHQ IN HAND` Cheque/PDC Register** with automatic bank, cheque no. & maturity date parsing |
| **Daily Close & Z-Report** | `/close-day` | Per-counter Z-Report (`RETAIL 1–3`, `WHOLE SALE`, `VAN`), cashbook waterfall, interactive **LKR note denomination counter**, live over/short variance, 30-day archive, A4 print & WhatsApp closing summary |
| **Quotations & Cart** | `/quotes` | Multi-item pro-forma quote builder (`QT-YYYY-####`) with **bilingual English + Sinhala (`NameSL`) search**, automatic customer last BUSY discount lookup, main/loose unit switching, A4 print & EN/SI WhatsApp quote export |
| **Suppliers & Auto-Reorder** | `/suppliers`, `/suppliers/reorder` | Sundry Creditors (`Group 117`) hub, `Tran3` payables aging & due calendar, local **Supplier Rep Contacts**, and 30d/90d velocity **Auto-Reorder PO Engine** (`PO-YYYY-####`, A4 print & WhatsApp PO) |
| **Routes, Maps & Dispatch** | `/routes` | **Customer GPS Locations** & **Delivery Routes** CRUD, Google Maps optimizer & shop round-trip navigation, plus **Live Delivery Dispatch**, **Warehouse Van Load Pick-List**, stop-by-stop POD/collection check-in & BUSY receipt reconciliation |
| **Strategic Analysis** | `/analysis` | 5-pillar Executive Health Scorecard (`0–100`), Quantified What-If Financial Levers, **Strategic Manager Playbook**, **Apriori Market Basket Analysis** (`L2`/`L3` bundles & counter recommender), **Yala / Maha Agricultural Seasonal Planner** (cross-FY YoY, 45-day stock-up radar & lost-season dealer rescue), Working Capital/GMROI, RFM & aging |
| **Ask BusyPos AI Copilot** | `Alt+A` (Admin) | Multi-turn conversational executive copilot in **English, සිංහල, or தமிழ்** grounded in 8 strictly read-only BUSY business tools with customer-name anonymization & per-user chat history |
| **Price & Cost Monitor** | `/price-monitor` | Automatic `Master1` price/cost edit tracking + live BUSY `Tran2` GRN purchase cost drift, interactive Recharts history charts, watchlist, margin impact & CSV export (cost data strictly admin-only) |
| **Customers** | `/customers` | Search by name/phone/town, balances owed, ageing, 1-click **WhatsApp reminders**, **Delivery GPS Location** pin/map card, per-item last invoice price/discount history, print & CSV |
| **Price List & Quick Lookup** | `/price-list` (`Alt+P`) | Retail/wholesale/loose prices with **English + Sinhala (`NameSL`) display toggle**, inline **Deactivated / Blocked** badges, **Offline Price List PWA Snapshot** (cost-free IndexedDB cache), hold-to-reveal cost code (`0–9` cipher) & customer discount lookup |
| **Sales & Payments** | `/sales`, `/payments` | Full invoice list & voucher detail with 1-click **EN/SI WhatsApp invoice summary**, tender mix (Cash/Card/Cheque/Credit), receipts & cashflow ledger |
| **Purchases & Returns** | `/vouchers` | GRN purchases, sales returns, purchase returns, stock journals |
| **Items & Stock** | `/items` | Bilingual English + **Sinhala (`NameSL`)** search & display, inline **Deactivated / Blocked / Below-cost** badges, bag/kilo conversions, movement ledger, price history & top buyers |
| **Accounts & Ledgers** | `/accounts` | Customer/supplier/ledger balances, passbook statements & pending bills |
| **Customer Discounts** | `/reports/customer-discounts` | Matrix of customer × product discounts with configurable per-customer red-flag limits and A4 print studio |
| **Financial Years** | `/years` | Switch cleanly between previous BUSY financial-year databases (read-only) and power cross-FY Yala/Maha comparisons |
| **Mobile App Shell** | `< 1024px` | Floating frosted-glass bottom dock with **Dashboard first** (`Dashboard · Customers · Prices · Sales · More`), 2-column tactile app launcher sheet, mobile FY switcher & live data freshness |
| **Administration** | `/admin/*` | **POS Audit Watchdog** (`/admin/audit`), **BUSY Data Health Center** (`/admin/data-health`), Users & RBAC, Device approval fleet, Activity log, Database/MySQL/Backup restore, Settings Studio (**Telegram/Webhook Owner Push & 8:00 PM Daily Digest**, Offline Price PWA policy) |

---

## 8. Alerts, Limits & Security Controls

Configured under **Admin → Settings**:

### Alerts & Limits (`?tab=alerts`)
- **Negative Stock Hazard Warning Alarm:** Real-time BUSY invoice watcher that triggers a flashing industrial caution hazard banner, continuous repeating siren or triple-klaxon burst with instant **Silence** / **Ack** controls, optional OS desktop toast notifications, Activity log recording, configurable **Dashboard Stock Hazard Zone** lookback window, deficit threshold, quiet hours, and live alarm test button.
- **Header Notification Center:** Global bell icon & modal across the Dashboard hero, desktop top header, and mobile top bar unifying negative-stock hazards, live sales, shop notices, and system alerts with per-user read tracking.
- **Live Sales Notifications:** Real-time BUSY invoice popups with check interval, audience, **channel filter** (All / Dealers / Counter), **minimum bill amount filter (LKR)**, **VIP High-Value highlight badge (LKR)**, **quiet-hours chime mute** (`Asia/Colombo`), and live preview test button.
- **Discount Limits:** Global default and per-customer max discount % ceilings flagged across Discounts reports & Quick Lookup.
- **Business Risk & Stock Guardrails:** Configurable Restock warning days, Slow/dead stock idle days, **Minimum healthy margin %** (drives Analysis & Playbook alerts), **Price/cost drift alert %**, **Overdue receivables alert days**, and **Customer credit watch limit (LKR)**.

### Security (`?tab=security`)
- **1-Click Security Profiles:** Instantly apply **Balanced Shop**, **Strict Counter (Recommended)**, or **Maximum Lockdown** presets (with anti-lockout 2FA guard).
- **Authentication & Sessions:** `bcryptjs` hashes, TOTP 2FA (Google/Microsoft Authenticator + 8 one-time recovery codes), device approval tied to SHA-256 device cookies, brute-force lockouts, single active session toggle, minimum password length (10–24 chars), **password rotation reminders** (90/180/365 days), and emergency global sign-out kill-switch.
- **Data-Leak Protection (DLP):** Bulk CSV export policy (`everyone / admins / disabled`), **browser printing & PDF policy**, **anti-leak diagonal `@username` screen watermark** (traceable phone photos/screenshots), and **`Ctrl + Shift + H` Hide Figures** privacy blur (password required to unblur).
- **Viewer Access Fences:** Shop **sign-in hours** (time + weekday schedule) and **Network IP Allowlist** (exact IP or LAN subnet prefix like `192.168.1.`) — administrators always bypass both.
- **Live Posture Scorecard & Security Feed:** Real-time `0–100` posture score and recent security audit stream.

---

## 9. Versioning & Release Workflow

This project follows **Semantic Versioning 2.0.0** (`MAJOR.MINOR.PATCH`). `package.json` is the single source of truth: `next.config.ts` automatically bakes the version, short Git commit SHA, and build date into the persistent footer ([`src/components/site-footer.tsx`](src/components/site-footer.tsx)) and `/api/health`.

To cut a new release:

```powershell
# 1. Bump version (updates package.json, package-lock.json, and CHANGELOG.md)
npm run version:patch   # Bug fixes (e.g. 1.2.0 -> 1.2.1)
npm run version:minor   # New features (e.g. 1.2.0 -> 1.3.0)
npm run version:major   # Breaking changes (e.g. 1.2.0 -> 2.0.0)

# 2. Add release highlights in CHANGELOG.md and src/lib/version.ts (RELEASE_HISTORY)
# 3. Verify & build
npx tsc --noEmit
npm run lint
npm test
npm run build

# 4. Commit, tag, and push
git add -A
git commit -m "Release vX.Y.Z: <summary>"
git tag -a vX.Y.Z -m "vX.Y.Z: <summary>"
git push origin main --follow-tags
```

---

## 10. Optional MySQL / MariaDB Copy & Previous Financial Years

- **MySQL / MariaDB Mirror (`Admin → Database & data → MySQL copy`):** Optionally copies BUSY's read-only tables into MySQL 8.0+ / MariaDB 10.6+ (atomic table swap via `RENAME`, zero half-copied reads, T-SQL auto-translated via [`src/lib/tsql-mysql.ts`](src/lib/tsql-mysql.ts), scheduled refresh supported). Switch back to live SQL Server anytime with 1 click.
- **Previous Financial Years (`/years`):** Link earlier BUSY financial-year databases on the same SQL Server or restore from backup files into separate databases without touching the active financial year.

---

## 11. Scripts & Project Map

### NPM & Windows Scripts

| Command / File | Description |
| --- | --- |
| `setup-windows.bat` / `npm run setup` | Interactive first-time Windows 11 & SQL Server setup wizard |
| `start-busy-tunnel.bat` | Production launcher for the web server + Cloudflare Tunnel |
| `stop-app.bat` | Cleanly stops running web app / tunnel processes |
| `start-app.ps1` | Builds (if changed) and starts Next.js production server on port `3002` |
| `npm run verify` | Validates `.env.local`, SQL Server reachability, and read-only access |
| `npm run demo:seed` | Creates & seeds isolated `BusyComp_Demo_2026` demo DB, backs up live `data/`, and switches to Demo Mode (demo `admin` / `staff` with one-time random passwords printed by the seeder; refuses while real accounts exist unless `--replace-live-users` is added) |
| `npm run demo:sandbox` | Populates isolated `data/demo/` & `data/demo/.baseline/` JSON fixtures for per-session Super Admin Demo Mode approvals |
| `npm run demo:sale` | Inserts one fresh demo sale into `BusyComp_Demo_2026` to trigger the live New Sale popup & Windows notification |
| `npm run demo:restore-live` | Restores your backed-up live `data/` files and switches back to the untouched live BUSY database |
| `npm test` | Runs automated unit test suite (SQL guard, auth, crypto, CSV, Price Monitor, Analysis, IP fence, SemVer sync) |
| `npm test -- --live http://127.0.0.1:3002` | Runs unit tests plus live HTTP, auth, API, health & Cloudflare header checks |
| `npm run version:patch\|minor\|major` | Bumps SemVer version across `package.json`, `package-lock.json`, and `CHANGELOG.md` |

### Key Project Directories

| Path | Responsibility |
| --- | --- |
| `src/app/(app)/` | Authenticated back-office screens & shared shell (`layout.tsx`) |
| `src/app/login/`, `src/app/setup/`, `src/app/maintenance/` | Public sign-in, first-run Super Admin setup & Maintenance Mode screens |
| `src/app/api/` | Protected API endpoints (`/api/health`, `/api/sales/live`, `/api/price-monitor`, `/api/quick-lookup`, `/api/export/*`, `/api/admin/*`) |
| `src/lib/queries/` | All read-only BUSY SQL queries (SQL Server 2008 R2+ & MySQL compatible) |
| `src/lib/analysis.ts` | Strategic Business Analysis engine (Health Scorecard, GMROI, Playbook) |
| `src/lib/auth/` | Session cookies, TOTP 2FA, device approvals, lockouts, hours & IP fence |
| `src/lib/store.ts` | Isolated JSON/JSONL persistence layer inside `data/` |
| `src/lib/version.ts` | Centralized SemVer metadata & release history |
| `src/proxy.ts` | Next.js 16 request gate & redirect handling |
| `public/images/` | Self-hosted storefront & UI imagery (`mkc-shopfront.jpg`) |
