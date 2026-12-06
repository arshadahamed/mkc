import { RestorePanel } from "./restore-panel";
import { MAX_UPLOAD_BYTES, cloudConfigured, currentJob, listUploads, readSyncStatus } from "@/lib/restore";
import { getConnectionSettings, isThisPc, serverAddress } from "@/lib/connection";

/** Server part of the Database & data page's "keep data up to date / restore" area. Admin-only page. */
export async function DataRestoreSection() {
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
