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
    // Automatic Item Master price & cost change monitor (read-only snapshot diff on BUSY changes).
    const { ensurePriceMonitorAutoSync, scanIfMasterChanged } = await import("@/lib/price-monitor");
    ensurePriceMonitorAutoSync();
    // Proactive owner push alerts & daily closing digest scheduler (Telegram / Webhook).
    const { ensurePushSchedule } = await import("@/lib/push-channels");
    ensurePushSchedule();
    // Read-only BUSY Sales & Receipt SMS watcher (Text.lk v3; active only when enabled in Settings).
    const { ensureSmsBusySchedule } = await import("@/lib/sms-service");
    ensureSmsBusySchedule();
    // Daily encrypted copy of this app's own data folder (users, settings, CRM, logs); see lib/data-backup.ts.
    const { ensureDataBackupSchedule } = await import("@/lib/data-backup");
    ensureDataBackupSchedule();
    const { getPool, screenEngine, withEngine } = await import("@/lib/db");
    const engine = await screenEngine();
    if (engine === "mssql") await getPool();

    // Fire-and-forget cache warm-up + baseline/diff price scan so server boot isn't delayed.
    void (async () => {
      try {
        void scanIfMasterChanged("startup").catch(() => undefined);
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
