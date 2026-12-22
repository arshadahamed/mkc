"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Loader2 } from "lucide-react";
import { restoreSettingsAction } from "@/lib/admin-actions";

/**
 * Settings > Maintenance > Settings backup: put back settings from a file made with "Download settings".
 * The file is read here and its text sent to the server, which checks every value before using it.
 */
export function SettingsRestore() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  /** Set when the account has two-step sign-in: the restore waits for a current code. */
  const [askCode, setAskCode] = useState(false);
  const [code, setCode] = useState("");

  async function restore(withCode?: string) {
    if (!file) return;
    setBusy(true);
    setMsg({});
    try {
      const r = await restoreSettingsAction(await file.text(), withCode);
      if (r.needsCode) {
        setAskCode(true);
        setCode("");
        setMsg(r.error ? { error: r.error } : {});
        return;
      }
      setMsg(r);
      if (r.ok) {
        setAskCode(false);
        setFile(null);
        if (input.current) input.current.value = "";
        router.refresh();
      }
    } catch {
      setMsg({ error: "Couldn't restore the settings. Check the connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-rule pt-3">
      <p className="text-sm font-medium text-ink">Restore from a backup</p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          id="settings-backup-file"
          type="file"
          accept=".json,application/json"
          className="sr-only"
          onChange={(e) => {
            setMsg({});
            setAskCode(false);
            const f = e.target.files?.[0] ?? null;
            if (f && f.size > 900_000) {
              setMsg({ error: "That file is too big to be a settings backup." });
              e.target.value = "";
              return;
            }
            setFile(f);
          }}
        />
        <label
          htmlFor="settings-backup-file"
          className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-rule bg-surface px-3 text-sm font-medium text-ink-2 hover:border-brand focus-within:ring-3 focus-within:ring-brand-soft md:h-9"
        >
          <FileUp size={15} aria-hidden /> {file ? "Choose another file" : "Choose backup file"}
        </label>
        {file && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (!window.confirm(`Replace the current settings with the ones in ${file.name}? A copy of the current settings is kept in the data folder.`)) return;
              await restore();
            }}
            className="inline-flex h-10 items-center gap-2 rounded-md bg-danger px-3 text-sm font-semibold text-white hover:bg-danger/90 disabled:opacity-60 md:h-9"
          >
            {busy && <Loader2 size={15} className="animate-spin" />} Restore {file.name.length > 28 ? `${file.name.slice(0, 25)}…` : file.name}
          </button>
        )}
      </div>
      {askCode && file && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            await restore(code);
          }}
        >
          <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
            Two-step code to confirm
            <input
              id="settings-restore-code"
              className="field-input w-44"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={20}
              spellCheck={false}
              disabled={busy}
            />
          </label>
          <button
            type="submit"
            disabled={busy || code.trim().length < 6}
            className="inline-flex h-10 items-center gap-2 rounded-md bg-danger px-3 text-sm font-semibold text-white hover:bg-danger/90 disabled:opacity-60 md:h-9"
          >
            {busy && <Loader2 size={15} className="animate-spin" />} Confirm and restore
          </button>
        </form>
      )}
      <p className="text-xs text-ink-3">Business details, price names, targets, limits, notices and rules come back. The AI key, uploaded logo and icon, users and devices are not changed.</p>
      {msg.error && (
        <p role="alert" className="text-sm text-danger">
          {msg.error}
        </p>
      )}
      {msg.ok && (
        <p role="status" className="text-sm text-brand-strong">
          {msg.ok}
        </p>
      )}
    </div>
  );
}
