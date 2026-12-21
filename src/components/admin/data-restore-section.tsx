import { HardDrive } from "lucide-react";
import { RestorePanel } from "./restore-panel";
import { MAX_UPLOAD_BYTES, cloudConfigured, currentJob, listUploads, readSyncStatus } from "@/lib/restore";
import { getConnectionSettings, isThisPc, serverAddress } from "@/lib/connection";
import { getCurrentUser } from "@/lib/auth/session";
import { isSuperAdmin } from "@/lib/auth/super-admin";

/** Server part of the Database & data page's "keep data up to date / restore" area. Admin-only page; restores are Super Administrator only. */
export async function DataRestoreSection() {
  const me = await getCurrentUser();
  if (!isSuperAdmin(me)) {
    return (
      <section id="restore" data-sys-panel className="sys-panel no-print scroll-mt-20">
        <div className="sys-panel-header">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
              <HardDrive size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-ink">Backups &amp; restore</h2>
              <p className="mt-0.5 max-w-[68ch] text-xs text-ink-3">
                Restoring replaces the whole BUSY database on this PC, so only the Super Administrator can refresh data from the cloud backup or restore a backup file. Ask them if the data needs updating.
              </p>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const [status, uploads, cloud, conn] = await Promise.all([readSyncStatus(), listUploads().catch(() => []), cloudConfigured(), getConnectionSettings()]);
  // Restores always go to this PC's SQL Server (sync/viewer.config.json). If the website reads
  // another PC directly, say so: restoring here won't change what the website shows.
  const csServer = conn.connectionString.match(/(?:^|;)\s*(?:Server|Data Source|Address)\s*=\s*([^;,\\]+)/i)?.[1]?.trim();
  const host = conn.connectionString ? csServer || "" : conn.server;
  const websiteElsewhere = host ? !isThisPc(host) : false;
  return (
    <RestorePanel
      initial={{ job: currentJob(), status, uploads, cloud }}
      appDatabase={conn.database}
      websiteElsewhere={websiteElsewhere ? (conn.connectionString ? host : serverAddress(conn)) : null}
      maxUploadMb={Math.round(MAX_UPLOAD_BYTES / 1048576)}
    />
  );
}
