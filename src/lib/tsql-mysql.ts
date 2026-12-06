/**
 * Turns the T-SQL the screens are written in into MySQL, for when the screens read the MySQL copy of BUSY
 * (Database & data > MySQL copy). SQL Server always gets the original text, untouched.
 *
 * Only the T-SQL this app uses is covered, and anything else is refused with a TranslateError instead of being
 * guessed at: ISNULL, DATEADD/DATEDIFF/DATEPART/DATEFROMPARTS, CONVERT/CAST, LEN, TOP, OFFSET…FETCH, string "+",
 * table hints, recursive CTEs, DECLARE (scalars become user variables, table variables become temporary tables),
 * [brackets], N'…' and reserved words used as aliases. Parameters (@name) are written into the text as escaped
 * literals, the way the mysql2 driver does it on the client, so LIMIT and IN lists work and nothing is prepared.
 * OUTER/CROSS APPLY has no portable MySQL form; queries that use it give a MySQL version with alt() (sql-dialect.ts).
 *
 * Target: MySQL 8.0 or MariaDB 10.6 and later (CTEs and window functions). Pure functions, no imports, so it can be
 * tested on its own with Node.
 */

export type ParamValue = string | number | boolean | Date | null;

export class TranslateError extends Error {}

/** "raw": SQL this translator wrote itself (type names, keywords), never mistaken for a name. */
type TokKind = "ws" | "word" | "var" | "str" | "num" | "punct" | "ident" | "raw";
type Tok = { k: TokKind; v: string };
type Group = { k: "group"; items: Node[] };
type Node = Tok | Group;

export interface Translated {
  sql: string;
  /** Statements in the batch (SET and CREATE ones included); several mean mysql2 returns one result per statement. */
  statements: number;
}

// ---------- tokens ----------

const TOKEN =
  /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|N?'(?:[^']|'')*'|\[(?:[^\]]|\]\])*\]|"[^"]*"|@@?[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+|[A-Za-z_#][A-Za-z0-9_$#]*|<>|!=|<=|>=|[(),;.+\-*/%=<>&|^~!]/y;

function tokenize(sql: string): Tok[] {
  const out: Tok[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < sql.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(sql);
    if (!m) throw new TranslateError(`Can't read the SQL near "${sql.slice(at, at + 20)}".`);
    const s = m[0];
    const c = s[0];
    if (/\s/.test(c) || s.startsWith("--") || s.startsWith("/*")) out.push({ k: "ws", v: /\n/.test(s) ? "\n" : " " });
    else if (c === "'" || (c === "N" && s[1] === "'")) out.push({ k: "str", v: s.slice(c === "N" ? 2 : 1, -1).replace(/''/g, "'") });
    else if (c === "[") out.push({ k: "ident", v: s.slice(1, -1).replace(/\]\]/g, "]") });
    else if (c === '"') out.push({ k: "ident", v: s.slice(1, -1) });
    else if (c === "@") out.push({ k: "var", v: s });
    else if (/[\d.]/.test(c) && s !== ".") out.push({ k: "num", v: s });
    else if (/[A-Za-z_#]/.test(c)) out.push({ k: "word", v: s });
    else out.push({ k: "punct", v: s });
  }
  return out;
}

function tree(toks: Tok[]): Node[] {
  const root: Node[] = [];
  const stack: Node[][] = [root];
  for (const t of toks) {
    if (t.k === "punct" && t.v === "(") {
      const g: Group = { k: "group", items: [] };
      stack[stack.length - 1].push(g);
      stack.push(g.items);
    } else if (t.k === "punct" && t.v === ")") {
      if (stack.length === 1) throw new TranslateError("Unbalanced parentheses in the SQL.");
      stack.pop();
    } else stack[stack.length - 1].push(t);
  }
  if (stack.length !== 1) throw new TranslateError("Unbalanced parentheses in the SQL.");
  return root;
}

// ---------- node helpers ----------

const W = (v: string): Tok => ({ k: "word", v });
const P = (v: string): Tok => ({ k: "punct", v });
const S = (v: string): Tok => ({ k: "str", v });
const N = (v: string): Tok => ({ k: "num", v });
const R = (v: string): Tok => ({ k: "raw", v });
const SP: Tok = { k: "ws", v: " " };
const G = (items: Node[]): Group => ({ k: "group", items });

const isWord = (n: Node | undefined, ...words: string[]): n is Tok => !!n && n.k === "word" && (words.length === 0 || words.includes((n as Tok).v.toUpperCase()));
const isPunct = (n: Node | undefined, v: string): n is Tok => !!n && n.k === "punct" && (n as Tok).v === v;
const isGroup = (n: Node | undefined): n is Group => !!n && n.k === "group";
/** Like isWord, but not a type guard (a false answer says nothing about the node's kind). */
const kw = (n: Node | undefined, word: string): boolean => !!n && n.k === "word" && (n as Tok).v.toUpperCase() === word;

function nextIdx(items: Node[], i: number): number {
  for (let j = i + 1; j < items.length; j++) if (items[j].k !== "ws") return j;
  return -1;
}
function prevIdx(items: Node[], i: number): number {
  for (let j = i - 1; j >= 0; j--) if (items[j].k !== "ws") return j;
  return -1;
}
function trim(items: Node[]): Node[] {
  let a = 0;
  let b = items.length;
  while (a < b && items[a].k === "ws") a++;
  while (b > a && items[b - 1].k === "ws") b--;
  return items.slice(a, b);
}
function splitTop(items: Node[], sep = ","): Node[][] {
  const parts: Node[][] = [[]];
  for (const n of items) {
    if (isPunct(n, sep)) parts.push([]);
    else parts[parts.length - 1].push(n);
  }
  return parts.map(trim);
}
function join(parts: Node[][], sep: Node[] = [P(","), SP]): Node[] {
  const out: Node[] = [];
  parts.forEach((p, i) => {
    if (i) out.push(...sep);
    out.push(...p);
  });
  return out;
}
const wordOf = (items: Node[]): string => {
  const t = trim(items);
  return t.length === 1 && t[0].k === "word" ? (t[0] as Tok).v.toUpperCase() : "";
};
function deepHasWord(items: Node[], word: string): boolean {
  const w = word.toUpperCase();
  return items.some((n) => (isGroup(n) ? deepHasWord(n.items, w) : n.k === "word" && n.v.toUpperCase() === w));
}

/** Words after which a parenthesis is an expression, not a function call's arguments. */
const KEYWORDS = new Set(
  "AND OR NOT IN IS LIKE BETWEEN WHEN THEN ELSE CASE END SELECT FROM WHERE ON AS JOIN LEFT RIGHT INNER OUTER CROSS GROUP ORDER BY HAVING UNION ALL DISTINCT EXISTS WITH OVER PARTITION ROWS VALUES SET RETURN TOP LIMIT OFFSET ESCAPE INTO INSERT ANY SOME INTERVAL TABLE".split(" "),
);

// ---------- literals ----------

/**
 * A MySQL string literal. Quotes are doubled (safe in every sql_mode, so nothing can end the literal early);
 * backslashes and control characters use backslash escapes, which the session's sql_mode keeps switched on.
 */
export function mysqlString(v: string): string {
  return `'${v.replace(/[\\'\0\n\r\x1a]/g, (c) => ({ "\\": "\\\\", "'": "''", "\0": "\\0", "\n": "\\n", "\r": "\\r", "\x1a": "\\Z" })[c]!)}'`;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
/** Dates travel as UTC wall time, the same way the SQL Server driver (useUTC) and the copy store them. */
export function mysqlDateTime(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function paramNode(v: ParamValue, like: boolean): Tok[] {
  if (v === null || v === undefined) return [W("NULL")];
  if (typeof v === "number") return Number.isFinite(v) ? [N(String(v))] : [W("NULL")];
  if (typeof v === "boolean") return [N(v ? "1" : "0")];
  if (v instanceof Date) return [S(mysqlDateTime(v))];
  // likeText() escapes LIKE wildcards the T-SQL way ([%] [_] [[] []]); MySQL escapes them with a backslash.
  if (like) return [S(v.replace(/\\/g, "\\\\").replace(/\[([%_[\]])\]/g, (_m, c: string) => (c === "%" || c === "_" ? `\\${c}` : c)))];
  return [S(v)];
}

// ---------- types ----------

interface CastType {
  sql: string;
  bit?: boolean;
  /** Character length for CONVERT(char(n), …), "max" for nvarchar(max). */
  chars?: number | "max";
  char?: boolean;
}

function castType(items: Node[]): CastType {
  const t = trim(items);
  const name = isWord(t[0]) ? t[0].v.toLowerCase() : "";
  const arg = isGroup(t[1]) ? splitTop(t[1].items).map((p) => (p.length === 1 && p[0].k !== "group" ? (p[0] as Tok).v : "")) : [];
  switch (name) {
    case "datetime":
    case "smalldatetime":
      return { sql: "DATETIME" };
    case "datetime2":
      return { sql: arg[0] ? `DATETIME(${Math.min(6, Number(arg[0]) || 0)})` : "DATETIME(6)" };
    case "date":
      return { sql: "DATE" };
    case "time":
      return { sql: "TIME" };
    case "float":
    case "real":
      return { sql: "DOUBLE" };
    case "int":
    case "bigint":
    case "smallint":
    case "tinyint":
      return { sql: "SIGNED" };
    case "decimal":
    case "numeric":
      return { sql: arg.length ? `DECIMAL(${arg.join(",")})` : "DECIMAL(18,0)" };
    case "money":
      return { sql: "DECIMAL(19,4)" };
    case "smallmoney":
      return { sql: "DECIMAL(10,4)" };
    case "bit":
      return { sql: "", bit: true };
    case "char":
    case "varchar":
    case "nchar":
    case "nvarchar": {
      const len = arg[0] && arg[0].toLowerCase() !== "max" ? Number(arg[0]) : "max";
      return { sql: typeof len === "number" ? `CHAR(${len})` : "CHAR", chars: typeof len === "number" ? len : "max", char: true };
    }
    case "text":
    case "ntext":
      return { sql: "CHAR", chars: "max", char: true };
    default:
      throw new TranslateError(`CAST/CONVERT to "${name || "?"}" has no MySQL version here.`);
  }
}

/** Column types in a table variable's definition. */
const TABLE_TYPES: Record<string, string> = {
  INT: "INT",
  BIGINT: "BIGINT",
  SMALLINT: "SMALLINT",
  TINYINT: "TINYINT UNSIGNED",
  FLOAT: "DOUBLE",
  REAL: "FLOAT",
  BIT: "TINYINT(1)",
  DATETIME: "DATETIME",
  SMALLDATETIME: "DATETIME",
  DATETIME2: "DATETIME(6)",
  DATE: "DATE",
  MONEY: "DECIMAL(19,4)",
  NVARCHAR: "VARCHAR",
  NCHAR: "CHAR",
  NTEXT: "LONGTEXT",
  UNIQUEIDENTIFIER: "CHAR(36)",
};

function tableTypes(items: Node[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < items.length; i++) {
    const n = items[i];
    if (isGroup(n)) {
      // nvarchar(max) → LONGTEXT
      const prev = out[out.length - 1];
      if (wordOf(n.items) === "MAX" && isWord(prev, "VARCHAR", "CHAR")) {
        out[out.length - 1] = W("LONGTEXT");
        continue;
      }
      out.push(G(tableTypes(n.items)));
    } else if (n.k === "word" && TABLE_TYPES[n.v.toUpperCase()] && isWord(items[prevIdx(items, i)])) out.push(W(TABLE_TYPES[n.v.toUpperCase()]));
    else out.push(n);
  }
  return out;
}

// ---------- functions ----------

const PARTS: Record<string, string> = {
  day: "DAY", dd: "DAY", d: "DAY",
  month: "MONTH", mm: "MONTH", m: "MONTH",
  year: "YEAR", yy: "YEAR", yyyy: "YEAR",
  week: "WEEK", wk: "WEEK", ww: "WEEK",
  hour: "HOUR", hh: "HOUR",
  minute: "MINUTE", mi: "MINUTE", n: "MINUTE",
  second: "SECOND", ss: "SECOND", s: "SECOND",
  quarter: "QUARTER", qq: "QUARTER", q: "QUARTER",
};
const part = (items: Node[]): string => {
  const p = PARTS[wordOf(items).toLowerCase()];
  if (!p) throw new TranslateError(`Date part "${wordOf(items) || "?"}" has no MySQL version here.`);
  return p;
};

const DATE_STYLES: Record<string, string> = {
  "23": "%Y-%m-%d",
  "120": "%Y-%m-%d %H:%i:%s",
  "121": "%Y-%m-%d %H:%i:%s.%f",
  "126": "%Y-%m-%dT%H:%i:%s",
  "112": "%Y%m%d",
};
const STYLE_LEN: Record<string, number> = { "23": 10, "120": 19, "121": 26, "126": 19, "112": 8 };

const call = (name: string, args: Node[][]): Node[] => [W(name), G(join(args))];

const UNSUPPORTED = new Set(["QUOTENAME", "OBJECT_ID", "HAS_DBACCESS", "SERVERPROPERTY", "SUSER_SNAME", "STRING_AGG", "FORMAT", "TRY_CAST", "TRY_CONVERT", "STUFF", "PATINDEX"]);

/** Rewrites the T-SQL functions on one level (their arguments were already translated). */
function functions(items: Node[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < items.length; i++) {
    const n = items[i];
    const gi = nextIdx(items, i);
    const g = gi > 0 ? items[gi] : undefined;
    if (n.k !== "word" || !isGroup(g)) {
      out.push(n);
      continue;
    }
    const name = n.v.toUpperCase();
    if (UNSUPPORTED.has(name)) throw new TranslateError(`${name}() is SQL Server only.`);
    const args = splitTop(g.items);
    let rep: Node[] | null = null;
    switch (name) {
      case "ISNULL":
        rep = call("IFNULL", args);
        break;
      case "COUNT_BIG":
        rep = [W("COUNT"), g];
        break;
      case "LEN":
        rep = call("CHAR_LENGTH", [call("RTRIM", args)]);
        break;
      case "GETDATE":
      case "CURRENT_TIMESTAMP":
        rep = [W("NOW"), G([])];
        break;
      case "DB_NAME":
        rep = [W("DATABASE"), G([])];
        break;
      case "IIF":
        rep = call("IF", args);
        break;
      case "CHARINDEX":
        rep = call("LOCATE", args.slice(0, 2));
        break;
      case "EOMONTH":
        rep = call("LAST_DAY", args.slice(0, 1));
        break;
      case "DATEADD":
        rep = call("DATE_ADD", [args[2], [W("INTERVAL"), SP, G(args[1]), SP, W(part(args[0]))]]);
        break;
      case "DATEDIFF": {
        const p = part(args[0]);
        rep = p === "DAY" ? call("DATEDIFF", [args[2], args[1]]) : call("TIMESTAMPDIFF", [[W(p)], args[1], args[2]]);
        break;
      }
      case "DATEPART": {
        const w = wordOf(args[0]).toLowerCase();
        if (w === "weekday" || w === "dw") rep = call("DAYOFWEEK", [args[1]]); // 1 = Sunday, as SQL Server with DATEFIRST 7
        else if (w === "dayofyear" || w === "dy") rep = call("DAYOFYEAR", [args[1]]);
        else rep = call(part(args[0]), [args[1]]);
        break;
      }
      case "DATEFROMPARTS":
        rep = call("STR_TO_DATE", [call("CONCAT_WS", [[S("-")], args[0], args[1], args[2]]), [S("%Y-%c-%e")]]);
        break;
      case "CONVERT": {
        const t = castType(args[0]);
        const style = args[2] ? wordOrNum(args[2]) : "";
        if (t.char && style) {
          const fmt = DATE_STYLES[style];
          if (!fmt) throw new TranslateError(`CONVERT style ${style} has no MySQL version here.`);
          const formatted = call("DATE_FORMAT", [args[1], [S(fmt)]]);
          rep = typeof t.chars === "number" && t.chars < (STYLE_LEN[style] ?? 99) ? call("LEFT", [formatted, [N(String(t.chars))]]) : formatted;
        } else rep = castExpr(args[1], t);
        break;
      }
      case "CAST": {
        const asAt = lastTopWord(g.items, "AS");
        if (asAt < 0) throw new TranslateError("CAST without AS.");
        const t = castType(g.items.slice(asAt + 1));
        rep = castExpr(trim(g.items.slice(0, asAt)), t);
        if (t.bit) {
          // CAST(... AS bit) AS name: the runner turns name__bit back into a true/false column, like SQL Server's bit.
          const a = nextIdx(items, gi);
          const b = a > 0 ? nextIdx(items, a) : -1;
          if (isWord(items[a], "AS") && b > 0 && (items[b].k === "word" || items[b].k === "ident")) {
            const alias = items[b] as Tok;
            items[b] = { k: alias.k, v: `${alias.v}__bit` };
          }
        }
        break;
      }
    }
    if (rep) {
      out.push(...rep);
      i = gi;
    } else out.push(n);
  }
  return out;
}

function wordOrNum(items: Node[]): string {
  const t = trim(items);
  return t.length === 1 && t[0].k !== "group" ? (t[0] as Tok).v : "";
}

function lastTopWord(items: Node[], word: string): number {
  for (let i = items.length - 1; i >= 0; i--) if (isWord(items[i], word)) return i;
  return -1;
}

function castExpr(expr: Node[], t: CastType): Node[] {
  if (t.bit) return [G([G(expr), SP, P("<>"), SP, N("0")])];
  return [W("CAST"), G([...expr, SP, W("AS"), SP, R(t.sql)])];
}

// ---------- table hints, APPLY, TOP, OFFSET/FETCH ----------

const HINTS = new Set(["NOLOCK", "READUNCOMMITTED", "NOWAIT", "HOLDLOCK", "UPDLOCK", "ROWLOCK", "PAGLOCK", "TABLOCK", "READPAST", "INDEX", "FORCESEEK"]);

function hintsAndApply(items: Node[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < items.length; i++) {
    const n = items[i];
    if (isWord(n, "OUTER", "CROSS") && isWord(items[nextIdx(items, i)], "APPLY"))
      throw new TranslateError(`${n.v.toUpperCase()} APPLY needs a MySQL version: give one with alt() in the query.`);
    const gi = nextIdx(items, i);
    if (isWord(n, "WITH") && isGroup(items[gi])) {
      const words = (items[gi] as Group).items.filter((x) => x.k === "word").map((x) => (x as Tok).v.toUpperCase());
      if (words.length && words.every((w) => HINTS.has(w))) {
        while (out.length && out[out.length - 1].k === "ws") out.pop();
        i = gi;
        continue;
      }
    }
    out.push(n);
  }
  return out;
}

function limits(input: Node[]): Node[] {
  let items = input;
  // OFFSET x ROWS FETCH NEXT y ROWS ONLY → LIMIT y OFFSET x
  for (let i = 0; i < items.length; i++) {
    if (!isWord(items[i], "OFFSET")) continue;
    const a = nextIdx(items, i);
    const b = nextIdx(items, a);
    const c = nextIdx(items, b);
    const d = nextIdx(items, c);
    const e = nextIdx(items, d);
    const f = nextIdx(items, e);
    const h = nextIdx(items, f);
    if (a < 0 || !isWord(items[b], "ROWS", "ROW")) continue;
    if (!isWord(items[c], "FETCH")) {
      items = [...items.slice(0, i), W("LIMIT"), SP, N("18446744073709551615"), SP, W("OFFSET"), SP, items[a], ...items.slice(b + 1)];
      continue;
    }
    if (!isWord(items[d], "NEXT", "FIRST") || !isWord(items[f], "ROWS", "ROW") || !isWord(items[h], "ONLY")) throw new TranslateError("Unusual OFFSET … FETCH form.");
    items = [...items.slice(0, i), W("LIMIT"), SP, items[e], SP, W("OFFSET"), SP, items[a], ...items.slice(h + 1)];
  }
  // SELECT [DISTINCT] TOP n … → SELECT [DISTINCT] … LIMIT n (at the end of this statement or subquery)
  for (;;) {
    let at = -1;
    for (let i = 0; i < items.length && at < 0; i++) {
      if (!isWord(items[i], "SELECT")) continue;
      let j = nextIdx(items, i);
      if (isWord(items[j], "DISTINCT", "ALL")) j = nextIdx(items, j);
      if (isWord(items[j], "TOP")) at = j;
    }
    if (at < 0) break;
    const k = nextIdx(items, at);
    const n = items[k];
    if (!n || !(n.k === "num" || isGroup(n))) throw new TranslateError("TOP needs a number.");
    if (isWord(items[nextIdx(items, k)], "PERCENT", "WITH")) throw new TranslateError("TOP … PERCENT / WITH TIES has no MySQL version here.");
    const count = isGroup(n) ? trim(n.items) : [n];
    let end = items.findIndex((x, idx) => idx > k && isPunct(x, ";"));
    if (end < 0) end = items.length;
    const body = trim(items.slice(nextIdx(items, k), end));
    items = [...items.slice(0, at), ...body, SP, W("LIMIT"), SP, ...count, ...items.slice(end)];
  }
  return items;
}

// ---------- string "+" → CONCAT ----------

/** Start index of the operand that ends at `end` (inclusive), or -1 when it isn't a simple operand. */
function operandStart(items: Node[], end: number): number {
  const n = items[end];
  if (!n) return -1;
  if (kw(n, "END")) {
    let depth = 0;
    for (let i = end; i >= 0; i--) {
      if (isWord(items[i], "END")) depth++;
      else if (isWord(items[i], "CASE") && --depth === 0) return i;
    }
    return -1;
  }
  if (isGroup(n)) {
    const p = prevIdx(items, end);
    if (p >= 0 && items[p].k === "word" && !KEYWORDS.has((items[p] as Tok).v.toUpperCase()) && p === end - 1) return p;
    return end;
  }
  if (n.k === "word" || n.k === "ident") {
    if (n.k === "word" && KEYWORDS.has(n.v.toUpperCase())) return -1;
    let s = end;
    while (s >= 2 && isPunct(items[s - 1], ".") && (items[s - 2].k === "word" || items[s - 2].k === "ident")) s -= 2;
    return s;
  }
  if (n.k === "str" || n.k === "num" || n.k === "var") return end;
  return -1;
}

/** End index (inclusive) of the operand that starts at `start`, or -1. */
function operandEnd(items: Node[], start: number): number {
  const n = items[start];
  if (!n) return -1;
  if (kw(n, "CASE")) {
    let depth = 0;
    for (let i = start; i < items.length; i++) {
      if (isWord(items[i], "CASE")) depth++;
      else if (isWord(items[i], "END") && --depth === 0) return i;
    }
    return -1;
  }
  if (isGroup(n)) return start;
  if (n.k === "word" || n.k === "ident") {
    if (n.k === "word" && KEYWORDS.has(n.v.toUpperCase())) return -1;
    if (isGroup(items[start + 1])) return start + 1; // function call
    let e = start;
    while (isPunct(items[e + 1], ".") && (items[e + 2]?.k === "word" || items[e + 2]?.k === "ident")) e += 2;
    return e;
  }
  if (n.k === "str" || n.k === "num" || n.k === "var") return start;
  return -1;
}

const ARITH = new Set(["*", "/", "%", "-"]);

function concat(items: Node[]): Node[] {
  let out = items;
  for (let i = 0; i < out.length; i++) {
    if (!isPunct(out[i], "+")) continue;
    const le = prevIdx(out, i);
    const ls = le >= 0 ? operandStart(out, le) : -1;
    if (ls < 0) continue;
    const operands: Node[][] = [out.slice(ls, le + 1)];
    let plus = i;
    let last = le;
    for (;;) {
      const rs = nextIdx(out, plus);
      const re = rs >= 0 ? operandEnd(out, rs) : -1;
      if (re < 0) break;
      operands.push(out.slice(rs, re + 1));
      last = re;
      const nx = nextIdx(out, re);
      if (isPunct(out[nx], "+")) plus = nx;
      else break;
    }
    const stringy = operands.some((o) => o.length === 1 && o[0].k === "str") || operands.some((o) => isWord(o[0], "CONCAT"));
    if (!stringy || operands.length < 2) {
      i = last;
      continue;
    }
    const before = out[prevIdx(out, ls)];
    const after = out[nextIdx(out, last)];
    if ((before?.k === "punct" && ARITH.has((before as Tok).v)) || (after?.k === "punct" && ARITH.has((after as Tok).v)))
      throw new TranslateError("A string + mixed with other arithmetic has no safe MySQL version here.");
    const rep = call("CONCAT", operands);
    out = [...out.slice(0, ls), ...rep, ...out.slice(last + 1)];
    i = ls + rep.length - 1;
  }
  return out;
}

// ---------- recursive CTEs ----------

function recursive(items: Node[]): Node[] {
  const out = [...items];
  for (let i = 0; i < out.length; i++) {
    if (!isWord(out[i], "WITH")) continue;
    let j = nextIdx(out, i);
    if (isWord(out[j], "RECURSIVE") || !(out[j]?.k === "word" || out[j]?.k === "ident")) continue;
    let self = false;
    // name [ (columns) ] AS ( body ) [, …]
    for (;;) {
      const name = (out[j] as Tok).v;
      let a = nextIdx(out, j);
      if (isGroup(out[a])) a = nextIdx(out, a);
      if (!isWord(out[a], "AS")) break;
      const b = nextIdx(out, a);
      if (!isGroup(out[b])) break;
      if (deepHasWord((out[b] as Group).items, name)) self = true;
      const c = nextIdx(out, b);
      if (!isPunct(out[c], ",")) break;
      j = nextIdx(out, c);
      if (!(out[j]?.k === "word" || out[j]?.k === "ident")) break;
    }
    if (self) out.splice(i + 1, 0, SP, W("RECURSIVE"));
  }
  return out;
}

// ---------- reserved words used as names ----------

const RESERVED = new Set(
  (
    "accessible add all alter analyze and as asc asensitive before between bigint binary blob both by call cascade case change char character check collate column condition constraint continue convert create cross cube cume_dist current_date current_role current_time current_timestamp current_user cursor database databases day_hour day_microsecond day_minute day_second dec decimal declare default delayed delete dense_rank desc describe deterministic distinct distinctrow div double drop dual each else elseif empty enclosed escaped except exists exit explain false fetch first_value float float4 float8 for force foreign from fulltext function general generated get grant group grouping groups having high_priority hour_microsecond hour_minute hour_second if ignore in index infile inner inout insensitive insert int int1 int2 int3 int4 int8 integer intersect interval into is iterate join json_table key keys kill lag last_value lateral lead leading leave left like limit linear lines load localtime localtimestamp lock long longblob longtext loop low_priority match maxvalue mediumblob mediumint mediumtext middleint minute_microsecond minute_second mod modifies natural not no_write_to_binlog nth_value ntile null numeric of offset on optimize option optionally or order out outer outfile over page_checksum partition percent_rank position precision primary procedure purge range rank read reads read_write real recursive references regexp release rename repeat replace require resignal restrict return returning revoke right rlike row rows row_number schema schemas second_microsecond select sensitive separator set show signal slow smallint spatial specific sql sqlexception sqlstate sqlwarning sql_big_result sql_calc_found_rows sql_small_result ssl starting stored straight_join system table terminated then tinyblob tinyint tinytext to trailing trigger true undo union unique unlock unsigned update usage use using utc_date utc_time utc_timestamp value values varbinary varchar varcharacter varying virtual when where while window with write xor year_month zerofill"
  ).split(" "),
);
/** Reserved words this SQL also uses as keywords; quoted only where they are an alias. */
const KEYWORD_USE = new Set(["rows", "row", "key", "range", "value", "values", "offset", "position"]);

function collectReservedAliases(items: Node[], found: Set<string>) {
  for (let i = 0; i < items.length; i++) {
    const n = items[i];
    if (isGroup(n)) collectReservedAliases(n.items, found);
    else if (isWord(n, "AS")) {
      const a = nextIdx(items, i);
      const t = items[a];
      if (t?.k === "word" && RESERVED.has(t.v.toLowerCase())) {
        items[a] = { k: "ident", v: t.v };
        found.add(t.v.toLowerCase());
      }
    }
  }
}

function quoteReserved(items: Node[], words: Set<string>): Node[] {
  return items.map((n, i) => {
    if (isGroup(n)) return G(quoteReserved(n.items, words));
    if (n.k !== "word") return n;
    const w = n.v.toLowerCase();
    if (!words.has(w) || KEYWORD_USE.has(w)) return n;
    if (isPunct(items[prevIdx(items, i)], ".") || isGroup(items[i + 1])) return n;
    return { k: "ident", v: n.v } as Tok;
  });
}

// ---------- statements ----------

function expr(items: Node[]): Node[] {
  const kids = items.map((n) => (isGroup(n) ? G(expr(n.items)) : n));
  return recursive(concat(limits(hintsAndApply(functions(kids)))));
}

function statement(st: Node[]): Node[][] {
  const t = trim(st);
  if (!t.length) return [];
  const first = t[0];
  if (isWord(first, "SET")) {
    const w = t[nextIdx(t, 0)];
    if (isWord(w, "NOCOUNT", "TRANSACTION", "ANSI_WARNINGS", "ARITHABORT", "XACT_ABORT", "DATEFORMAT", "LANGUAGE")) return [];
    if (isWord(w, "DATEFIRST")) throw new TranslateError("SET DATEFIRST has no MySQL version here.");
    return [expr(t)];
  }
  if (isWord(first, "DECLARE")) {
    const rest = trim(t.slice(1));
    // table variable (already renamed _tv_x by the variable pass)
    const a = nextIdx(rest, -1);
    const b = nextIdx(rest, a);
    const c = nextIdx(rest, b);
    if (isWord(rest[a]) && /^_tv_/.test((rest[a] as Tok).v) && isWord(rest[b], "TABLE") && isGroup(rest[c])) {
      const name = rest[a] as Tok;
      return [
        [W("DROP"), SP, W("TEMPORARY"), SP, W("TABLE"), SP, W("IF"), SP, W("EXISTS"), SP, name],
        [W("CREATE"), SP, W("TEMPORARY"), SP, W("TABLE"), SP, name, SP, G(tableTypes((rest[c] as Group).items))],
      ];
    }
    const sets = splitTop(rest).map((item) => {
      const v = item[0];
      if (!v || v.k !== "var") throw new TranslateError("DECLARE without a variable.");
      const eq = item.findIndex((x) => isPunct(x, "="));
      return [v, SP, P("="), SP, ...(eq >= 0 ? expr(trim(item.slice(eq + 1))) : [W("NULL")])];
    });
    return [[W("SET"), SP, ...join(sets)]];
  }
  if (isWord(first, "INSERT")) {
    let i = nextIdx(t, 0);
    if (isWord(t[i], "INTO")) i = nextIdx(t, i);
    const target = t[i];
    if (!isWord(target) || !/^_tv_/.test(target.v)) throw new TranslateError("INSERT is only allowed into a table variable.");
    return [[W("INSERT"), SP, W("INTO"), SP, target, SP, ...expr(trim(t.slice(i + 1)))]];
  }
  return [expr(t)];
}

// ---------- variables and parameters ----------

function declared(toks: Tok[]): { scalars: Set<string>; tables: Set<string> } {
  const scalars = new Set<string>();
  const tables = new Set<string>();
  let inDeclare = false;
  let depth = 0;
  let expectVar = false;
  toks.forEach((t, i) => {
    if (t.k === "punct" && t.v === "(") depth++;
    else if (t.k === "punct" && t.v === ")") depth--;
    if (t.k === "word" && t.v.toUpperCase() === "DECLARE") {
      inDeclare = true;
      expectVar = true;
      depth = 0;
      return;
    }
    if (!inDeclare) return;
    if (t.k === "punct" && t.v === ";") inDeclare = false;
    else if (depth === 0 && t.k === "punct" && t.v === ",") expectVar = true;
    else if (expectVar && t.k === "var") {
      const after = toks.slice(i + 1).find((x) => x.k !== "ws");
      (after && after.k === "word" && after.v.toUpperCase() === "TABLE" ? tables : scalars).add(t.v.slice(1).toLowerCase());
      expectVar = false;
    }
  });
  return { scalars, tables };
}

/** Names of the parameters used as LIKE patterns: likeText() escaped those the T-SQL way. */
function likeParams(sql: string): Set<string> {
  const out = new Set<string>();
  for (const m of sql.matchAll(/LIKE\s+(?:N?'(?:[^']|'')*'\s*\+\s*)?@(\w+)/gi)) out.add(m[1].toLowerCase());
  return out;
}

function variables(toks: Tok[], params: Record<string, ParamValue>, sql: string): Tok[] {
  const { scalars, tables } = declared(toks);
  const like = likeParams(sql);
  const byName = new Map(Object.entries(params).map(([k, v]) => [k.toLowerCase(), v]));
  const out: Tok[] = [];
  for (const t of toks) {
    if (t.k !== "var") {
      out.push(t);
      continue;
    }
    const name = t.v.replace(/^@@?/, "").toLowerCase();
    if (t.v.startsWith("@@")) {
      if (name === "datefirst") out.push(N("7"));
      else if (name === "version") out.push(W("VERSION"), P("("), P(")"));
      else throw new TranslateError(`${t.v} has no MySQL version here.`);
    } else if (tables.has(name)) out.push(W(`_tv_${name}`));
    else if (scalars.has(name)) out.push(t);
    else if (byName.has(name)) out.push(...paramNode(byName.get(name)!, like.has(name)));
    else throw new TranslateError(`Must declare the variable ${t.v}.`);
  }
  return out;
}

// ---------- serialising ----------

function serialise(nodes: Node[]): string {
  let s = "";
  for (const n of nodes) {
    if (isGroup(n)) s += `(${serialise(n.items)})`;
    else if (n.k === "str") s += mysqlString(n.v);
    else if (n.k === "ident") s += `\`${n.v.replace(/`/g, "``")}\``;
    else s += n.v;
  }
  return s;
}

/** T-SQL batch + parameters → one MySQL multi-statement text. */
export function toMySql(sql: string, params: Record<string, ParamValue> = {}): Translated {
  const root = tree(variables(tokenize(sql), params, sql));
  const statements: Node[][] = [];
  for (const st of splitTop(root, ";")) statements.push(...statement(st));
  const words = new Set<string>();
  statements.forEach((s) => collectReservedAliases(s, words));
  const final = words.size ? statements.map((s) => quoteReserved(s, words)) : statements;
  return { sql: final.map((s) => serialise(s).trim()).join(";\n"), statements: final.length };
}

/** Columns named something__bit were CAST(… AS bit): turn them back into true/false under their own name. */
export function fixBitColumns<T extends Record<string, unknown>>(rows: T[]): T[] {
  if (!rows.length) return rows;
  const bits = Object.keys(rows[0]).filter((k) => k.endsWith("__bit"));
  if (!bits.length) return rows;
  return rows.map((r) => {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) {
      if (k.endsWith("__bit")) o[k.slice(0, -5)] = v === null || v === undefined ? null : Number(v) !== 0;
      else o[k] = v;
    }
    return o as T;
  });
}
