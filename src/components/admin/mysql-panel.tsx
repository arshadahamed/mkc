"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, CircleCheck, CircleX, Clock, Copy, Database, GitCompareArrows, Loader2, Server, ShieldCheck, TriangleAlert, Zap } from "lucide-react";
import type { MysqlStatus } from "@/lib/mysql-status";
import type { MysqlProbe } from "@/lib/mysql";
import type { CompareRow } from "@/lib/mysql-compare";
import { PasswordInput } from "@/components/password-input";

type Form = { host: string; port: string; user: string; password: string; database: string; ssl: boolean; trustServerCertificate: boolean };

const when = (d?: string | Date | null) =>
  d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const n = (v: number) => v.toLocaleString("en-LK");
const SCHEDULE: { value: number; label: string }[] = [
  { value: 0, label: "Only when I click Copy now" },
  { value: 15, label: "Every 15 minutes" },
  { value: 30, label: "Every 30 minutes" },
  { value: 60, label: "Every hour" },
  { value: 180, label: "Every 3 hours" },
  { value: 720, label: "Every 12 hours" },
  { value: 1440, label: "Once a day" },
];
const STATUS_BADGE: Record<CompareRow["status"], { text: string; cls: string }> = {
  same: { text: "Same", cls: "border-brand/25 bg-brand-soft text-brand-strong" },
  order: { text: "Same rows", cls: "border-brand/25 bg-brand-soft text-brand-strong" },
  different: { text: "Different", cls: "border-danger/25 bg-danger-soft text-danger" },
  error: { text: "Error", cls: "border-danger/25 bg-danger-soft text-danger" },
};

export function MysqlPanel({ initial }: { initial: MysqlStatus }) {
  const router = useRouter();
  const [st, setSt] = useState<MysqlStatus>(initial);
  const s = st.settings;
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form>({
    host: s.host,
    port: String(s.port),
    user: s.user,
    password: "",
    database: s.database,
    ssl: s.ssl,
    trustServerCertificate: s.trustServerCertificate,
  });
  const [probe, setProbe] = useState<(MysqlProbe & { saved?: boolean }) | null>(null);
  const [testedKey, setTestedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const key = useMemo(() => JSON.stringify(form), [form]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const running = st.copy?.state === "running";
  const wasRunning = useRef(running);

  async function call(action: string, extra: Record<string, unknown> = {}) {
    const res = await fetch("/api/admin/mysql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, body };
  }

  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      const res = await fetch("/api/admin/mysql", { cache: "no-store" });
      if (res.ok) setSt(await res.json());
    }, 1000);
    return () => clearInterval(t);
  }, [running]);
  useEffect(() => {
    if (wasRunning.current && !running) router.refresh();
    wasRunning.current = running;
  }, [running, router]);

  const payload = () => ({ settings: { ...form, port: form.port.trim() === "" ? 3306 : Number(form.port) }, keepPassword: true });
  const keepsSavedPassword = s.configured && s.hasPassword && form.host === s.host && Number(form.port) === s.port && form.user === s.user && !form.password;
  const canSave = probe?.ok && probe.supported && testedKey === key;

  async function test() {
    setBusy("test");
    setMessage(null);
    const { body } = await call("test", payload());
    setProbe(body);
    setTestedKey(key);
    setBusy(null);
  }
  async function save() {
    setBusy("save");
    const { body } = await call("save", payload());
    setBusy(null);
    if (body.saved) {
      setSt(body);
      setEditing(false);
      setProbe(null);
      setMessage({ tone: "ok", text: `Saved. Click "Copy now" to copy BUSY's data into ${form.database}.` });
    } else {
      setProbe(body);
      setMessage({ tone: "error", text: body.error || "The settings were not saved." });
    }
  }
  async function act(action: string, extra: Record<string, unknown> = {}, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(action);
    setMessage(null);
    const { ok, body } = await call(action, extra);
    setBusy(null);
    if (ok) {
      setSt(body);
      if (action === "use" || action === "forget") router.refresh();
    } else setMessage({ tone: "error", text: body.error || "That didn't work." });
  }

  const label = "flex flex-col gap-1.5 text-xs font-medium text-ink-3";
  const latest = st.latest;
  const job = st.copy;
  const pct = job && job.rowsTotal ? Math.min(100, Math.round((job.rowsDone / job.rowsTotal) * 100)) : 0;
  const cmp = st.compare;

  return (
    <section id="mysql" data-sys-panel className="sys-panel scroll-mt-20" aria-labelledby="mysql-copy">
      <div className="sys-panel-header">
        <div className="flex min-w-0 items-start gap-3">
          <span className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl ${st.engine === "mysql" ? "bg-coconut-soft text-coconut-ink" : "bg-sunken text-ink-2"}`}>
            <Server size={18} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="mysql-copy" className="font-display text-base font-semibold text-ink">
                MySQL copy
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.7rem] font-semibold ${
                  st.engine === "mysql"
                    ? "border-coconut/35 bg-coconut-soft text-coconut-ink"
                    : "border-brand/25 bg-brand-soft text-brand-strong"
                }`}
              >
                <Zap size={11} aria-hidden />
                Screens read: {st.engine === "mysql" ? "MySQL copy" : "SQL Server (live)"}
              </span>
            </div>

            {s.configured ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 py-1 font-mono font-semibold text-ink">
                  <Database size={12} className="text-brand" aria-hidden />
                  {s.database}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 py-1 text-ink-2">
                  {s.host}:{s.port} &middot; {s.user}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 py-1 text-ink-3">
                  <Clock size={12} aria-hidden />
                  {latest ? `Copied ${when(latest.copiedAt)}` : "No copy yet"}
                </span>
              </div>
            ) : (
              <p className="mt-1 max-w-[75ch] text-xs leading-relaxed text-ink-2">
                Keep a copy of BUSY&rsquo;s data in a MySQL or MariaDB database, and let the screens read it instead of SQL Server. BUSY itself keeps writing to SQL Server; the copy is refreshed from it on a schedule or when you click Copy now.
              </p>
            )}

            <p className="mt-1.5 text-xs text-ink-3">
              Previous financial years, backups, and restores always use SQL Server.
            </p>
          </div>
        </div>

        <div className="no-print flex flex-wrap gap-2">
          {s.configured && (
            <button
              type="button"
              disabled={busy !== null || running}
              onClick={() => act("forget", {}, "Stop using MySQL? The screens go back to SQL Server and these settings are removed. The MySQL database itself is not changed.")}
              className="h-10 rounded-lg border border-rule bg-surface px-3.5 text-sm font-medium text-ink-2 transition-colors hover:border-danger hover:bg-danger-soft/40 hover:text-danger md:h-9 md:text-xs"
            >
              Remove
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setEditing((v) => {
                const next = !v;
                if (next) {
                  setForm({
                    host: s.host,
                    port: String(s.port),
                    user: s.user,
                    password: "",
                    database: s.database,
                    ssl: s.ssl,
                    trustServerCertificate: s.trustServerCertificate,
                  });
                }
                return next;
              });
              setProbe(null);
              setMessage(null);
            }}
            className={`h-10 rounded-lg px-4 text-sm font-semibold transition-all md:h-9 md:text-xs ${
              editing ? "border border-rule bg-surface text-ink-2 hover:border-ink-3/50" : "bg-brand text-white hover:bg-brand-strong"
            }`}
          >
            {editing ? "Cancel" : s.configured ? "Change connection" : "Set up MySQL"}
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
        <div className="flex flex-col gap-4 border-b border-rule bg-[#f7f9f6] p-4 dark:bg-sunken/50 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <label className={label}>
              MySQL server
              <input className="field-input md:w-full" value={form.host} onChange={(e) => set("host", e.target.value)} placeholder="localhost or a PC name" />
            </label>
            <label className={label}>
              Port
              <input className="field-input md:w-full" value={form.port} inputMode="numeric" onChange={(e) => set("port", e.target.value.replace(/\D/g, ""))} placeholder="3306" />
            </label>
            <label className={label}>
              User
              <input className="field-input md:w-full" value={form.user} autoComplete="off" onChange={(e) => set("user", e.target.value)} placeholder="e.g. mkc_copy" />
            </label>
            <PasswordInput
              name="mysqlPassword"
              label="Password"
              inputClassName="md:w-full"
              value={form.password}
              onChange={(e) => set("password", e.target.value)}
              autoComplete="new-password"
              placeholder={keepsSavedPassword ? "Saved (leave empty to keep)" : ""}
            />
            <label className={label}>
              Database
              <input className="field-input md:w-full" value={form.database} onChange={(e) => set("database", e.target.value)} placeholder="busy_copy" />
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-sm text-ink-2">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-brand" checked={form.ssl} onChange={(e) => set("ssl", e.target.checked)} /> Use SSL
            </label>
            {form.ssl && (
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={form.trustServerCertificate} onChange={(e) => set("trustServerCertificate", e.target.checked)} />
                Trust the server&rsquo;s certificate <span className="text-xs text-ink-3">(self-signed on shop network)</span>
              </label>
            )}
          </div>
          <p className="max-w-[80ch] text-xs text-ink-3">
            Use a MySQL user that may create tables in this database (it is created on the first copy if it doesn&rsquo;t exist). The copy replaces only BUSY&rsquo;s tables in it (Master1, Tran1, Tran2 and so on), so give it a database of its own.
          </p>

          {probe && (
            <div className={`rounded-xl border px-4 py-3 text-sm ${probe.ok && probe.supported ? "border-brand/40 bg-brand-soft/50" : "border-danger/30 bg-danger-soft"}`} aria-live="polite">
              {probe.ok ? (
                <>
                  <p className={`flex items-center gap-2 font-semibold ${probe.supported ? "text-brand-strong" : "text-danger"}`}>
                    {probe.supported ? <CircleCheck size={16} /> : <CircleX size={16} />} Connected: {probe.product}, signed in as {probe.login}.
                    {!probe.supported && " This version is too old; use MySQL 8.0+ or MariaDB 10.6+."}
                  </p>
                  <p className="mt-1 pl-6 text-xs text-ink-2">
                    {probe.databaseExists
                      ? probe.copy
                        ? `${form.database} already has a copy from ${when(probe.copy.copiedAt)} (${n(probe.copy.totalRows)} rows).`
                        : `${form.database} exists and has no copy yet.`
                      : `${form.database} doesn't exist yet; the first copy creates it.`}
                  </p>
                </>
              ) : (
                <>
                  <p className="flex items-start gap-2 font-semibold text-danger">
                    <CircleX size={16} className="mt-0.5 shrink-0" /> {probe.hint || probe.error || "Could not connect."}
                  </p>
                  {probe.error && probe.hint && <p className="mt-1 break-words pl-6 text-xs text-ink-3">{probe.error}</p>}
                </>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 border-t border-rule/80 pt-3">
            <button
              type="button"
              onClick={test}
              disabled={busy !== null}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-brand bg-surface px-4 text-sm font-semibold text-brand-strong hover:bg-brand-soft md:h-9 md:text-xs"
            >
              {busy === "test" ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />} Test connection
            </button>
            <button
              type="button"
              onClick={save}
              disabled={!canSave || busy !== null}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-40 md:h-9 md:text-xs"
            >
              {busy === "save" && <Loader2 size={14} className="animate-spin" />} Save
            </button>
            <span className="text-xs text-ink-3">{canSave ? "Saving doesn't switch the screens; you choose that below after a copy." : "Test the connection first."}</span>
          </div>
        </div>
      )}

      {s.configured && (
        <div className="grid gap-0 divide-y divide-rule/80 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          {/* Copy */}
          <div className="flex flex-col gap-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                <span className="grid size-6 place-items-center rounded-md bg-brand-soft text-brand-strong">
                  <Copy size={13} aria-hidden />
                </span>
                Copy from SQL Server
              </h3>
              {running ? (
                <button
                  type="button"
                  onClick={() => act("cancel")}
                  className="h-9 rounded-lg border border-danger/40 bg-danger-soft/50 px-3 text-xs font-semibold text-danger hover:bg-danger-soft"
                >
                  Stop copying
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => act("copy")}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-50"
                >
                  {busy === "copy" && <Loader2 size={13} className="animate-spin" />} Copy now
                </button>
              )}
            </div>

            {running && job ? (
              <div className="rounded-xl border border-brand/25 bg-brand-soft/30 p-3.5" aria-live="polite">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-brand-strong">
                    {job.step === "swapping" ? "Switching to the new copy…" : `${job.step === "indexing" ? "Indexing" : "Copying"} ${job.table ?? ""}`}
                  </span>
                  <span className="tnum font-semibold text-ink">
                    {n(job.rowsDone)} / {n(job.rowsTotal)} ({pct}%)
                  </span>
                </div>
                <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-white/80 dark:bg-surface/80" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                  <div className="sys-progress-striped h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${Math.max(4, pct)}%` }} />
                </div>
                <p className="mt-2 text-xs text-ink-3">The screens keep showing the previous copy (or SQL Server) until this one is complete.</p>
              </div>
            ) : (
              <>
                {job && job.state !== "done" && (
                  <p className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${job.state === "failed" ? "border-danger/25 bg-danger-soft text-danger" : "border-rule bg-sunken text-ink-2"}`}>
                    <TriangleAlert size={14} className="mt-0.5 shrink-0" />
                    <span>
                      {job.state === "failed" ? `The last copy failed: ${job.error}` : "The last copy was stopped."} The previous copy is unchanged.
                    </span>
                  </p>
                )}

                {latest ? (
                  <div className="flex flex-col gap-3">
                    <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                      <div className="dev-spec-tile min-w-0">
                        <dt className="text-[0.68rem] text-ink-3">Total rows</dt>
                        <dd className="tnum mt-0.5 truncate font-display text-sm font-bold text-ink">{n(latest.totalRows)}</dd>
                      </div>
                      <div className="dev-spec-tile min-w-0">
                        <dt className="text-[0.68rem] text-ink-3">Copy time</dt>
                        <dd className="tnum mt-0.5 truncate font-display text-sm font-bold text-ink">{latest.seconds}s</dd>
                      </div>
                      <div className="dev-spec-tile col-span-2 min-w-0 sm:col-span-1">
                        <dt className="text-[0.68rem] text-ink-3">Triggered by</dt>
                        <dd className="mt-0.5 truncate font-semibold text-ink">{latest.by === "schedule" ? "Scheduled" : latest.by || "Manual"}</dd>
                      </div>
                    </dl>
                    <p className="text-xs text-ink-3">
                      Copied <strong className="font-medium text-ink">{when(latest.copiedAt)}</strong> from <span className="font-mono text-ink-2">{latest.sourceDatabase}</span>.
                    </p>
                    <details className="group/tbl rounded-lg border border-rule/80 bg-canvas/80">
                      <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-xs font-medium text-ink-2 hover:text-ink">
                        <span>Copied tables ({latest.tables.length})</span>
                        <ChevronDown size={13} className="transition-transform duration-150 group-open/tbl:rotate-180" aria-hidden />
                      </summary>
                      <ul className="grid grid-cols-1 gap-x-4 gap-y-1 border-t border-rule/70 px-3 py-2 text-xs sm:grid-cols-2 xl:grid-cols-3">
                        {latest.tables.map((t) => (
                          <li key={t.name} className="flex min-w-0 justify-between gap-2">
                            <span className="truncate font-mono text-ink-2">{t.name}</span>
                            <span className="tnum shrink-0 text-ink-3">{n(t.rows)}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </div>
                ) : (
                  <p className="rounded-xl border border-dashed border-rule bg-canvas/70 px-3.5 py-3 text-xs leading-relaxed text-ink-3">
                    No copy yet. A copy reads every BUSY table once (nothing in SQL Server is changed) and takes a minute or two.
                  </p>
                )}
              </>
            )}

            <div className="mt-auto flex flex-wrap items-end gap-3 border-t border-rule/80 pt-3.5">
              <label className={`${label} flex-1 min-w-44`}>
                Copy automatically
                <select
                  className="field-input md:w-full"
                  value={s.autoCopyMinutes}
                  disabled={busy !== null}
                  onChange={(e) => act("schedule", { autoCopyMinutes: Number(e.target.value), copyAfterRestore: s.copyAfterRestore })}
                >
                  {SCHEDULE.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-rule bg-surface px-3 text-xs font-medium text-ink-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand"
                  checked={s.copyAfterRestore}
                  disabled={busy !== null}
                  onChange={(e) => act("schedule", { autoCopyMinutes: s.autoCopyMinutes, copyAfterRestore: e.target.checked })}
                />
                Also after restore
              </label>
            </div>
          </div>

          {/* Compare + switch */}
          <div className="flex flex-col gap-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                <span className="grid size-6 place-items-center rounded-md bg-credit-soft text-credit">
                  <GitCompareArrows size={13} aria-hidden />
                </span>
                Check and switch
              </h3>
              <button
                type="button"
                disabled={busy !== null || running || !latest}
                onClick={() => act("compare")}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-brand bg-surface px-3 text-xs font-semibold text-brand-strong hover:bg-brand-soft disabled:opacity-40"
              >
                {busy === "compare" && <Loader2 size={13} className="animate-spin" />}
                {busy === "compare" ? "Comparing…" : "Compare with SQL Server"}
              </button>
            </div>

            {cmp ? (
              <div className="flex flex-col gap-2">
                <p className={`text-xs font-semibold ${cmp.different || cmp.errors ? "text-danger" : "text-brand-strong"}`}>
                  {cmp.different || cmp.errors
                    ? `${cmp.different + cmp.errors} of ${cmp.rows.length} screens differ from SQL Server (${when(cmp.at)}).`
                    : `All ${cmp.rows.length} screens match SQL Server (${when(cmp.at)}).`}
                  {latest && new Date(cmp.at) < new Date(latest.finishedAt) && <span className="font-normal text-ink-3"> A newer copy was made since; compare again.</span>}
                </p>
                <p className="text-[0.72rem] text-ink-3">If BUSY posted bills after the copy, those show as differences until the next copy.</p>
                <div className="max-h-72 overflow-auto rounded-xl border border-rule bg-surface">
                  <table className="ledger text-xs">
                    <thead>
                      <tr>
                        <th>Screen</th>
                        <th>Result</th>
                        <th className="num">SQL Server</th>
                        <th className="num">MySQL</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cmp.rows.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <span className="font-medium text-ink">{r.label}</span>
                            {(r.diffs.length > 0 || r.error) && r.status !== "order" && (
                              <ul className="mt-0.5 break-all font-mono text-[0.7rem] text-ink-3">
                                {r.error && <li>{r.error}</li>}
                                {r.diffs.slice(0, 4).map((d) => (
                                  <li key={d}>{d}</li>
                                ))}
                              </ul>
                            )}
                          </td>
                          <td className="whitespace-nowrap">
                            <span
                              className={`inline-block rounded-full border px-2 py-0.25 text-[0.68rem] font-semibold ${STATUS_BADGE[r.status].cls}`}
                              title={r.status === "order" ? "Same rows; rows with equal sort values came back in another order" : undefined}
                            >
                              {STATUS_BADGE[r.status].text}
                            </span>
                          </td>
                          <td className={`num tnum ${r.mssqlMs < r.mysqlMs ? "font-semibold text-brand-strong" : "text-ink-2"}`}>{n(r.mssqlMs)} ms</td>
                          <td className={`num tnum ${r.mysqlMs < r.mssqlMs ? "font-semibold text-brand-strong" : "text-ink-2"}`}>{n(r.mysqlMs)} ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-rule bg-canvas/70 px-3.5 py-3 text-xs leading-relaxed text-ink-3">
                Runs every screen&rsquo;s queries on both databases and compares the answers. Do this after a copy, before switching the screens.
              </p>
            )}

            <div className="mt-auto border-t border-rule/80 pt-3.5">
              <p className="mb-2.5 flex items-center gap-2 font-display text-xs font-semibold uppercase tracking-wider text-ink-3">
                <Database size={13} className="text-brand" aria-hidden /> Screens read from
              </p>
              <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Screens read from">
                {(["mssql", "mysql"] as const).map((e) => {
                  const selected = st.engine === e;
                  return (
                    <button
                      key={e}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={busy !== null || (e === "mysql" && !latest)}
                      onClick={() =>
                        !selected &&
                        act(
                          "use",
                          { engine: e },
                          e === "mysql"
                            ? `Switch every screen to the MySQL copy? Figures will be as of the last copy${latest ? ` (${when(latest.copiedAt)})` : ""}, not live.`
                            : undefined,
                        )
                      }
                      className={`flex flex-col items-start rounded-xl border p-3 text-left transition-all disabled:opacity-40 ${
                        selected
                          ? e === "mysql"
                            ? "border-coconut bg-coconut-soft/45 shadow-[0_0_0_3px_rgba(224,123,18,0.13)]"
                            : "border-brand bg-brand-soft/45 shadow-[0_0_0_3px_rgba(31,107,71,0.13)]"
                          : "border-rule bg-surface hover:border-brand/50"
                      }`}
                    >
                      <span className="text-xs font-semibold text-ink">{e === "mssql" ? "SQL Server (live)" : "MySQL copy"}</span>
                      <span className="mt-0.5 text-[0.7rem] text-ink-3">{e === "mssql" ? "Real-time BUSY data" : latest ? "Snapshot copy" : "Copy first"}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-xs text-ink-3">
                {st.engine === "mysql"
                  ? "Everyone sees the copy's figures. Switch back here at any time."
                  : latest
                    ? "SQL Server is live; the copy is only as fresh as its last copy."
                    : "Available after the first copy."}
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
