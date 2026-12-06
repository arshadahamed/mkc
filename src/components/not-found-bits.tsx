"use client";

import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";

/** The address that wasn't found, as a receipt line. */
export function RequestedPath() {
  const path = usePathname() || "/";
  return (
    <span className="block truncate" title={path}>
      {path}
    </span>
  );
}

/** Back to the previous screen, or home when this tab was opened straight on the missing page. */
export function BackButton({ fallback, className }: { fallback: string; className: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => (window.history.length > 1 ? router.back() : router.push(fallback))}
      className={className}
    >
      <ArrowLeft size={16} aria-hidden /> Go back
    </button>
  );
}
