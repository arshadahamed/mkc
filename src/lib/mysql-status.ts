import "server-only";
import { screenEngine } from "@/lib/db";
import { getMysqlSettings, toPublicMysql } from "@/lib/mysql-settings";
import { latestCopy } from "@/lib/mysql";
import { currentCopy } from "@/lib/mysql-copy";
import { comparing, lastCompare } from "@/lib/mysql-compare";

/** Everything the MySQL copy panel on Database & data shows. */
export async function mysqlStatus() {
  const s = await getMysqlSettings();
  return {
    settings: toPublicMysql(s),
    engine: await screenEngine(),
    copy: currentCopy(),
    latest: s.configured ? await latestCopy() : null,
    compare: lastCompare(),
    comparing: comparing(),
  };
}

export type MysqlStatus = Awaited<ReturnType<typeof mysqlStatus>>;
