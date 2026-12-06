/**
 * Runs once when the server starts. Opens the database pool straight away, starts the MySQL copy schedule,
 * and warms up the data range and default dashboard query in the background so the first page opens immediately.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    // Scheduled copies to MySQL (Database & data > MySQL copy), when an administrator turned them on.
    const { ensureCopySchedule } = await import("@/lib/mysql-copy");
    ensureCopySchedule();
    const { getPool, screenEngine, withEngine } = await import("@/lib/db");
    const engine = await screenEngine();
    if (engine === "mssql") await getPool();

    // Fire-and-forget cache warm-up so server boot isn't delayed, while the default landing screen is hot.
    void (async () => {
      try {
        const [{ getDataRange, periodStart }, { getSettings }, { getDashboard }] = await Promise.all([
          import("@/lib/queries/common"),
          import("@/lib/store"),
          import("@/lib/queries/dashboard"),
        ]);
        await withEngine(
          engine,
          async () => {
            const [range, settings] = await Promise.all([getDataRange(), getSettings()]);
            const from = periodStart(settings.defaults.period, range);
            await getDashboard(
              from,
              range.last,
              { items: "amount", customers: "amount" },
              {
                dealerSeries: settings.dealerSeries,
                restockDays: settings.thresholds.restockDays,
                slowDays: settings.thresholds.slowDays,
              },
            );
          },
          { database: null },
        );
      } catch {
        // Warm-up is best-effort; pages report connection issues themselves when opened.
      }
    })();
  } catch {
    // Database unreachable at start-up: pages report it themselves when opened.
  }
}
