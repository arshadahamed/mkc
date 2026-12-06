"use client";

import { useEffect } from "react";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const msg = error.message || "";
  const dbProblem = /connect|ECONNREFUSED|ETIMEOUT|ESOCKET|EINSTLOOKUP|Port for|Login failed|instance|getaddrinfo/i.test(msg);

  return (
    <div className="max-w-xl rounded-lg border border-danger/30 bg-danger-soft p-5">
      <h1 className="font-display text-lg font-semibold text-danger">{dbProblem ? "Can't reach the BUSY database" : "This screen failed to load"}</h1>
      {dbProblem ? (
        <ul className="mt-2 list-disc pl-5 text-sm text-ink-2">
          <li>Check that SQL Server is running and TCP/IP is enabled for the instance.</li>
          <li>Check DB_SERVER, DB_INSTANCE or DB_PORT, DB_USER and DB_PASSWORD in .env.local, then restart the app.</li>
          <li>An administrator can test the connection under Database & data.</li>
        </ul>
      ) : (
        <p className="mt-2 text-sm text-ink-2">
          Try again. The most common cause is that the app can&rsquo;t reach the BUSY database; an administrator can check it under{" "}
          <a href="/admin/system" className="font-medium text-brand-strong underline">
            Database &amp; data
          </a>
          . If it keeps happening, give the administrator the reference below.
        </p>
      )}
      <p className="mt-3 break-words text-xs text-ink-3">{error.digest ? `Reference ${error.digest}` : msg}</p>
      <button type="button" onClick={reset} className="mt-4 h-9 rounded-md bg-brand px-4 text-[0.8125rem] font-semibold text-white hover:bg-brand-strong">
        Try again
      </button>
    </div>
  );
}
