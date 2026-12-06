# MKC Back Office

A read-only web viewer for the **BUSY Accounting** company database (`BusyComp0021_db12026`):
sales invoices, purchases and returns, items and stock, customer/supplier ledgers and a
customer-by-product discount report, behind a user login with an admin panel.

Stack: Next.js 16 (App Router) · React 19 · Tailwind CSS 4 · `mssql` (msnodesqlv8 for Windows auth, tedious for SQL logins) · `jose` sessions ·
`bcryptjs` · Recharts · lucide icons.

The database analysis this app is built on is in [`../docs/DATABASE_ANALYSIS.md`](../docs/DATABASE_ANALYSIS.md).

## 1. Prepare SQL Server (one time)

The Node driver talks to SQL Server over TCP/IP, which is **off** by default.

1. Open **SQL Server 2025 Configuration Manager** → _SQL Server Network Configuration_ →
   _Protocols for SQLSERVER2025_ → right-click **TCP/IP** → **Enable**.
2. (Recommended) TCP/IP → _Properties_ → _IP Addresses_ → **IPAll**: clear _TCP Dynamic Ports_,
   set _TCP Port_ = `1433`.
3. _SQL Server Services_ → restart **SQL Server (SQLSERVER2025)**.
4. Keep **SQL Server Browser** running if you connect by instance name instead of a port.

By default the app signs in with **Windows authentication**: it connects as the Windows account that runs `npm run dev` / `npm run start` (through the installed _ODBC Driver 18 for SQL Server_), so no database password is stored anywhere. If you later run the app under a different account (for example as a Windows service), give that account a SQL Server login with `db_datareader` on the BUSY database. To use a SQL Server login instead, set `DB_AUTH=sql` and fill `DB_USER` / `DB_PASSWORD`; [`sql/create-readonly-login.sql`](sql/create-readonly-login.sql) creates a read-only one.

## 2. Configure

After the first start an administrator can change the database connection on **Admin → Database & data → Database connection** (find SQL Servers on the network, Windows authentication or SQL login, database list, optional connection string). Those settings are saved in `data/connection.json` and override the `DB_*` values below, which remain the fallback (**Use .env.local settings**). See `docs/BACKUP_SYNC.md` for connecting to the ERP PC directly.

Edit `.env.local` (a template is in `.env.example`):

| Variable                 | Meaning                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| `DB_AUTH`                | `windows` (default, no password) or `sql` (uses `DB_USER` / `DB_PASSWORD`)                 |
| `DB_ODBC_DRIVER`         | ODBC driver for Windows authentication, `ODBC Driver 18 for SQL Server`                    |
| `DB_SERVER`              | `localhost` or the PC name / IP of the SQL Server                                          |
| `DB_INSTANCE`            | `SQLSERVER2025` (leave `DB_PORT` empty to use this)                                        |
| `DB_PORT`                | `1433` if you fixed the port in step 1.2 (overrides the instance name)                     |
| `DB_NAME`                | `BusyComp0021_db12026`                                                                     |
| `DB_USER`, `DB_PASSWORD` | only for `DB_AUTH=sql`                                                                     |
| `SESSION_SECRET`         | long random text; changing it signs everybody out                                          |
| `COOKIE_SECURE`          | `true` only when served over HTTPS                                                         |
| `SESSION_HOURS`          | how long a sign-in lasts (default 12)                                                      |
| `TRUST_PROXY`            | `true` only behind a reverse proxy you control; lets the activity log show real client IPs |

## 3. Run

```powershell
npm install
npm run dev          # development, http://localhost:3002
```

For daily use on the shop network, always run the **production build**. It is several times faster than `npm run dev` (pages
typically load in 0.1–0.5 s the first time and 15–80 ms after that):

```powershell
.\start-app.ps1            # builds if the code changed, then serves on port 3002
```

(The same as `npm run build` then `npm run start -- -H 0.0.0.0 -p 3002`.) Stop `npm run dev` first; both can't use port 3002.

### Auto-start

For full portable deployment instructions on another Windows computer (including database verification, Cloudflare Tunnel setup, and startup automation), see [`PORTABLE_DEPLOYMENT.md`](PORTABLE_DEPLOYMENT.md).

An optional Windows scheduled task, **MKC Back Office**, can run `start-app.ps1 -Port 3002 -Log` hidden after your Windows account signs in, writing `logs\app-YYYY-MM-DD.log` (two weeks kept).

```powershell
Start-ScheduledTask -TaskName "MKC Back Office"        # start it now (stop npm run dev first)
Stop-ScheduledTask -TaskName "MKC Back Office"         # stop it
Get-ScheduledTaskInfo -TaskName "MKC Back Office"      # last run and result
Unregister-ScheduledTask -TaskName "MKC Back Office"   # remove auto-start
```

To have it start at boot before anyone signs in, open Task Scheduler as an administrator, edit the task, choose
"Run whether user is logged on or not" and enter the Windows password there.

### Speed

- Results are cached until BUSY's data changes: a cheap "data version" (voucher counts, highest voucher, total of all
  vouchers, latest master change) is checked at most every 20 seconds, and any change empties the cache. Entries also expire
  after 5 minutes; restores and connection changes clear it.
- The dashboard runs its queries as five parallel batches; two database connections stay open; long lists are paged.
- A loading screen appears the moment a link is clicked.

On first visit the app asks you to **create the administrator**. After signing in, people land on the Customers screen. That admin then adds the other
people under _Users & access_ and ticks which screens each viewer can open.

## Screens

| Screen              | What it shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Customers**       | Search customers by name/phone/town, sort by who owes most. The customer card shows the balance owed now (with unpaid bills and on-account payments), last payment, and for every product they bought: last bill, list price, discount %, discount per unit, discount amount, net rate, today's retail/wholesale price and whether the discount changed since the bill before. Latest bills with their discounts. Print and CSV export                                                                                                                                                                                         |
| **Price list**      | Current retail and wholesale prices, filter by supplier/brand, in-stock only, print-ready (all rows) and CSV export. Purchase price can be shown by administrators only                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Dashboard           | Net sales, returns, purchases, receipts; daily sales/returns chart; sales by counter; payment split (cash/card/cheque/credit); stock health; top items and customers                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Sales invoices      | Every POS/wholesale bill with filters; bill detail with items, list price, discount, net rate, payment, accounting entries and BUSY audit trail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Purchases & returns | GRN purchases, sales returns, purchase returns, receipts, stock journals                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Items & stock       | Prices, units, supplier, current stock and value; per-item movement ledger with running balance and top buyers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Search → Products   | For people with Items & stock: what the matching products sold on sales bills in one day, month or financial year (‹ › to step, bars per day or month to open one): sales, bills, products sold and quantity per main unit for all matches together, and each product's quantity sold, sales and bills, A–Z or best selling first. Each product opens on the same period                                                                                                                                                                                                                                                       |
| Accounts & ledgers  | Customers/suppliers/all accounts with balances; ledger statement with running balance; pending bills                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Customer discounts  | For each customer × product, the last invoice: list price, discount %, discount per unit, net price (CSV export). Discount % is colour-graded (under 10 %, 10–25 %, 25 %+, red over the customer's limit), the net price is a green chip and the last invoiced date shows how long ago; headings explain themselves on hover                                                                                                                                                                                                                                                                                                   |
| Analysis            | Decision page (its own permission): key findings in plain words; ABC ranking and margin per product (best sellers with thin margin, good-margin products worth pushing); suppliers by sales, margin and stock held; discount trend, discount sizes and the customers getting most discount; customer groups (best, loyal, new, slipping away, gone quiet) with who to call; money owed by age, days to get paid and who to chase; dead, overstocked and low stock; this financial year against last, month by month. Opens on the financial year so far. Margins over 70 % are treated as missing purchase cost ("check cost") |
| Admin               | Users & access (roles, per-screen permissions, reset/disable/delete), activity log, database status, settings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## How it works

- **Read-only.** Every query is a `SELECT` run under `READ UNCOMMITTED`, so reports never block
  the BUSY desktop app. Nothing is written to the BUSY database: `src/lib/sql-guard.ts` refuses any batch containing
  UPDATE, DELETE, INSERT (except into a table variable), DROP, ALTER, EXEC, SELECT INTO and similar before it is sent.
- **BusyPos AI insights** (dashboard): a daily strategic briefing from DeepSeek, made once a day and stored in
  `data/ai-insights.json`; anyone with the dashboard can regenerate within a daily limit (Settings > AI insights). Only
  totals for the last 30 days and product names are sent; customer names are replaced with codes unless an administrator
  allows them. The key is `DEEPSEEK_API_KEY` in `.env.local`, or one saved in Settings (encrypted). It never reaches a browser.
- **Device approval:** every browser gets a random device key at sign-in (only its SHA-256 is stored in `data/devices.json`).
  By default a viewer's new device waits for an administrator (Devices screen); administrators can approve, block, sign out,
  limit screens, turn off administration or set an end date per device. Sessions are tied to the device, so a copied session
  cookie alone doesn't work.
- **App data** (users, settings, activity log, devices, brand images) lives in `data/` — back this folder up.
  It is isolated in `src/lib/store.ts`, so it can be moved into a SQL table later without touching
  the screens.
- **Sign-in security:** bcrypt password hashes; passwords of 10+ characters, common passwords and the user's own name refused; unknown usernames take as long to reject as wrong passwords; each failure slows the next try and 5 failures lock that username for 5 minutes; every attempt is in the activity log.
- **Two-step sign-in (optional per user):** each person picks **Google Authenticator** or **Microsoft Authenticator** under
  **My account** and gets that app's own setup steps and download links; sign-in then asks for "the code from Google
  Authenticator" (or Microsoft). Both use standard TOTP codes; a code can't be reused, 8 one-time recovery codes, secrets
  encrypted at rest. **Change app or phone** moves the account to another app or phone (the current app or a recovery code
  must confirm). Administrators can reset it for someone who lost their phone (Users & access) and see who uses which app
  (Settings > Security).
- **Hide figures (Ctrl + Shift + H):** press the shortcut, or the eye button in the header (phone: top bar), and every
  amount, balance, quantity, phone number, chart and the AI briefing is blurred so people nearby can't read them; names and
  the layout stay usable and you can keep working. **Showing them again asks for your password.** The hidden state is kept
  on the server (on this device's record in `data/devices.json`), so reloading or editing cookies doesn't reveal anything;
  printing prints blurred figures, and CSV exports, the settings backup and the BusyPos briefing are refused by the server
  (the briefing is removed from the page) until the password is entered. Five wrong passwords sign that browser out.
  **By default figures are already hidden right after signing in**, so a screen never opens with amounts showing; the
  person shows them with their password when nobody is looking (Settings > Security > Hiding figures and signing out:
  everyone, viewers only, or off). (Figures on the screens themselves are blurred, not removed from the page, so it
  guards against people looking over your shoulder, not against someone using the browser's developer tools.)
- **Settings worth knowing** (Admin > Settings):
  - _Security > Hiding figures and signing out:_ hide figures straight after signing in (everyone, viewers only, or
    off; on for everyone by default), and hide figures and/or sign out after 2 minutes to 4 hours without a key press,
    click, scroll or touch in any tab (a one-minute countdown comes before signing out).
  - _Security > Sign-in hours for viewers:_ viewers can only sign in and use the app in the chosen hours and days (shop
    time, overnight ranges allowed); outside them they are signed out. Administrators are never limited.
  - _Screens & defaults:_ the screen administrators and viewers land on after signing in, and the date range that the
    dashboard, sales, purchases and discounts screens open with (financial year, this month, last 30 or 7 days, latest day).
  - _Branding > Printouts:_ the company heading (logo, name, address, phone) on every printout and a "Printed by … on …"
    line.
  - _Maintenance:_ "Refresh data now" (re-reads BUSY at once), automatic deletion of old activity, and **restore settings
    from a backup file**: every value is checked first, the AI key, logo and icon are kept, compulsory two-step is never
    switched on for an administrator who doesn't use it, and the previous settings are copied to `data/backups/`.
- **Previous financial years:** BUSY keeps each financial year (1 April to 31 March) in its own database. The current
  year is the database in the connection settings and is never changed. Earlier years are listed in `data/years.json`
  and read from their own databases on the same SQL Server, each through its own read-only connection and cache.
  - _Financial years_ (menu, "Previous financial years" permission): pick a year; every screen then shows that year,
    with an orange banner and "Back to" the current year. The choice is per browser (a cookie, 12 hours) and only counts
    while the person still has the permission. A year pill in the header switches on computers. BusyPos insights stay
    with the current year; CSV exports of an earlier year are named `…-fy2025-26-….csv`.
  - Administrators add years on the same page: **already on this SQL Server** (BUSY company databases are found and
    their year worked out from their vouchers; adding one changes nothing on the server), or **from a backup file**
    (Database & data → Restore from a backup file, restored as its own database, test-restored first, then listed
    automatically). Restoring another year's backup over the current year's database is refused. Removing a year from
    the list never touches its database.
- **Periods** (dashboard, sales, purchases and other vouchers, discounts, analysis, each item's page): the period's name, dates and what
  it is compared with; ‹ › to the previous or next day, week, month, quarter or same-length range (single days step to
  the trading days either side); presets grouped by day, week, month, financial-year quarter and year; the financial
  year as a strip of months with each month's net sales (or purchases, receipts, … on those tabs; that item's own net
  sales on an item's page) to click; and custom dates. Choosing a period keeps the screen's other filters, and those
  filters keep the period.
- **Item stock movement** (each item's page): quick chips for voucher type and stock in / out, each with its line count;
  filters for party or voucher number, unit (whole or loose), discount, quantity range and rate range; nine sort orders;
  the filters in effect as removable chips with Clear all; totals for the filtered lines (in, out, sales value, average
  sale price and cost per main unit, discount given); and Export CSV of exactly those lines in that order. A line's
  discount is BUSY's per-main-unit discount × main units, so loose lines (kg of a bag) are counted correctly.
- **Paging:** long lists use numbered pages (First, Prev, 1 … 4 5 6 7 8 … 19, Next, Last) with "Go to page"; phones get
  Previous / Next around "Page 3 of 19". Filters and sorting are kept when moving between pages.
- **Not found:** unknown addresses and records that no longer exist show a "not in the books" page with ways back.
- **Columns:** the Customers list, each customer's product table, Discounts (all customers) and the Price list have a
  **Columns** button to show, hide and reorder columns. The choice is saved on the person's own account (`prefs` in
  `data/users.json`), so it follows them to any device. On the Price list it also decides the printout and the CSV
  (purchase price can only be chosen by administrators).
- **Branding** (Settings > Branding): system name (shown after the company name in the browser tab, menu, sign-in page and
  authenticator apps), sign-in headline, footers for screens, the sign-in page and printouts, and an uploaded logo and
  browser-tab icon. Images are checked by their content (PNG, JPG or WebP logo up to 1 MB; PNG or ICO icon up to 256 KB;
  never SVG), kept in `data/branding/` and served at `/brand/logo` and `/brand/favicon`.
- **Sessions:** signed HTTP-only cookie (`__Host-` prefixed over HTTPS), re-checked against the user store on every request; disabling a user, resetting their password or turning two-step on signs them out everywhere. Pages send anti-framing and other protective headers.
- **MySQL copy (optional):** the screens can read a copy of BUSY's tables kept in MySQL or MariaDB instead of SQL Server;
  see [MySQL copy](#mysql-copy-optional).
- **Code map:** `src/lib/queries/*` holds all SQL; `src/lib/busy.ts` the BUSY codes;
  `src/app/(app)/*` the screens; `src/proxy.ts` the sign-in gate.

## MySQL copy (optional)

BUSY only writes to SQL Server. The website can also keep a **copy of BUSY's tables in MySQL 8.0+ or MariaDB 10.6+** and
let the screens read that copy instead (Admin > Database & data > **MySQL copy**).

1. **Set up MySQL.** Give the copy a database of its own and a MySQL user that may create tables in it, for example:
   `CREATE USER 'mkc_copy'@'localhost' IDENTIFIED BY '…'; GRANT ALL ON busy_copy.* TO 'mkc_copy'@'localhost';`
   (the database is created on the first copy if the user may do that). Give MySQL enough memory for the data:
   `innodb_buffer_pool_size` of at least 512 MB (`my.ini` / `my.cnf`). XAMPP ships with 16 MB, which makes the big
   screens several times slower.
2. **Connect.** Click **Set up MySQL** on the page and enter the server, port, user, password, database (SSL optional; certificates are checked unless
   "Trust the server's certificate" is ticked). Test, then Save. Saving doesn't change what the screens read.
3. **Copy now.** Every BUSY table the screens use (Master1, Tran1–Tran4, Folio1, POSDet, VchOtherInfo, MasterAddressInfo,
   MasterSupport, CheckList) is read from SQL Server under `READ UNCOMMITTED` through the read-only guard, loaded into
   new tables with BUSY's indexes, and all of them are swapped in at once with one `RENAME`, so the screens never see half
   a copy. A failed or stopped copy leaves the previous one in place. About 480,000 rows take two minutes on XAMPP.
   Each copy is recorded in `_mkc_copy_info` in the MySQL database.
4. **Compare with SQL Server** runs 26 screens' own queries (dashboard, analysis, customers, cards, items, ledgers, bills,
   discounts, search, …) on both databases and lists any difference with timings. "Same rows" means only rows with equal
   sort values came back in another order.
5. **Screens read from: MySQL copy.** Everyone then sees the copy's figures, and the header says "MySQL copy, 02 Dec, 14:52".
   Switch back to SQL Server (live) at any time on the same page.

**Copy automatically** every 15 minutes up to once a day, and after a backup is restored into SQL Server (both optional).
**Previous financial years, backup restores and cloud sync always use SQL Server**, as do the admin pages' own checks.

How it works: the screens' queries stay written once, in T-SQL. On the MySQL copy, `src/lib/tsql-mysql.ts` translates
each batch (ISNULL, DATEADD, CONVERT styles, TOP and OFFSET/FETCH to LIMIT, string + to CONCAT, recursive CTEs, DECLARE to
user variables and temporary tables, reserved words as names) and writes parameters into the text as escaped literals (the
session's `sql_mode` is fixed so the escaping always holds). The four OUTER APPLY joins have a MySQL version next to the SQL
Server one (`alt()` in `src/lib/sql-dialect.ts`). SQL Server always receives exactly the original text. Anything the
translator doesn't know is refused with an error instead of being guessed. Other files: `src/lib/mysql.ts` (connection,
pool), `src/lib/mysql-copy.ts` (the copy and its schedule), `src/lib/mysql-compare.ts` (the comparison), settings in
`data/mysql.json` (password encrypted like the SQL Server one).

## Moving to a new database later

All BUSY-specific SQL is in `src/lib/queries/`. Besides the MySQL copy above (same tables, translated SQL), a full move
means creating the target schema suggested in `docs/DATABASE_ANALYSIS.md` §7 and rewriting those query files; the screens
only depend on the returned row shapes.

## Auto-Start on Windows Boot (Optional)

Press `Win + R`, run `shell:startup`, and drop a shortcut pointing to your project folder's launcher:

```bat
"<Path-To-Project>\start-busy-tunnel.bat" /no-browser
```

See [`PORTABLE_DEPLOYMENT.md`](PORTABLE_DEPLOYMENT.md) for complete setup, verification (`npm run verify`), and recovery steps.
