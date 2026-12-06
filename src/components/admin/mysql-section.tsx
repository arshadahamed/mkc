import { MysqlPanel } from "./mysql-panel";
import { mysqlStatus } from "@/lib/mysql-status";

/** Server part of the "MySQL copy" area on the admin Database & data page. */
export async function MysqlSection() {
  return <MysqlPanel initial={JSON.parse(JSON.stringify(await mysqlStatus()))} />;
}
