"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

const TAB_ID_KEY = "mkc_tab_id";
const HEARTBEAT_MS = 25_000;

function getTabId(): string {
  try {
    const existing = window.sessionStorage.getItem(TAB_ID_KEY);
    if (existing && /^[A-Za-z0-9_-]{6,64}$/.test(existing)) return existing;
    const created =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(TAB_ID_KEY, created);
    return created;
  } catch {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

/**
 * Keeps live online presence accurate while any authenticated tab is open, and immediately
 * redirects the browser back to /login if an administrator signs out or blocks this account.
 */
export function PresencePing() {
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  const tabIdRef = useRef<string | null>(null);
  const kickedRef = useRef(false);

  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    const tabId = (tabIdRef.current ??= getTabId());
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const schedule = (ms: number) => {
      if (cancelled || kickedRef.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void ping(), ms);
    };

    const ping = async (isNav = false) => {
      if (cancelled || kickedRef.current) return;
      if (document.hidden) {
        schedule(HEARTBEAT_MS);
        return;
      }
      try {
        const res = await fetch("/api/presence", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "manual",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tabId, path: pathRef.current, ...(isNav ? { nav: true } : {}) }),
        });
        if (cancelled) return;
        if (res.type === "opaqueredirect" || res.redirected) {
          kickedRef.current = true;
          window.location.replace("/login");
          return;
        }
        if (res.status === 401) {
          kickedRef.current = true;
          let reason = "";
          try {
            const data = (await res.json()) as { reason?: string };
            if (
              data.reason === "blocked" ||
              data.reason === "signedout" ||
              data.reason === "quick-idle" ||
              data.reason === "hours" ||
              data.reason === "network"
            ) {
              reason = data.reason;
            }
          } catch {
            // ignore parse errors
          }
          window.location.replace(reason ? `/login?reason=${reason}` : "/login");
          return;
        }
      } catch {
        // Temporary network hiccup — retry on next interval.
      }
      schedule(HEARTBEAT_MS);
    };

    const onVisible = () => {
      if (!document.hidden && !cancelled && !kickedRef.current) {
        void ping();
      }
    };

    const onPageHide = () => {
      if (kickedRef.current) return;
      try {
        const payload = JSON.stringify({ leave: true, tabId });
        if (navigator.sendBeacon) {
          navigator.sendBeacon("/api/presence", new Blob([payload], { type: "application/json" }));
        }
      } catch {
        // best-effort tab-close beacon
      }
    };

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", onPageHide);
    void ping(true);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  // Also send an immediate ping whenever the user switches screens so admins see their current screen live.
  useEffect(() => {
    const tabId = tabIdRef.current;
    if (!tabId || kickedRef.current || document.hidden) return;
    void fetch("/api/presence", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "manual",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tabId, path: pathname, nav: true }),
    })
      .then(async (res) => {
        if (kickedRef.current) return;
        if (res.type === "opaqueredirect" || res.redirected) {
          kickedRef.current = true;
          window.location.replace("/login");
        } else if (res.status === 401) {
          kickedRef.current = true;
          let reason = "";
          try {
            const data = (await res.json()) as { reason?: string };
            if (
              data.reason === "blocked" ||
              data.reason === "signedout" ||
              data.reason === "quick-idle" ||
              data.reason === "hours" ||
              data.reason === "network"
            ) {
              reason = data.reason;
            }
          } catch {
            // ignore
          }
          window.location.replace(reason ? `/login?reason=${reason}` : "/login");
        }
      })
      .catch(() => undefined);
  }, [pathname]);

  return null;
}
