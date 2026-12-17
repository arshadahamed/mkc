/**
 * The app must never change the BUSY database. Every batch is checked before it is sent: comments and quoted text
 * are removed, then any statement that could write (or run other code) is refused. The only exception is INSERT into
 * a table variable (@name), which lives in memory for one batch and never touches a BUSY table.
 * The read-only SQL login (sql/create-readonly-login.sql) is the second line of defence.
 */
const WRITE_WORDS =
  /\b(UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|EXEC|EXECUTE|GRANT|REVOKE|DENY|BACKUP|RESTORE|DBCC|SHUTDOWN|KILL|RECONFIGURE|OPENROWSET|OPENDATASOURCE|OPENQUERY|BULK|WRITETEXT|UPDATETEXT|USE|WAITFOR)\b|\bxp_|\bsp_/i;

export class ReadOnlyViolation extends Error {}

export function assertReadOnly(text: string): void {
  const code = text
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/N?'(?:[^']|'')*'/g, "''")
    .replace(/\[[^\]]*\]/g, "[]");
  const bad = code.match(WRITE_WORDS);
  if (bad) throw new ReadOnlyViolation(`Refused: "${bad[0]}" is not allowed. This app only reads the BUSY database.`);
  if (/\bINSERT\b(?!\s+(?:INTO\s+)?@\w)/i.test(code)) throw new ReadOnlyViolation("Refused: INSERT is only allowed into a table variable.");
  if (/\bINTO\s+(?!@)[#\w[]/i.test(code.replace(/\bINSERT\s+INTO\s+@/gi, "INSERT @"))) throw new ReadOnlyViolation("Refused: SELECT ... INTO would create a table.");
}
