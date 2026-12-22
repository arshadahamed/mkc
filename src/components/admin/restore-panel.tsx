"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, CircleCheck, CircleX, CloudDownload, FileArchive, FileUp, HardDrive, Loader2, Terminal, Trash2, TriangleAlert } from "lucide-react";
import type { RestoreJob, SyncStatus, UploadMeta } from "@/lib/restore";

interface PanelData {
  job: RestoreJob | null;
  status: SyncStatus | null;
  uploads: UploadMeta[];
  cloud: boolean;
}

const when = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "";
const day = (iso?: string | null) => (iso ? new Date(iso + (iso.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const mb = (n?: number) => (n ? `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB` : "");
const SOURCE: Record<string, string> = { upload: "Uploaded file", "cloud-mkc": "Cloud backup", "cloud-folder": "Cloud folder", cloud: "Cloud" };

export function RestorePanel({
  initial,
  appDatabase,
  maxUploadMb,
  websiteElsewhere = null,
}: {
  initial: PanelData;
  appDatabase: string;
  maxUploadMb: number;
  /** Server the website reads when it isn't this PC (e.g. the ERP PC); null when it is this PC. */
  websiteElsewhere?: string | null;
}) {
  const router = useRouter();
  const [data, setData] = useState<PanelData>(initial);
  const [upload, setUpload] = useState<{ phase: "idle" | "uploading" | "checking" | "error"; pct: number; name?: string; error?: string }>({ phase: "idle", pct: 0 });
  const [dragging, setDragging] = useState(false);
  const [openId, setOpenId] = useState<string | null>(initial.uploads[0]?.id ?? null);
  const [target, setTarget] = useState(initial.uploads[0] ? defaultTarget(initial.uploads[0], appDatabase) : "");
  const [confirm, setConfirm] = useState("");
  const [force, setForce] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  /** The restore waiting for a two-step code (accounts with two-step sign-in confirm restores with one). */
  const [codeFor, setCodeFor] = useState<Record<string, unknown> | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeBusy, setCodeBusy] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);
  const wasRunning = useRef(initial.job?.state === "running");

  const refresh = useCallback(async () => {
    const res = await fetch("/api/admin/restore", { cache: "no-store" });
    if (res.ok) setData(await res.json());
  }, []);

  const running = data.job?.state === "running";
  useEffect(() => {
    if (!running) {
      if (wasRunning.current) {
        wasRunning.current = false;
        router.refresh();
      }
      return;
    }
    wasRunning.current = true;
    const t = setInterval(refresh, 1500);
    return () => clearInterval(t);
  }, [running, refresh, router]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [data.job?.lines.length]);

  function openUpload(u: UploadMeta | null) {
    setOpenId(u?.id ?? null);
    setConfirm("");
    if (u?.header) setTarget(defaultTarget(u, appDatabase));
  }

  function sendFile(file: File) {
    setActionError(null);
    if (file.size > maxUploadMb * 1048576) {
      setUpload({ phase: "error", pct: 0, name: file.name, error: `The file is larger than ${maxUploadMb} MB.` });
      return;
    }
    if (!/\.(bak|zip|7z)$/i.test(file.name)) {
      setUpload({ phase: "error", pct: 0, name: file.name, error: "Choose a .bak, .zip or .7z file." });
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/restore/upload");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && setUpload({ phase: "uploading", pct: e.loaded / e.total, name: file.name });
    xhr.upload.onload = () => setUpload({ phase: "checking", pct: 1, name: file.name });
    xhr.onerror = () => setUpload({ phase: "error", pct: 0, name: file.name, error: "The upload failed. Check the connection and try again." });
    xhr.onload = async () => {
      let body: { upload?: UploadMeta; error?: string; requireSuperAdminSetup?: boolean; setupUrl?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* non-JSON */
      }
      if (body.requireSuperAdminSetup) {
        window.location.assign(body.setupUrl || "/setup?next=%2Fadmin%2Fsystem%23restore&reason=restore");
        return;
      }
      if (xhr.status >= 400 || !body.upload) {
        setUpload({ phase: "error", pct: 0, name: file.name, error: body.error || `Upload failed (${xhr.status}).` });
        return;
      }
      setUpload({ phase: "idle", pct: 0 });
      await refresh();
      openUpload(body.upload);
    };
    setUpload({ phase: "uploading", pct: 0, name: file.name });
    xhr.send(file);
  }

  async function post(payload: Record<string, unknown>) {
    setActionError(null);
    setCodeError(null);
    const res = await fetch("/api/admin/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const body = (await res.json().catch(() => ({}))) as { error?: string; requireSuperAdminSetup?: boolean; setupUrl?: string; needsCode?: boolean; codeReason?: string };
    if (body.requireSuperAdminSetup) {
      window.location.assign(body.setupUrl || "/setup?next=%2Fadmin%2Fsystem%23restore&reason=restore");
      return;
    }
    if (body.needsCode) {
      // Two-step accounts confirm a restore with a current code; keep what they asked for and ask for the code.
      const rest = { ...payload };
      delete rest.code;
      setCodeFor(rest);
      setCode("");
      setCodeError(body.codeReason === "required" ? null : body.error || "That code didn't work.");
      return;
    }
    setCodeFor(null);
    if (!res.ok) setActionError(body.error || "That didn't work.");
    await refresh();
  }

  async function remove(id: string) {
    await fetch(`/api/admin/restore?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (openId === id) openUpload(null);
    await refresh();
  }

  const dbs = Object.entries(data.status?.databases ?? {}).filter(([k]) => k !== "_run");
  const runError = data.status?.databases?._run;
  const job = data.job;
  const busy = running || upload.phase === "uploading" || upload.phase === "checking";

  return (
    <div id="restore" className="flex scroll-mt-20 flex-col gap-5">
      {codeFor && (
        <form
          className="sys-panel flex flex-col gap-3 border-danger/30 p-4"
          aria-labelledby="restore-code-title"
          onSubmit={async (e) => {
            e.preventDefault();
            setCodeBusy(true);
            try {
              await post({ ...codeFor, code });
            } finally {
              setCodeBusy(false);
            }
          }}
        >
          <div>
            <h2 id="restore-code-title" className="font-display text-base font-semibold text-ink">
              Confirm with your two-step code
            </h2>
            <p className="mt-0.5 text-xs text-ink-3">
              {codeFor.action === "cloud-sync" ? "Fetching from the cloud" : `Restoring into ${String(codeFor.target ?? "")}`} replaces data, so your account confirms it with the current code
              from your authenticator app, or an unused recovery code.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-3">
              Code
              <input
                id="restore-two-step-code"
                className="field-input w-44"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={20}
                spellCheck={false}
                disabled={codeBusy}
              />
            </label>
            <button
              type="submit"
              disabled={codeBusy || code.trim().length < 6}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-danger px-4 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40 md:h-9 md:text-xs"
            >
              {codeBusy && <Loader2 size={15} className="animate-spin" />} Confirm and start
            </button>
            <button
              type="button"
              onClick={() => {
                setCodeFor(null);
                setCodeError(null);
              }}
              className="inline-flex h-10 items-center rounded-lg border border-rule bg-surface px-4 text-sm font-medium text-ink-2 hover:border-brand/50 md:h-9 md:text-xs"
            >
              Cancel
            </button>
          </div>
          {codeError && (
            <p role="alert" className="text-sm font-medium text-danger">
              {codeError}
            </p>
          )}
        </form>
      )}
      {/* 1. What data this PC has */}
      <section data-sys-panel className="sys-panel">
        <div className="sys-panel-header">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-credit-soft text-credit">
              <HardDrive size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-semibold text-ink">Data on this PC</h2>
                <span className={`rounded-full border px-2.5 py-0.5 text-[0.7rem] font-semibold ${data.cloud ? "border-brand/25 bg-brand-soft text-brand-strong" : "border-coconut/35 bg-coconut-soft text-coconut-ink"}`}>
                  {data.cloud ? "Cloud sync ready" : "Cloud sync not configured"}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-ink-3">Refreshed every morning from the shop&rsquo;s nightly cloud backup, or by restoring a file below.</p>
            </div>
          </div>

          <div className="no-print flex flex-wrap items-center gap-3">
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-rule bg-surface px-3 text-xs font-medium text-ink-2 transition-colors hover:border-brand/50 md:min-h-9">
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} className="h-4 w-4 accent-brand" disabled={busy} />
              Restore even if up to date
            </label>
            <button
              type="button"
              disabled={busy || !data.cloud}
              onClick={() => post({ action: "cloud-sync", force })}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-50 md:h-9 md:text-xs"
            >
              <CloudDownload size={15} /> Fetch newest from cloud
            </button>
          </div>
        </div>

        {websiteElsewhere && (
          <p className="flex items-start gap-2.5 border-b border-coconut/25 bg-coconut-soft/75 px-5 py-2.5 text-xs leading-relaxed text-coconut-ink">
            <TriangleAlert size={15} className="mt-0.5 shrink-0" />
            <span>
              The website currently reads <strong>{appDatabase}</strong> directly on <strong>{websiteElsewhere}</strong>, so it already shows live data. Cloud syncs and file restores below update this PC&rsquo;s own SQL Server
              and won&rsquo;t change what the website shows until you switch the connection back to this PC.
            </span>
          </p>
        )}

        {!data.cloud && (
          <p className="border-b border-coconut/25 bg-coconut-soft/60 px-5 py-2.5 text-xs leading-relaxed text-coconut-ink">
            Cloud sync isn&rsquo;t set up on this PC yet. Run <code className="rounded bg-white/70 px-1.5 py-0.5 font-mono text-[0.72rem] dark:bg-surface/80">sync\setup-cloud.ps1</code> once (see docs/BACKUP_SYNC.md). Restoring an uploaded file works without it.
          </p>
        )}

        {dbs.length ? (
          <ul className="divide-y divide-rule/80">
            {dbs.map(([name, r]) => (
              <li key={name} className="flex flex-col gap-3 px-4 py-3.5 sm:px-5 xl:flex-row xl:items-center xl:gap-5">
                <div className="flex min-w-0 items-center gap-2.5 xl:min-w-56">
                  <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${r.ok ? "bg-brand-soft text-brand-strong" : "bg-danger-soft text-danger"}`}>
                    {r.ok ? <CircleCheck size={16} /> : <CircleX size={16} />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="break-all font-mono text-sm font-semibold text-ink">{name}</span>
                      {name === appDatabase && (
                        <span className="rounded-full border border-brand/25 bg-brand-soft px-2 py-0.5 text-[0.68rem] font-semibold text-brand-strong">
                          used by the website
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {r.ok ? (
                  <dl className="grid flex-1 grid-cols-2 gap-2 text-xs xl:grid-cols-4">
                    <div className="dev-spec-tile">
                      <dt className="text-[0.68rem] text-ink-3">Restored</dt>
                      <dd className="mt-0.5 font-semibold text-ink">{when(r.restoredAt)}</dd>
                    </div>
                    <div className="dev-spec-tile">
                      <dt className="text-[0.68rem] text-ink-3">Backup made</dt>
                      <dd className="mt-0.5 font-semibold text-ink">{when(r.backupMadeAt)}</dd>
                    </div>
                    <div className="dev-spec-tile">
                      <dt className="text-[0.68rem] text-ink-3">Latest voucher</dt>
                      <dd className="mt-0.5 font-semibold text-ink">
                        {day(r.lastVoucher)} {r.vouchers ? <span className="tnum font-normal text-ink-3">({r.vouchers.toLocaleString("en-LK")})</span> : null}
                      </dd>
                    </div>
                    <div className="dev-spec-tile">
                      <dt className="text-[0.68rem] text-ink-3">From</dt>
                      <dd className="mt-0.5 font-semibold text-ink">
                        {SOURCE[r.source ?? ""] ?? r.source} {r.by ? <span className="font-normal text-ink-3">by {r.by}</span> : null}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="flex-1 rounded-lg border border-danger/20 bg-danger-soft/50 px-3 py-2 text-xs text-danger">
                    {when(r.attemptedAt)}: {r.error}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-ink-3">No restore has been recorded yet. The data here is whatever was last restored in SSMS.</p>
        )}

        {runError && !runError.ok && (
          <p className="border-t border-danger/20 bg-danger-soft/50 px-5 py-2.5 text-xs font-medium text-danger">Last cloud sync: {runError.error}</p>
        )}
      </section>

      {/* 2. Upload a file */}
      <section data-sys-panel className="sys-panel no-print">
        <div className="sys-panel-header">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
              <FileUp size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-ink">Restore from a backup file</h2>
              <p className="mt-0.5 text-xs text-ink-3">
                A SQL Server backup (.bak), or a .zip / .7z containing one, e.g. from SSMS or SQLBackupAndFTP. Up to {maxUploadMb} MB. The file is checked first; nothing changes until you confirm.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-[0.7rem] font-mono font-semibold text-ink-3">
            <span className="rounded-md border border-rule bg-surface px-2 py-0.5">.bak</span>
            <span className="rounded-md border border-rule bg-surface px-2 py-0.5">.zip</span>
            <span className="rounded-md border border-rule bg-surface px-2 py-0.5">.7z</span>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <label
            data-dragging={dragging ? "true" : undefined}
            className={`sys-dropzone ${busy ? "pointer-events-none opacity-60" : ""}`}
            onDragEnter={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) sendFile(f);
            }}
          >
            <span className="grid size-12 place-items-center rounded-2xl border border-brand/20 bg-brand-soft/80 text-brand-strong shadow-xs">
              <FileUp size={22} aria-hidden />
            </span>
            <span className="mt-1 font-display text-sm font-semibold text-ink">
              {dragging ? "Drop backup file to inspect" : "Choose a backup file"}
            </span>
            <span className="text-xs text-ink-3">or drag and drop here &middot; up to {maxUploadMb} MB</span>
            <input
              type="file"
              accept=".bak,.zip,.7z"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) sendFile(f);
              }}
            />
          </label>

          {upload.phase !== "idle" && (
            <div className="mt-3.5 rounded-xl border border-rule bg-surface px-4 py-3 text-sm" aria-live="polite">
              <div className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2 truncate font-medium text-ink">
                  <FileArchive size={15} className="shrink-0 text-brand" aria-hidden />
                  <span className="truncate">{upload.name}</span>
                </span>
                <span className="tnum shrink-0 text-xs font-semibold text-brand-strong">
                  {upload.phase === "uploading" && `Uploading ${Math.round(upload.pct * 100)}%`}
                  {upload.phase === "checking" && "Checking what's inside…"}
                </span>
              </div>
              {(upload.phase === "uploading" || upload.phase === "checking") && (
                <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-sunken">
                  <div
                    className={`sys-progress-striped h-full rounded-full bg-brand transition-[width] duration-200 ${upload.phase === "checking" ? "animate-pulse" : ""}`}
                    style={{ width: `${Math.max(4, upload.pct * 100)}%` }}
                  />
                </div>
              )}
              {upload.phase === "error" && <p className="mt-1.5 text-xs font-medium text-danger">{upload.error}</p>}
            </div>
          )}

          {data.uploads.length > 0 && (
            <ul className="mt-4 flex flex-col gap-3">
              {data.uploads.map((u) => {
                const h = u.header!;
                const isOpen = u.id === openId;
                const options = Array.from(new Set([h.database, ...h.existingDatabases])).filter((n) => /^BusyComp/.test(n));
                return (
                  <li
                    key={u.id}
                    className={`overflow-hidden rounded-xl border bg-surface transition-all ${
                      isOpen ? "border-brand shadow-[0_12px_28px_-22px_rgba(21,82,58,0.45)]" : "border-rule hover:border-brand/50"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => openUpload(isOpen ? null : u)}
                      className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-left transition-colors hover:bg-[#f9fbf8] dark:hover:bg-sunken/50"
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sunken text-ink-2">
                          <FileArchive size={16} aria-hidden />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-ink">{u.fileName}</span>
                          <span className="block text-xs text-ink-3">
                            {h.database} &middot; made {when(h.backupFinish)}
                          </span>
                        </span>
                      </span>
                      <ChevronDown size={16} className={`shrink-0 text-ink-3 transition-transform duration-150 ${isOpen ? "rotate-180 text-brand" : ""}`} aria-hidden />
                    </button>

                    {isOpen && (
                      <div className="border-t border-rule/80 bg-[#f6f8f5] p-4 dark:bg-sunken/45">
                        <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2 xl:grid-cols-4 [&_dd]:break-words">
                          <div className="dev-spec-tile">
                            <dt className="text-[0.68rem] text-ink-3">Database in the file</dt>
                            <dd className="mt-0.5 font-mono font-semibold text-ink">{h.database}</dd>
                          </div>
                          <div className="dev-spec-tile">
                            <dt className="text-[0.68rem] text-ink-3">Made on</dt>
                            <dd className="mt-0.5 font-semibold text-ink">{when(h.backupFinish)}</dd>
                          </div>
                          <div className="dev-spec-tile">
                            <dt className="text-[0.68rem] text-ink-3">From server</dt>
                            <dd className="mt-0.5 font-semibold text-ink">
                              {h.server} <span className="font-normal text-ink-3">(SQL {h.sqlVersion})</span>
                            </dd>
                          </div>
                          <div className="dev-spec-tile">
                            <dt className="text-[0.68rem] text-ink-3">Size</dt>
                            <dd className="tnum mt-0.5 font-semibold text-ink">
                              {mb(u.sizeBytes)} upload, {mb(h.sizeBytes)} database
                            </dd>
                          </div>
                        </dl>
                        {h.backupSets > 1 && <p className="mt-2.5 text-xs text-ink-3">The file holds {h.backupSets} backups; the newest one will be used.</p>}

                        <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-danger/20 bg-surface p-3.5 md:grid-cols-2 md:items-end xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                          <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-ink-3">
                            Restore into
                            <select
                              className="field-input max-w-full md:w-full"
                              value={target}
                              onChange={(e) => {
                                setTarget(e.target.value);
                                setConfirm("");
                              }}
                              disabled={busy}
                            >
                              {options.map((n) => (
                                <option key={n} value={n}>
                                  {n}
                                  {h.existingDatabases.includes(n) ? " (replace existing)" : " (new database)"}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-ink-3">
                            Type the database name to confirm
                            <input
                              className="field-input max-w-full md:w-full"
                              value={confirm}
                              onChange={(e) => setConfirm(e.target.value)}
                              placeholder={target}
                              autoComplete="off"
                              spellCheck={false}
                              disabled={busy}
                            />
                          </label>
                          <div className="flex gap-2 md:col-span-2 xl:col-span-1">
                            <button
                              type="button"
                              disabled={busy || confirm !== target || !target}
                              onClick={() => post({ action: "restore-upload", id: u.id, target, confirm })}
                              className="inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg bg-danger px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40 md:h-9 md:text-xs"
                            >
                              <span className="truncate">{h.existingDatabases.includes(target) ? `Replace ${target}` : `Restore as new ${target || "database"}`}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => remove(u.id)}
                              disabled={busy}
                              aria-label={`Remove ${u.fileName}`}
                              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-rule bg-surface text-ink-3 transition-colors hover:border-danger hover:bg-danger-soft/40 hover:text-danger md:h-9 md:w-9"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>

                        <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-coconut-ink">
                          <TriangleAlert size={14} className="mt-0.5 shrink-0" />
                          <span>
                            {h.existingDatabases.includes(target)
                              ? `Everything in ${target} on this PC is replaced by this backup. The website is unavailable for about a minute.`
                              : `A new database ${target} is created.`}{" "}
                            {target !== appDatabase && `The website reads ${appDatabase}, so it won't show this data unless DB_NAME is changed.`}
                          </span>
                        </p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {actionError && <p className="mt-3 text-sm font-medium text-danger">{actionError}</p>}
        </div>
      </section>

      {/* 3. Progress of the current / last restore (Dark Terminal Console) */}
      {job && (
        <section data-sys-panel className="sys-panel" aria-live="polite">
          <div className="sys-panel-header">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={`grid size-8 shrink-0 place-items-center rounded-lg ${
                  job.state === "running"
                    ? "bg-brand-soft text-brand-strong"
                    : job.state === "done"
                      ? "bg-brand-soft text-brand-strong"
                      : "bg-danger-soft text-danger"
                }`}
              >
                {job.state === "running" && <Loader2 size={16} className="animate-spin" />}
                {job.state === "done" && <CircleCheck size={16} />}
                {job.state === "failed" && <CircleX size={16} />}
              </span>
              <div className="min-w-0">
                <h2 className="break-words font-display text-sm font-semibold text-ink">
                  {job.state === "running" ? "Restoring" : job.state === "done" ? "Restore finished" : "Restore failed"}: {job.label}
                </h2>
                <p className="text-xs text-ink-3">
                  Started {when(job.startedAt)} by {job.by}
                  {job.finishedAt ? `, finished ${when(job.finishedAt)}` : ""}
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-surface px-2.5 py-0.5 font-mono text-[0.7rem] text-ink-3">
              <Terminal size={12} aria-hidden />
              Restore log
            </span>
          </div>

          {job.state === "failed" && job.result?.error ? (
            <p className="border-b border-danger/25 bg-danger-soft px-5 py-2.5 text-sm font-medium text-danger">{String(job.result.error)}</p>
          ) : null}
          {job.state === "done" && (
            <p className="border-b border-brand/25 bg-brand-soft/75 px-5 py-2.5 text-sm font-medium text-brand-strong">{doneMessage(job, appDatabase)}</p>
          )}

          <pre ref={logRef} className="sys-console max-h-72 overflow-auto whitespace-pre-wrap px-5 py-4 text-[0.75rem] leading-relaxed">
            {job.lines.join("\n") || "Starting…"}
          </pre>
        </section>
      )}
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function defaultTarget(u: UploadMeta, _appDatabase: string): string {
  return u.header!.database;
}

function doneMessage(job: RestoreJob, appDatabase: string): string {
  const r = job.result as { restored?: boolean; message?: string; result?: { vouchers?: number; lastVoucher?: string }; target?: string } | null;
  if (job.kind === "cloud") return r?.message || "Cloud sync finished.";
  const v = r?.result;
  const counts = v?.vouchers ? `: ${v.vouchers.toLocaleString("en-LK")} vouchers, latest on ${day(v.lastVoucher)}` : "";
  const after = r?.target === appDatabase ? " The website shows the new data now." : ` The website still reads ${appDatabase}.`;
  return `${r?.target ?? "Database"} restored${counts}.${after}`;
}
