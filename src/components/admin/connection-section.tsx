import { ConnectionPanel } from "./connection-panel";
import { getConnectionSettings, toPublic } from "@/lib/connection";
import { installedOdbcDrivers, thisPcName } from "@/lib/sql-discovery";

/** Server part of the "Database connection" area on the admin Database & data page. */
export async function ConnectionSection() {
  const [current, drivers] = await Promise.all([getConnectionSettings(), installedOdbcDrivers()]);
  return <ConnectionPanel current={toPublic(current)} drivers={drivers} thisPc={thisPcName()} />;
}
