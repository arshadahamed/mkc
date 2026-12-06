"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ImageUp, Loader2, Trash2 } from "lucide-react";

/**
 * Upload or remove the logo / favicon on Settings > Branding. Shows the chosen file before it is
 * saved; the server checks the real image type and size again.
 */
export function BrandUpload({
  kind,
  current,
  title,
  limits,
  accept,
  maxBytes,
  builtIn,
  tile,
}: {
  kind: "logo" | "favicon";
  current: string | null;
  title: string;
  limits: string;
  accept: string;
  maxBytes: number;
  /** What shows when nothing is uploaded. */
  builtIn: ReactNode;
  /** Preview box classes (size and shape). */
  tile: string;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ file: File; url: string } | null>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});

  const clearPick = () => {
    if (picked) URL.revokeObjectURL(picked.url);
    setPicked(null);
    if (input.current) input.current.value = "";
  };

  const send = async (method: "POST" | "DELETE") => {
    setBusy(method === "POST" ? "upload" : "remove");
    setMsg({});
    try {
      let res: Response;
      if (method === "POST") {
        const body = new FormData();
        body.set("kind", kind);
        body.set("file", picked!.file);
        res = await fetch("/api/admin/branding", { method, body });
      } else {
        res = await fetch(`/api/admin/branding?kind=${kind}`, { method });
      }
      const data = (await res.json().catch(() => ({}))) as { ok?: string; error?: string };
      if (!res.ok || data.error) setMsg({ error: data.error || "That didn't work. Try again." });
      else {
        setMsg({ ok: data.ok });
        clearPick();
        router.refresh();
      }
    } catch {
      setMsg({ error: "Couldn't reach the server. Check the connection and try again." });
    } finally {
      setBusy(null);
    }
  };

  const shown = picked?.url ?? current;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-4">
        <span className={`grid shrink-0 place-items-center overflow-hidden border border-rule bg-white ${tile}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {shown ? <img src={shown} alt={`${title} preview`} className="max-h-full max-w-full object-contain" /> : builtIn}
        </span>
        <div className="min-w-0 text-sm">
          <p className="font-semibold text-ink">{title}</p>
          <p className="text-xs text-ink-3">
            {picked ? `${picked.file.name}, ${Math.ceil(picked.file.size / 1024)} KB, not saved yet` : current ? "Uploaded" : "Built-in"}. {limits}.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          accept={accept}
          className="sr-only"
          id={`brand-${kind}`}
          onChange={(e) => {
            const f = e.target.files?.[0];
            setMsg({});
            if (!f) return;
            if (f.size > maxBytes) {
              setMsg({ error: `That file is ${Math.ceil(f.size / 1024)} KB. ${limits}.` });
              e.target.value = "";
              return;
            }
            if (picked) URL.revokeObjectURL(picked.url);
            setPicked({ file: f, url: URL.createObjectURL(f) });
          }}
        />
        {picked ? (
          <>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => send("POST")}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-brand px-3 text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-60 md:h-9"
            >
              {busy === "upload" ? <Loader2 size={15} className="animate-spin" /> : <ImageUp size={15} />} Save {kind === "logo" ? "logo" : "icon"}
            </button>
            <button type="button" disabled={busy !== null} onClick={clearPick} className="h-10 px-2 text-sm text-ink-3 hover:text-ink md:h-9">
              Cancel
            </button>
          </>
        ) : (
          <label
            htmlFor={`brand-${kind}`}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-rule bg-surface px-3 text-sm font-medium hover:border-brand focus-within:ring-3 focus-within:ring-brand-soft md:h-9"
          >
            <ImageUp size={15} /> {current ? "Replace" : "Choose image"}
          </label>
        )}
        {current && !picked && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => {
              if (window.confirm(`Remove the uploaded ${kind === "logo" ? "logo" : "browser tab icon"}? The built-in one shows again.`)) send("DELETE");
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-md px-2 text-sm text-danger hover:bg-danger/10 disabled:opacity-60 md:h-9"
          >
            {busy === "remove" ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} Remove
          </button>
        )}
      </div>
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
