/**
 * Subtle anti-leak diagonal watermark rendered across authenticated screens when enabled
 * under Settings > Security > Data protection & DLP. Non-interactive (`pointer-events-none`)
 * so it never interferes with clicks, scrolling, or readability.
 */
export function ScreenWatermark({ username, company, date }: { username: string; company: string; date: string }) {
  const safeText = `${company} · @${username} · ${date}`.replace(/[<>&"']/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><g transform="rotate(-24 160 100)"><text x="160" y="106" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="12" font-weight="600" fill="#1c2a2e" fill-opacity="0.055">${safeText}</text></g></svg>`;
  const svgDark = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><g transform="rotate(-24 160 100)"><text x="160" y="106" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="12" font-weight="600" fill="#e2f2ea" fill-opacity="0.06">${safeText}</text></g></svg>`;

  return (
    <>
      <div
        aria-hidden
        data-public
        className="pointer-events-none fixed inset-0 z-40 select-none dark:hidden"
        style={{ backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")` }}
      />
      <div
        aria-hidden
        data-public
        className="pointer-events-none fixed inset-0 z-40 hidden select-none dark:block"
        style={{ backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svgDark)}")` }}
      />
    </>
  );
}

/**
 * Enforces Settings > Security > Print protection by disabling browser printing for restricted users.
 */
export function PrintRestrictionGuard() {
  return (
    <>
      <style>{`
        @media print {
          main > *:not(.print-blocked-notice) { display: none !important; }
          .print-blocked-notice { display: block !important; }
        }
      `}</style>
      <div className="print-blocked-notice hidden rounded-xl border border-rule p-8 text-center">
        <p className="font-display text-lg font-bold text-ink">Printing is restricted</p>
        <p className="mt-1 text-sm text-ink-2">
          Your administrator has disabled browser printing for this account under Settings &rarr; Security.
        </p>
      </div>
    </>
  );
}
