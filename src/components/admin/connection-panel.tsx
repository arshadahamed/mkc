"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, CircleCheck, CircleX, Database, KeyRound, Loader2, Monitor, Radar, Server, Settings2, ShieldCheck } from "lucide-react";
import type { PublicConnectionSettings } from "@/lib/connection";
import type { ProbeResult } from "@/lib/db";
import type { FoundServer } from "@/lib/sql-discovery";
import { PasswordInput } from "@/components/password-input";

type Form = {
  server: string;
  instance: string;
  port: string;
  database: string;
  auth: "windows" | "sql";
  user: string;
  password: string;
  odbcDriver: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
  legacyTls: boolean;
  connectionString: string;
};

function formFrom(c: PublicConnectionSettings): Form {
  return {
    server: c.server,
    instance: c.instance,
    port: c.port ? String(c.port) : "",
    database: c.database,
    auth: c.auth,
    user: c.user,
    password: "",
    odbcDriver: c.odbcDriver,
    encrypt: c.encrypt,
    trustServerCertificate: c.trustServerCertificate,
    legacyTls: c.legacyTls,
    connectionString: c.connectionString,
  };
}

const LOCAL = ["localhost", ".", "(local)", "127.0.0.1"];
const fmtDay = (d?: string | null) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

export function ConnectionPanel({ current, drivers, thisPc }: { current: PublicConnectionSettings; drivers: string[]; thisPc: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form>(() => formFrom(current));
  const [servers, setServers] = useState<FoundServer[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<"test" | "save" | "reset" | null>(null);
  const [probe, setProbe] = useState<(ProbeResult & { saved?: boolean }) | null>(null);
  const [testedKey, setTestedKey] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [detected, setDetected] = useState<string | null>(null);

  const key = useMemo(() => JSON.stringify(form), [form]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const remote = !LOCAL.includes(form.server.trim().toLowerCase()) && form.server.trim().toLowerCase() !== thisPc.toLowerCase();
  const keepsSavedPassword = current.hasPassword && current.auth === "sql" && form.auth === "sql" && form.user === current.user && !form.password;
  const canSave = probe?.ok && testedKey === key && probe.database?.busy;

  async function call(action: string, extra: Record<string, unknown> = {}) {
    const res = await fetch("/api/admin/connection", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }

  async function scan() {
    setScanning(true);
    setMessage(null);
    const { body } = await call("discover");
    setServers(body.servers ?? []);
    setScanning(false);
  }

  function pick(s: FoundServer) {
    setForm((f) => ({
      ...f,
      server: s.thisPc ? "localhost" : s.host,
      instance: s.instance,
      port: "",
      legacyTls: false,
      odbcDriver: f.odbcDriver === "SQL Server" && drivers[0] ? drivers[0] : f.odbcDriver,
      connectionString: "",
    }));
    setDetected(`${s.versionName}${s.version ? ` (${s.version})` : ""}`);
    setProbe(null);
  }

  const payload = () => ({
    settings: { ...form, port: form.port.trim() === "" ? null : Number(form.port) },
    keepPassword: true,
  });

  async function test() {
    setBusy("test");
    setMessage(null);
    const { body } = await call("test", payload());
    setProbe(body);
    setTestedKey(key);
    if (body.ok) setDetected(`${body.versionName}${body.edition ? `, ${String(body.edition).replace(/ \(64-bit\)| Edition/g, "")}` : ""} (${body.version})`);
    if (body.ok && body.databases && !body.database?.exists) {
      const first = (body.databases as { name: string; busy: boolean }[]).find((d) => d.busy);
      if (first) setForm((f) => ({ ...f, database: first.name }));
    }
    setBusy(null);
  }

  async function save() {
    setBusy("save");
    const { body } = await call("save", payload());
    setBusy(null);
    if (body.saved) {
      setMessage({ tone: "ok", text: `Saved. The website now reads ${form.database} on ${body.serverName}.` });
      setEditing(false);
      setProbe(null);
      router.refresh();
    } else {
      setProbe(body);
      setMessage({ tone: "error", text: body.error || "The settings were not saved." });
    }
  }

  async function reset() {
    if (!window.confirm("Go back to the connection settings in .env.local?")) return;
    setBusy("reset");
    const { body } = await call("reset");
    setBusy(null);
    if (body.ok) {
      setForm(formFrom(body.current));
      setMessage({ tone: "ok", text: "Back to the settings in .env.local." });
      router.refresh();
    }
  }

  const where = current.connectionString ? "custom connection string" : `${current.server}${current.port ? `, port ${current.port}` : current.instance ? `\\${current.instance}` : ""}`;
  const label = "flex flex-col gap-1.5 text-xs font-medium text-ink-3";

  return (
    <section id="connection" data-sys-panel className="sys-panel scroll-mt-20">
      <div className="sys-panel-header">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
            <Database size={18} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-semibold text-ink">Database connection</h2>
              <span className="rounded-full border border-rule bg-surface px-2.5 py-0.5 text-[0.7rem] font-semibold text-ink-2">
                {current.source === "app" ? "Saved in app" : ".env.local default"}
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-brand/25 bg-brand-soft/55 px-2.5 py-1 font-mono font-semibold text-brand-strong">
                <Database size={12} aria-hidden />
                {current.database}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 py-1 text-ink-2">
                <Server size={12} className="text-ink-3" aria-hidden />
                {where}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 py-1 text-ink-2">
                <KeyRound size={12} className="text-ink-3" aria-hidden />
                {current.auth === "windows" ? "Windows authentication" : `SQL login: ${current.user}`}
              </span>
            </div>

            <p className="mt-1.5 text-xs text-ink-3">
              {current.source === "app" ? `Set on this page${current.updatedBy ? ` by ${current.updatedBy}, ${when(current.updatedAt)}` : ""}.` : "Loaded from .env.local (default configuration)."}
            </p>
          </div>
        </div>

        <div className="no-print flex flex-wrap gap-2">
          {current.source === "app" && (
            <button
              type="button"
              onClick={reset}
              disabled={busy !== null}
              className="h-10 rounded-lg border border-rule bg-surface px-3.5 text-sm font-medium text-ink-2 transition-colors hover:border-brand hover:text-brand-strong md:h-9 md:text-xs"
            >
              Use .env.local settings
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setEditing((v) => !v);
              setForm(formFrom(current));
              setProbe(null);
              setMessage(null);
            }}
            className={`h-10 rounded-lg px-4 text-sm font-semibold transition-all md:h-9 md:text-xs ${
              editing ? "border border-rule bg-surface text-ink-2 hover:border-ink-3/50" : "bg-brand text-white hover:bg-brand-strong"
            }`}
          >
            {editing ? "Cancel" : "Change connection"}
          </button>
        </div>
      </div>

      {message && (
        <p className={`flex items-center gap-2 border-b border-rule px-5 py-2.5 text-sm font-medium ${message.tone === "ok" ? "bg-brand-soft/75 text-brand-strong" : "bg-danger-soft text-danger"}`}>
          {message.tone === "ok" ? <CircleCheck size={15} className="shrink-0" aria-hidden /> : <CircleX size={15} className="shrink-0" aria-hidden />}
          {message.text}
        </p>
      )}

      {editing && (
        <div className="flex flex-col gap-4 p-4 sm:p-5">
          {/* 1. Find servers */}
          <div className="sys-step-box flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <span data-public className="tnum grid size-6 shrink-0 place-items-center rounded-md bg-slate text-[0.7rem] font-bold text-white">01</span>
                <div>
                  <h3 className="font-display text-sm font-semibold text-ink">Choose the SQL Server</h3>
                  <p className="text-xs text-ink-3">Find SQL Servers on this network, or type the PC name below. The ERP PC must run the &ldquo;SQL Server Browser&rdquo; service to show up.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={scan}
                disabled={scanning}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-rule bg-surface px-3.5 text-sm font-medium text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/40 hover:text-brand-strong md:h-9 md:text-xs"
              >
                {scanning ? <Loader2 size={14} className="animate-spin text-brand" /> : <Radar size={14} className="text-brand" />}
                {scanning ? "Searching…" : "Find SQL Servers"}
              </button>
            </div>

            {servers && (
              <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {servers.length === 0 && <li className="text-sm text-ink-3">No SQL Server answered. Type the PC name and instance below.</li>}
                {servers.map((s) => {
                  const selected =
                    (s.thisPc ? ["localhost", s.host.toLowerCase()].includes(form.server.toLowerCase()) : form.server.toLowerCase() === s.host.toLowerCase()) &&
                    form.instance.toLowerCase() === s.instance.toLowerCase();
                  return (
                    <li key={s.host + s.instance}>
                      <button
                        type="button"
                        onClick={() => pick(s)}
                        className={`flex w-full items-start gap-3 rounded-xl border bg-surface px-3.5 py-2.5 text-left transition-all ${
                          selected
                            ? "border-brand bg-brand-soft/45 shadow-[0_0_0_3px_rgba(31,107,71,0.12)]"
                            : "border-rule hover:border-brand/60"
                        }`}
                      >
                        <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ${selected ? "bg-brand text-white" : "bg-brand-soft/75 text-brand-strong"}`}>
                          {s.thisPc ? <Monitor size={16} /> : <Server size={16} />}
                        </span>
                        <span className="min-w-0">
                          <span className="block break-all text-sm font-semibold text-ink">
                            {s.host}
                            {s.instance ? `\\${s.instance}` : ""}
                            {s.thisPc && <span className="ml-1.5 rounded-full bg-credit-soft px-2 py-0.5 text-[0.65rem] font-semibold text-credit">this PC</span>}
                          </span>
                          <span className="block text-xs text-ink-3">
                            {s.versionName}
                            {s.version ? ` (${s.version})` : ""}
                            {s.tcpPort ? `, TCP port ${s.tcpPort}` : ""}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <label className={label}>
                PC or server name
                <input className="field-input md:w-full" value={form.server} onChange={(e) => set("server", e.target.value)} list="mkc-hosts" placeholder={`e.g. DESKTOP-UJVK4VO or ${thisPc}`} />
                <datalist id="mkc-hosts">
                  <option value="localhost">This PC</option>
                  <option value={thisPc}>This PC</option>
                  {servers?.filter((s) => !s.thisPc).map((s) => <option key={s.host + s.instance} value={s.host} />)}
                </datalist>
              </label>
              <label className={label}>
                Instance name
                <input className="field-input md:w-full" value={form.instance} onChange={(e) => set("instance", e.target.value)} placeholder="e.g. BUSY2008, empty for default" />
              </label>
              <label className={label}>
                TCP port (optional)
                <input className="field-input md:w-full" value={form.port} onChange={(e) => set("port", e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="e.g. 1433" />
              </label>
              <div className={label}>
                SQL Server version
                <p className="flex min-h-11 items-center rounded-lg border border-dashed border-rule bg-surface px-3 text-sm font-normal text-ink md:min-h-9 md:rounded-md md:text-xs" aria-live="polite">
                  {detected ?? <span className="text-ink-3">Shown when you pick a server or test</span>}
                </p>
              </div>
            </div>
          </div>

          {/* 2. Sign-in & 3. Database side-by-side on wide screens */}
          <div className="grid gap-4 xl:grid-cols-2">
            <div className="sys-step-box flex flex-col gap-3">
              <div className="flex items-center gap-2.5">
                <span data-public className="tnum grid size-6 shrink-0 place-items-center rounded-md bg-slate text-[0.7rem] font-bold text-white">02</span>
                <h3 className="font-display text-sm font-semibold text-ink">Sign in</h3>
              </div>

              <div className="grid w-full grid-cols-2 rounded-xl border border-rule bg-surface p-1 sm:inline-flex sm:w-fit" role="radiogroup" aria-label="Authentication">
                {(["windows", "sql"] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    role="radio"
                    aria-checked={form.auth === a}
                    onClick={() => set("auth", a)}
                    className={`min-h-9 rounded-lg px-3 py-1.5 text-center text-xs font-medium transition-all ${form.auth === a ? "bg-slate font-semibold text-white shadow-xs" : "text-ink-2 hover:text-ink"}`}
                  >
                    {a === "windows" ? "Windows authentication" : "SQL Server login"}
                  </button>
                ))}
              </div>

              {form.auth === "windows" ? (
                <p className="text-xs leading-relaxed text-ink-3">
                  Signs in as the Windows account running this website.
                  {remote && " For another PC this only works in a Windows domain, or when both PCs have the same Windows user name and password. Otherwise use a SQL Server login."}
                </p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className={label}>
                    Login name
                    <input className="field-input md:w-full" value={form.user} onChange={(e) => set("user", e.target.value)} autoComplete="off" placeholder="e.g. mkc_webapp" />
                  </label>
                  <PasswordInput
                    name="sqlPassword"
                    label="Password"
                    inputClassName="md:w-full"
                    value={form.password}
                    onChange={(e) => set("password", e.target.value)}
                    autoComplete="new-password"
                    placeholder={keepsSavedPassword ? "Saved (leave empty to keep)" : ""}
                  />
                </div>
              )}
            </div>

            <div className="sys-step-box flex flex-col gap-3">
              <div className="flex items-center gap-2.5">
                <span data-public className="tnum grid size-6 shrink-0 place-items-center rounded-md bg-slate text-[0.7rem] font-bold text-white">03</span>
                <h3 className="font-display text-sm font-semibold text-ink">Database</h3>
              </div>

              <label className={label}>
                Database name
                {probe?.ok && probe.databases?.length ? (
                  <select className="field-input md:w-full" value={form.database} onChange={(e) => set("database", e.target.value)}>
                    {!probe.databases.some((d) => d.name === form.database) && <option value={form.database}>{form.database} (not found)</option>}
                    {[...probe.databases]
                      .sort((a, b) => Number(b.busy) - Number(a.busy) || a.name.localeCompare(b.name))
                      .map((d) => (
                        <option key={d.name} value={d.name}>
                          {d.name}
                          {d.busy ? " (BUSY data)" : ""}
                          {!d.online ? " (offline)" : ""}
                        </option>
                      ))}
                  </select>
                ) : (
                  <input className="field-input md:w-full" value={form.database} onChange={(e) => set("database", e.target.value)} placeholder="e.g. BusyComp0021_db12026" />
                )}
              </label>
              <p className="text-xs leading-relaxed text-ink-3">Test the connection to list the databases on that server. BUSY company databases are named BusyComp&hellip;</p>
            </div>
          </div>

          {/* Advanced */}
          <details className="group/adv rounded-xl border border-rule bg-surface">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-ink-2 hover:text-ink">
              <span className="inline-flex items-center gap-2">
                <Settings2 size={15} className="text-ink-3" aria-hidden />
                Advanced: driver, encryption, connection string
              </span>
              <ChevronDown size={15} className="text-ink-3 transition-transform duration-150 group-open/adv:rotate-180" aria-hidden />
            </summary>
            <div className="grid gap-4 border-t border-rule/80 bg-[#fafcf9] p-4 dark:bg-sunken/45 sm:grid-cols-2">
              {form.auth === "windows" && (
                <label className={label}>
                  ODBC driver (Windows authentication)
                  <select className="field-input md:w-full" value={form.odbcDriver} onChange={(e) => set("odbcDriver", e.target.value)}>
                    {!drivers.includes(form.odbcDriver) && <option value={form.odbcDriver}>{form.odbcDriver} (not installed)</option>}
                    {drivers.map((d) => (
                      <option key={d} value={d}>
                        {d}
                        {d === "SQL Server" ? " (built-in, for old servers)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="flex flex-col justify-end gap-2 text-sm text-ink-2">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={form.encrypt} onChange={(e) => set("encrypt", e.target.checked)} className="h-4 w-4 accent-brand" /> Encrypt the connection
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={form.trustServerCertificate} onChange={(e) => set("trustServerCertificate", e.target.checked)} className="h-4 w-4 accent-brand" /> Trust the server&rsquo;s certificate
                </label>
                {form.auth === "sql" && (
                  <label className="flex items-start gap-2">
                    <input type="checkbox" checked={form.legacyTls} onChange={(e) => set("legacyTls", e.target.checked)} className="mt-1 h-4 w-4 accent-brand" />
                    <span>
                      Allow old TLS 1.0 <span className="text-xs text-ink-3">(only if a normal test fails with a security error on an unpatched SQL Server 2005/2008)</span>
                    </span>
                  </label>
                )}
              </div>
              <label className={`${label} sm:col-span-2`}>
                Connection string (optional, replaces the PC name, instance, port and driver above)
                <textarea
                  className="field-input h-auto min-h-20 py-2 font-mono text-xs md:w-full"
                  value={form.connectionString}
                  onChange={(e) => set("connectionString", e.target.value.replace(/[\r\n]/g, ""))}
                  spellCheck={false}
                  placeholder={
                    form.auth === "windows"
                      ? "Driver={ODBC Driver 18 for SQL Server};Server=DESKTOP-UJVK4VO\\BUSY2008;Database=BusyComp0021_db12026;Trusted_Connection=yes;Encrypt=no;"
                      : "Server=DESKTOP-UJVK4VO,1433;Database=BusyComp0021_db12026;User Id=mkc_webapp;Password=…;Encrypt=false;TrustServerCertificate=true;"
                  }
                />
              </label>
            </div>
          </details>

          {/* Result + actions */}
          {probe && (
            <div className={`rounded-xl border px-4 py-3 text-sm ${probe.ok ? "border-brand/40 bg-brand-soft/50" : "border-danger/30 bg-danger-soft"}`} aria-live="polite">
              {probe.ok ? (
                <>
                  <p className="flex items-center gap-2 font-semibold text-brand-strong">
                    <CircleCheck size={16} className="shrink-0" /> Connected to {probe.serverName}: {probe.versionName} {probe.edition ? `${probe.edition.replace(/ \(64-bit\)| Edition/g, "")}` : ""} ({probe.version}), signed in as {probe.login}.
                  </p>
                  {probe.database?.exists ? (
                    probe.database.busy ? (
                      <p className="mt-1 pl-6 text-xs text-ink-2">
                        {probe.database.name}: {probe.database.vouchers?.toLocaleString("en-LK")} vouchers, latest on {fmtDay(probe.database.lastVoucher)}.
                      </p>
                    ) : (
                      <p className="mt-1 pl-6 text-xs text-coconut-ink">{probe.database.name} has no BUSY tables. Pick a BusyComp&hellip; database.</p>
                    )
                  ) : (
                    <p className="mt-1 pl-6 text-xs text-coconut-ink">Database {probe.database?.name} isn&rsquo;t on this server. Pick one from the list.</p>
                  )}
                </>
              ) : (
                <>
                  <p className="flex items-start gap-2 font-semibold text-danger">
                    <CircleX size={16} className="mt-0.5 shrink-0" /> {probe.hint || "Could not connect."}
                  </p>
                  {probe.error && <p className="mt-1 break-words pl-6 text-xs text-ink-3">{probe.error}</p>}
                </>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 border-t border-rule/80 pt-3">
            <button
              type="button"
              onClick={test}
              disabled={busy !== null}
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-brand bg-surface px-4 text-sm font-semibold text-brand-strong transition-colors hover:bg-brand-soft md:h-9 md:text-xs"
            >
              {busy === "test" ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />} Test connection
            </button>
            <button
              type="button"
              onClick={save}
              disabled={!canSave || busy !== null}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-40 md:h-9 md:text-xs"
            >
              {busy === "save" && <Loader2 size={14} className="animate-spin" />} Save and use
            </button>
            <span className="text-xs text-ink-3">{canSave ? "The website switches as soon as you save." : "Test the connection first; saving needs a working BUSY database."}</span>
          </div>
        </div>
      )}
    </section>
  );
}
