"use client";

import { useEffect, useState } from "react";
import { Package, Receipt, ShieldCheck, Wallet } from "lucide-react";
import { LottieIcon } from "@/components/lottie/lottie-icon";
import type { LottieIconName } from "@/components/lottie/icons.generated";

const FEATURES: { icon: LottieIconName; fallback: React.ReactNode; title: string; text: string; tag: string }[] = [
  { icon: "sales", fallback: <Receipt size={18} />, title: "Bills & discounts", text: "Every invoice, list price and net rate", tag: "Invoices" },
  { icon: "items", fallback: <Package size={18} />, title: "Stock by bag & kilo", text: "Both units tracked live from BUSY", tag: "Inventory" },
  { icon: "wallet", fallback: <Wallet size={18} />, title: "Balances & ledgers", text: "Who owes what, and since when", tag: "Accounts" },
  { icon: "shield", fallback: <ShieldCheck size={18} />, title: "Strictly read-only", text: "Nothing here can alter the books", tag: "Protected" },
];

/**
 * Frosted dark-emerald glass bento grid with cursor-tracking radial spotlight glow
 * and animated Lottie icons that draw on entry and replay on hover.
 */
export function AuthFeatures() {
  const [plays, setPlays] = useState<number[]>(() => FEATURES.map(() => 0));

  useEffect(() => {
    const timers = FEATURES.map((_, i) => window.setTimeout(() => setPlays((p) => p.map((v, j) => (j === i ? v + 1 : v))), 2400 + i * 220));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  return (
    <ul className="grid grid-cols-2 gap-3">
      {FEATURES.map((f, i) => (
        <li
          key={f.title}
          onMouseEnter={() => setPlays((p) => p.map((v, j) => (j === i ? v + 1 : v)))}
          className="auth-reveal auth-bento-card group relative overflow-hidden rounded-2xl border border-white/[0.11] bg-[#091814]/55 p-3.5 backdrop-blur-md transition-[border-color,transform,background-color] duration-300 hover:-translate-y-0.5 hover:border-[#ffd58a]/35 hover:bg-[#0b1e18]/72"
        >
          <div className="relative z-10 flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-white/[0.14] to-white/[0.04] text-[#ffd58a] ring-1 ring-white/15 shadow-inner transition-transform duration-300 group-hover:scale-105">
              <LottieIcon name={f.icon} size={20} play={plays[i]} strokeWidth={1.8} fallback={f.fallback} />
            </span>
            <span className="min-w-0">
              <span className="block text-[0.875rem] font-semibold leading-snug text-white">{f.title}</span>
              <span className="mt-0.5 block text-[0.76rem] leading-snug text-white/65">{f.text}</span>
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
