/**
 * The screens' queries are written once, in T-SQL. When they run on the MySQL copy, tsql-mysql.ts translates them.
 * The few pieces that have no direct translation (OUTER APPLY) give both versions with alt(); each engine keeps
 * its own part and SQL Server sees exactly the text it always did.
 */

export type Engine = "mssql" | "mysql";

const OPEN = "\u0001mssql\u0002";
const MID = "\u0001mysql\u0002";
const CLOSE = "\u0001end\u0002";
const PIECE = /\u0001mssql\u0002([\s\S]*?)\u0001mysql\u0002([\s\S]*?)\u0001end\u0002/g;

/** A piece of SQL with a SQL Server version and a MySQL version (written in T-SQL style; it is translated too). */
export function alt(mssql: string, mysql: string): string {
  return `${OPEN}${mssql}${MID}${mysql}${CLOSE}`;
}

/** The text one engine runs. */
export function forEngine(sql: string, engine: Engine): string {
  return sql.includes("\u0001") ? sql.replace(PIECE, (_m, a: string, b: string) => (engine === "mysql" ? b : a)) : sql;
}
