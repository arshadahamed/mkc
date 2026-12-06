"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Ultra-slim top-of-viewport navigation progress bar that responds on the exact frame a user clicks
 * any internal link or submits a GET filter/search form, then glides to completion as the new screen renders.
 */
export function RouteProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const routeKey = `${pathname}?${searchParams.toString()}`;

  const [state, setState] = useState<"idle" | "loading" | "finishing">("idle");
  const [pct, setPct] = useState(0);

  const trickleRef = useRef<number | null>(null);
  const finishRef = useRef<number | null>(null);
  const safetyRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const prevKeyRef = useRef(routeKey);

  const clearTimers = useCallback(() => {
    if (trickleRef.current !== null) {
      window.clearInterval(trickleRef.current);
      trickleRef.current = null;
    }
    if (finishRef.current !== null) {
      window.clearTimeout(finishRef.current);
      finishRef.current = null;
    }
    if (safetyRef.current !== null) {
      window.clearTimeout(safetyRef.current);
      safetyRef.current = null;
    }
  }, []);

  const done = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    clearTimers();
    setPct(100);
    setState("finishing");
    finishRef.current = window.setTimeout(() => {
      setState("idle");
      setPct(0);
    }, 260);
  }, [clearTimers]);

  const start = useCallback(() => {
    clearTimers();
    activeRef.current = true;
    setState("loading");
    setPct(16);
    trickleRef.current = window.setInterval(() => {
      setPct((cur) => {
        if (cur >= 88) return cur;
        const step = cur < 45 ? 9 : cur < 70 ? 4.5 : 1.8;
        return Math.min(88, cur + step);
      });
    }, 180);
    // Safety release if a navigation is cancelled or returns a download/204.
    safetyRef.current = window.setTimeout(() => {
      done();
    }, 22_000);
  }, [clearTimers, done]);

  // Complete cleanly whenever pathname or query parameters commit.
  useEffect(() => {
    if (prevKeyRef.current !== routeKey) {
      prevKeyRef.current = routeKey;
      queueMicrotask(done);
    }
  }, [routeKey, done]);

  // Listen for internal link clicks and GET filter/search form submissions.
  useEffect(() => {
    const onClick = (ev: MouseEvent) => {
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      const anchor = (ev.target as HTMLElement | null)?.closest<HTMLAnchorElement>("a[href]");
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) return;
      let targetUrl: URL;
      try {
        targetUrl = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (targetUrl.origin !== window.location.origin) return;
      // Ignore API/export downloads or hash-only jumps on the same page.
      if (targetUrl.pathname.startsWith("/api/")) return;
      if (targetUrl.pathname === window.location.pathname && targetUrl.search === window.location.search) return;
      start();
    };

    const onSubmit = (ev: SubmitEvent) => {
      if (ev.defaultPrevented) return;
      const form = ev.target as HTMLFormElement | null;
      if (!form || form.tagName !== "FORM") return;
      const method = (form.getAttribute("method") || "get").toLowerCase();
      if (method !== "get") return;
      if (form.target && form.target !== "_self") return;
      const actionAttr = form.getAttribute("action");
      let targetUrl: URL;
      try {
        targetUrl = new URL(actionAttr || window.location.pathname, window.location.href);
      } catch {
        return;
      }
      if (targetUrl.origin !== window.location.origin) return;
      if (targetUrl.pathname.startsWith("/api/")) return;
      // Serialize the GET form's submitted parameters so re-applying identical filters doesn't stall the bar.
      const fd = new FormData(form);
      const submitter = ev.submitter as HTMLButtonElement | HTMLInputElement | null;
      if (submitter?.name) fd.append(submitter.name, submitter.value);
      const nextParams = new URLSearchParams();
      for (const [k, v] of fd.entries()) {
        if (typeof v === "string") nextParams.append(k, v);
      }
      const curParams = new URLSearchParams(window.location.search);
      if (targetUrl.pathname === window.location.pathname && nextParams.toString() === curParams.toString()) return;
      start();
    };

    const onPopState = () => {
      const nextKey = `${window.location.pathname}?${new URLSearchParams(window.location.search).toString()}`;
      if (nextKey !== prevKeyRef.current) start();
    };

    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    window.addEventListener("popstate", onPopState);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("popstate", onPopState);
      clearTimers();
    };
  }, [start, clearTimers]);

  if (state === "idle") return null;

  return (
    <div
      aria-hidden="true"
      data-public
      className={`route-progress-track no-print ${state === "finishing" ? "is-finishing" : ""}`}
    >
      <div className="route-progress-bar" style={{ transform: `scaleX(${pct / 100})` }} />
    </div>
  );
}
