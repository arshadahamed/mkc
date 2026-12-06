# MKC Trade Center Back Office — Portable Windows Deployment Guide

This guide explains how to copy **MKC Trade Center Back Office** to another Windows computer, connect it safely to your existing live **BUSY Accounting** SQL Server database (read-only), and run both the local dashboard (`http://localhost:3002/dashboard`) and the public Cloudflare Tunnel (`https://app.mkctc.cc/dashboard`) using native Windows tools — **no Docker, Kubernetes, containers, or virtual machines required**.

---

## 1. Required Windows Software

Install these lightweight native Windows prerequisites on the destination computer:

| Software | Purpose | Required? |
|---|---|---|
| **Windows 10 / 11 (64-bit)** or Windows Server 2019+ | Host operating system | Required |
| **Node.js (v20 LTS or newer, 64-bit)** | Runs the Next.js production server | Required |
| **Microsoft ODBC Driver 18 for SQL Server** (or Driver 17) | Required **only** if using Windows Authentication (`DB_AUTH=windows`) | Required for Windows Auth |
| **Cloudflare Tunnel (`cloudflared`)** | Exposes `localhost:3002` securely at `https://app.mkctc.cc/dashboard` | Required for public HTTPS access |
| **Microsoft Visual C++ Redistributable (x64)** | Runtime dependency for `msnodesqlv8` / ODBC Driver 18 | Usually pre-installed with ODBC Driver |

> **Note:** You do **not** need Docker, PM2, NSSM, IIS, Nginx, or a new database server. The app connects directly to your existing SQL Server instance holding the BUSY database.

---

## 2. Required Node.js Version

- **Minimum**: Node.js **20.x LTS** (64-bit Windows installer from [nodejs.org](https://nodejs.org)).
- **Recommended**: Node.js **20 LTS** or **22 LTS** (verified also on Node.js 25).
- Verify after installation by opening **PowerShell** or **Command Prompt**:
  ```powershell
  node -v
  npm -v
  ```

---

## 3. How to Copy the Project to Another Windows Computer

You can copy the `web` folder to **any drive or directory** on the destination PC (for example, `C:\MKC-BackOffice` or `D:\MKC\web`). No drive letters or absolute paths are hardcoded in the application.

### What TO Copy
Copy the entire `web` folder **including**:
- `src/` (application source)
- `public/` (icons, login artwork, service worker)
- `scripts/` (`verify-setup.mjs`, `test-app.mjs`, `generate-lottie-icons.mjs`)
- `sql/` (`create-readonly-login.sql`)
- `package.json` and `package-lock.json`
- `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`
- `.env.example`
- `start-busy-tunnel.bat`, `stop-busy-tunnel.bat`, `start-app.ps1`
- `README.md`, `PORTABLE_DEPLOYMENT.md`
- **Optional — existing users, devices, branding, and settings**: Copy `data/` **only if** you want to migrate existing logins, approved devices, company logo, and app settings. If you copy `data/`, you **must** keep the **exact same `SESSION_SECRET`** in `.env.local` so encrypted TOTP/AI/DB secrets decrypt properly. If you want a fresh user setup on the new PC, leave `data/` out and the app will guide you through `/setup` on first visit.
- **Optional — backup restore scripts**: Only if you use the Admin → *Backups & restore* feature, also copy the sibling `sync/` folder next to `web/` and update `WorkDir` and `StatusFile` inside `sync\viewer.config.json` to match the new PC's paths.

### What NOT to Copy (Exclude)
- `node_modules/` (reinstall cleanly on the destination PC with `npm ci` so native `msnodesqlv8` binaries match that computer)
- `.next/` (rebuild cleanly on the destination PC with `npm run build`)
- `logs/` (machine-specific runtime logs and PID files)
- `.env.local` (create fresh from `.env.example` on the destination PC; **never email or upload `.env.local`**)
- `tsconfig.tsbuildinfo` (temporary compiler cache)
- `.git/` (optional; not required for runtime)

---

## 4. How to Install Dependencies & Build

Open **PowerShell** in the copied project folder (for example `C:\MKC-BackOffice`):

```powershell
cd C:\MKC-BackOffice
npm ci
npm run build
```

- `npm ci` installs the exact tested dependency versions from `package-lock.json`.
- `npm run build` compiles the optimized production build into `.next/`.

---

## 5. How to Configure Environment Variables

1. Copy `.env.example` to `.env.local`:
   ```powershell
   Copy-Item .env.example .env.local
   ```
2. Generate a strong random `SESSION_SECRET` (64 hex characters):
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   > **Important:** If you copied the existing `data/` folder from the old PC (to preserve TOTP 2FA secrets or saved encrypted keys), reuse the original `SESSION_SECRET` instead of generating a new one.
3. Open `.env.local` in Notepad and configure these key settings:

| Variable | Recommended Value | Purpose |
|---|---|---|
| `DB_AUTH` | `windows` or `sql` | `windows` for local SQL Server; `sql` when connecting over LAN to another PC |
| `DB_SERVER` | `localhost` or ERP PC name/IP | SQL Server hostname or IP |
| `DB_INSTANCE` | e.g. `SQLSERVER2025` or `BUSY2008` | Named instance (leave `DB_PORT` blank if using dynamic port) |
| `DB_PORT` | `1433` (or empty) | Fixed TCP port (overrides `DB_INSTANCE` when set) |
| `DB_NAME` | `BusyComp0021_db12026` | Your existing BUSY company database name |
| `DB_USER` / `DB_PASSWORD` | *(only if `DB_AUTH=sql`)* | Read-only SQL login credentials |
| `APP_PORT` | `3002` | Local HTTP port (`http://localhost:3002/dashboard`) |
| `LOCAL_APP_URL` | `http://localhost:3002` | Canonical local origin |
| `PUBLIC_APP_URL` | `https://app.mkctc.cc` | Canonical public production origin |
| `APP_DASHBOARD_PATH` | `/dashboard` | Dashboard route opened by launcher |
| `SESSION_SECRET` | *(64-char random string)* | Signs session JWTs & encrypts saved secrets |
| `TRUST_PROXY` | `true` | Required behind Cloudflare Tunnel so HTTPS redirects and real client IPs work properly |
| `COOKIE_SECURE` | `false` (or `true` if HTTPS-only) | Keep `false` if counter PCs/phones access via plain HTTP LAN IP (`http://192.168.x.x:3002`). Set `true` if everyone uses HTTPS or Chrome/Edge `localhost` only. |
| `CLOUDFLARE_TUNNEL_MODE` | `token` or `config` | `token` for Zero Trust token file; `config` for local `config.yml` |
| `CLOUDFLARE_TUNNEL_NAME` | `busy` (or `mkctc`) | Name of the tunnel to manage |

---

## 6. How to Connect to the Existing Production Database Safely

> **Database Safety Guarantee:** MKC Back Office is strictly **read-only**. Every query runs under `READ UNCOMMITTED` (never locks BUSY desktop billing), and `src/lib/sql-guard.ts` blocks `INSERT` (except table variables), `UPDATE`, `DELETE`, `DROP`, `ALTER`, `TRUNCATE`, `EXEC`, and `RESTORE` before any SQL leaves the app. No migrations or test seeds are ever executed.

### Option A — SQL Server on the Same Computer (Windows Authentication)
1. Ensure **TCP/IP** is enabled in *SQL Server Configuration Manager* → *SQL Server Network Configuration* → *Protocols* → **TCP/IP = Enabled** (set TCP Port `1433` under *IPAll* and restart SQL Server).
2. Confirm your Windows login has `db_datareader` (or `sysadmin`) access to `BusyComp0021_db12026`.
3. In `.env.local`, set `DB_AUTH=windows`, `DB_SERVER=localhost`, `DB_PORT=1433`, `DB_NAME=BusyComp0021_db12026`, `DB_ODBC_DRIVER=ODBC Driver 18 for SQL Server`.

### Option B — SQL Server on Another PC on the Shop Network (Recommended: Read-Only SQL Login)
1. On the ERP/SQL Server PC, open **SSMS** and ensure *Server Properties* → *Security* is set to **SQL Server and Windows Authentication mode** (restart SQL Server if changed).
2. Open `sql\create-readonly-login.sql`, replace `'CHANGE-ME-Strong#Password1'` with a strong password, and run it against your BUSY database. This creates `mkc_webapp` with **only** `db_datareader` and explicit `DENY` on all write operations.
3. On the ERP PC's Windows Firewall, allow inbound **TCP 1433** (and **UDP 1434** if using a named instance without a fixed port).
4. In `.env.local` on the web PC, set:
   ```ini
   DB_AUTH=sql
   DB_SERVER=ERP-PC-NAME-OR-IP
   DB_PORT=1433
   DB_NAME=BusyComp0021_db12026
   DB_USER=mkc_webapp
   DB_PASSWORD=your-strong-password
   ```
5. Alternatively, after starting the app, an administrator can test and switch SQL Server connections visually under **Admin → Database & data → Change connection** (passwords are encrypted with AES-256-GCM in `data/connection.json`).

---

## 7. How to Verify the Database Connection

Before starting the server, run the built-in read-only verification command:

```powershell
npm run verify
```

Expected output:
- `[PASS]` Node.js runtime
- `[PASS]` `.env.local` & `SESSION_SECRET`
- `[PASS]` Dependencies & Production build (`.next`)
- `[PASS]` `cloudflared` binary & token/config
- `[PASS]` SQL Server read-only check — shows SQL Server name, database name (`BusyComp0021_db12026`), login, voucher count, and latest voucher date.

To run offline checks without touching SQL Server:
```powershell
npm run verify -- --no-db
```

---

## 8. How to Configure Cloudflare Tunnel

Install `cloudflared` for Windows (`winget install Cloudflare.cloudflared` or official MSI installer).

### Mode 1 — Remotely Managed Tunnel Token (Recommended, Default)
1. In Cloudflare Zero Trust → **Networks → Tunnels**, ensure your tunnel's Public Hostname (`app.mkctc.cc`) points its Service to:
   ```
   http://localhost:3002
   ```
2. Copy the tunnel token and save it as a single line into:
   ```
   %USERPROFILE%\.cloudflared\busy.token
   ```
   (Or set a custom path via `CLOUDFLARE_TOKEN_FILE` in `.env.local`.)
3. Keep `CLOUDFLARE_TUNNEL_MODE=token` and `CLOUDFLARE_TUNNEL_NAME=busy` in `.env.local`.
   - `start-busy-tunnel.bat` passes `--token-file` to `cloudflared`, so **the secret token never appears in the terminal or Windows Task Manager command lines**.

### Mode 2 — Locally Managed Tunnel (`config.yml`)
If migrating the existing `mkctc` tunnel (`188dafd1-...`) using `config.yml`:
1. Copy `cert.pem`, `<tunnel-id>.json`, and `config.yml` into `%USERPROFILE%\.cloudflared\` on the new PC.
2. Edit `%USERPROFILE%\.cloudflared\config.yml`:
   - Update `credentials-file:` to the new PC's `C:\Users\<YourUser>\.cloudflared\<tunnel-id>.json` path.
   - Ensure the ingress points to port `3002`:
     ```yaml
     ingress:
       - hostname: app.mkctc.cc
         service: http://localhost:3002
       - service: http_status:404
     ```
3. In `.env.local`, set:
   ```ini
   CLOUDFLARE_TUNNEL_MODE=config
   CLOUDFLARE_TUNNEL_NAME=mkctc
   ```

> **Note:** Never run two different PCs with the same tunnel pointing to different databases unless intended. When cutting over `app.mkctc.cc` to the new PC, stop the old PC's tunnel first.

---

## 9. How to Start the Application

Double-click **`start-busy-tunnel.bat`** (or run it from Command Prompt / PowerShell):

```bat
start-busy-tunnel.bat
```

### Supported Startup Flags
- `start-busy-tunnel.bat` — Starts the production server on port `3002`, waits for `/api/health` to return HTTP 200, starts Cloudflare Tunnel, and opens `http://localhost:3002/dashboard`.
- `start-busy-tunnel.bat /no-browser` — Starts silently without opening a browser (ideal for Windows Startup or Task Scheduler).
- `start-busy-tunnel.bat /restart` — Gracefully stops the existing port `3002` server and tunnel, then starts fresh.
- `start-busy-tunnel.bat /local-only` — Starts only the local server (`http://localhost:3002/dashboard`) without launching Cloudflare Tunnel.

### Optional: Auto-Start When Windows Signs In
1. Press **Win + R**, type `shell:startup`, and press **Enter**.
2. Right-click inside the Startup folder → **New → Shortcut**.
3. Target:
   ```
   "C:\MKC-BackOffice\start-busy-tunnel.bat" /no-browser
   ```
   *(Replace `C:\MKC-BackOffice` with your actual folder path.)*

---

## 10. How to Stop the Application

Double-click **`stop-busy-tunnel.bat`** (or run it in a terminal):

```bat
stop-busy-tunnel.bat
```

- Sends a graceful window close signal first (up to 5 seconds), then terminates cleanly if needed.
- Stops **only** the configured `APP_PORT` server and its managed tunnel — unrelated Node processes or other Cloudflare tunnels on the computer are left untouched.

---

## 11. Troubleshooting Common Startup Issues

| Symptom | Cause & Fix |
|---|---|
| `Node.js was not found on PATH` | Install Node.js 20 LTS (64-bit) and open a new terminal window. |
| `Missing .env.local` | Copy `.env.example` to `.env.local` and fill in `DB_*` and `SESSION_SECRET`. |
| `Dependencies are missing` | Run `npm ci` inside the project folder. |
| `Port 3002 is already in use` | Run `stop-busy-tunnel.bat` first, or check which process holds port 3002 (`Get-NetTCPConnection -LocalPort 3002`). |
| `Can't reach SQL Server` / `ECONNREFUSED` | Enable TCP/IP in SQL Server Configuration Manager, verify TCP port 1433, restart SQL Server, and run `npm run verify`. |
| `ODBC driver not found` (`DB_AUTH=windows`) | Install *Microsoft ODBC Driver 18 for SQL Server* (x64) or set `DB_ODBC_DRIVER=ODBC Driver 17 for SQL Server` (or switch to `DB_AUTH=sql`). |
| Login succeeds locally but loops on LAN IP (`192.168.x.x`) | Set `COOKIE_SECURE=false` in `.env.local` and restart (`start-busy-tunnel.bat /restart`). |
| Public `https://app.mkctc.cc/dashboard` shows Cloudflare 502/530 | Verify `start-busy-tunnel.bat` is running, `http://localhost:3002/api/health` returns `200`, and Cloudflare Tunnel ingress points to `http://localhost:3002`. |
| Build fails after copying `node_modules` | Delete `node_modules` and `.next`, then run `npm ci` and `npm run build`. |

---

## 12. How to Verify Local & Public Dashboard Access

1. **Automated live verification** (while the app is running):
   ```powershell
   npm test -- --live http://localhost:3002
   ```
   Checks `/api/health`, `/dashboard` auth redirect, deep-link query preservation, security headers, PWA manifest (`start_url: "/dashboard"`), API 401 behavior, and Cloudflare Tunnel HTTPS header handling.
2. **Local browser test**:
   - Open `http://localhost:3002/dashboard` → redirects to `/login?next=%2Fdashboard` → sign in → lands directly on `http://localhost:3002/dashboard`.
   - Refresh the browser (`F5`) on `/dashboard` and change the date period — confirm deep links stay on `/dashboard?from=...&to=...`.
3. **Public browser test** (requires active Cloudflare Tunnel & DNS):
   - Open `https://app.mkctc.cc/dashboard` → redirects over HTTPS to `https://app.mkctc.cc/login?next=%2Fdashboard` → sign in → lands on `https://app.mkctc.cc/dashboard`.

---

## 13. How to Update the Application Safely

1. Stop the app:
   ```bat
   stop-busy-tunnel.bat
   ```
2. Back up your `data\` folder and `.env.local` file to a safe backup location.
3. Copy the updated source files (`src/`, `public/`, `scripts/`, `package.json`, `package-lock.json`, `next.config.ts`, batch/PS1 scripts) — **do not overwrite `.env.local` or `data\`**.
4. Reinstall dependencies (if `package-lock.json` changed) and rebuild:
   ```powershell
   npm ci
   npm run build
   npm test
   npm run verify
   ```
5. Start the application:
   ```bat
   start-busy-tunnel.bat
   ```

---

## 14. Backup & Recovery Procedures

### Critical Files to Back Up Regularly
1. **`data\` folder** — contains `users.json`, `devices.json`, `settings.json`, `activity.jsonl`, `years.json`, `branding\`, and optional `connection.json` / `mysql.json`.
2. **`.env.local`** — contains `SESSION_SECRET` and database connection settings (store encrypted/offline; needed to decrypt secrets inside `data\`).
3. **`%USERPROFILE%\.cloudflared\`** — tunnel token file (`busy.token`) or tunnel credentials (`config.yml` + `<id>.json`).
4. **Settings JSON Backup** — Admins can also export settings anytime from **Admin → Settings → Maintenance → Download settings backup**.

### Recovery Steps
- **If settings were misconfigured**: Restore from **Admin → Settings → Maintenance → Restore settings**, or copy the automatic pre-restore snapshot from `data\backups\`.
- **If the app fails to start after an update**:
  1. Run `stop-busy-tunnel.bat`.
  2. Restore the backed-up `src/`, `package*.json`, and `data/` files.
  3. Run `npm ci` and `npm run build`.
  4. Run `npm run verify` and `start-busy-tunnel.bat`.
- **Note on BUSY Accounting Data**: Because this application never writes to SQL Server, no app failure can corrupt your BUSY accounting database.
