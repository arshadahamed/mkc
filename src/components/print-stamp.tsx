"use client";

import { useEffect, useRef } from "react";

const stamp = () => new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** "Printed by … on …" at the foot of printouts; the time is filled in when the page is actually printed. */
export function PrintStamp({ name }: { name: string }) {
  const when = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const fill = () => {
      if (when.current) when.current.textContent = stamp();
    };
    fill();
    window.addEventListener("beforeprint", fill);
    return () => window.removeEventListener("beforeprint", fill);
  }, []);
  return (
    <p className="mt-1 hidden text-center text-[0.65rem] text-ink-3 print:block">
      Printed by {name} on <span ref={when} />
    </p>
  );
}
