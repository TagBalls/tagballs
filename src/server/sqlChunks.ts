/* Lists in SQL, safe for any size. A Cloudflare Durable Object's SQLite allows at most 100 bound parameters in one
   statement (Node's built-in SQLite allows far more, so local runs never notice), so a query built as
   `IN (${ids.map(() => '?')})` breaks on Cloudflare once the list passes 100.

   - chunkedAll / chunkedRun: the same statement once per slice of the list, each slice small enough with the
     statement's other parameters. For lookups by id and updates, where the slices add up to the same answer.
   - IN_JSON: the whole list as ONE parameter (a JSON array read by json_each). For statements that can't be split:
     NOT IN, ORDER BY ... LIMIT pages, a list mixed into OR.
   - guardParams: a Sql that throws like Cloudflare does over 100 parameters (the local server and the tests use it). */
import type { Sql } from './db';

const SQL_MAX_PARAMS = 100;
/* below the limit, with room for a statement's own parameters */
const CHUNK_PARAMS = 90;

/* `(?, ?, ?)` for n values */
export const qmarks = (n: number) => `(${Array.from({ length: n }, () => '?').join(', ')})`;

/* `col IN ${IN_JSON}` (or NOT IN) with JSON.stringify(list) as its one parameter */
export const IN_JSON = '(SELECT value FROM json_each(?))';
export const jsonList = (list: readonly (string | number)[]) => JSON.stringify(list);

interface ChunkOpts {
  /* parameters bound ahead of the list's placeholders, and after them */
  before?: readonly unknown[];
  after?: readonly unknown[];
}

function slices<T>(list: readonly T[], o: ChunkOpts): T[][] {
  const uniq = [...new Set(list)];
  const size = Math.max(1, CHUNK_PARAMS - (o.before?.length ?? 0) - (o.after?.length ?? 0));
  const out: T[][] = [];
  for (let i = 0; i < uniq.length; i += size) out.push(uniq.slice(i, i + size));
  return out;
}

/* Rows for every value in `list` (duplicates dropped; nothing for an empty list). `make` gets the placeholders,
   e.g. `(?, ?, ?)`, and returns the statement: make = (q) => `SELECT * FROM users WHERE id IN ${q}`.
   Each slice runs on its own, so ORDER BY / LIMIT apply per slice, not to the whole answer. */
export function chunkedAll<T>(sql: Sql, list: readonly unknown[], make: (q: string) => string, o: ChunkOpts = {}): T[] {
  const out: T[] = [];
  for (const part of slices(list, o)) out.push(...sql.all<T>(make(qmarks(part.length)), ...(o.before ?? []), ...part, ...(o.after ?? [])));
  return out;
}

/* chunkedAll for UPDATE / DELETE: the changes, added up */
export function chunkedRun(sql: Sql, list: readonly unknown[], make: (q: string) => string, o: ChunkOpts = {}): number {
  let changes = 0;
  for (const part of slices(list, o)) changes += sql.run(make(qmarks(part.length)), ...(o.before ?? []), ...part, ...(o.after ?? [])).changes;
  return changes;
}

const tooMany = (q: string, n: number) => {
  if (n > SQL_MAX_PARAMS) throw new Error(`too many SQL variables (${n} > ${SQL_MAX_PARAMS}, Cloudflare's limit): ${q.replace(/\s+/g, ' ').slice(0, 160)}`);
};

/* the same Sql, throwing like a Durable Object when a statement binds more than 100 parameters */
export function guardParams(sql: Sql): Sql {
  return {
    ...(sql.tx ? { tx: sql.tx } : {}),
    exec: (q) => sql.exec(q),
    get: (q, ...p) => (tooMany(q, p.length), sql.get<never>(q, ...p)),
    all: (q, ...p) => (tooMany(q, p.length), sql.all<never>(q, ...p)),
    run: (q, ...p) => (tooMany(q, p.length), sql.run(q, ...p)),
  };
}

/* Many rows in as few statements as fit: `INSERT ... (cols) VALUES (?, ...), (?, ...) <tail>`, each statement
   holding as many rows as stay under CHUNK_PARAMS bound values. `head` is everything before the column list
   ('INSERT INTO t' or 'INSERT OR IGNORE INTO t'); every row has one value per column. The statements run. */
export function insertRows(sql: Sql, head: string, cols: readonly string[], rows: readonly (readonly unknown[])[], tail = ''): number {
  if (!rows.length) return 0;
  const per = Math.max(1, Math.floor(CHUNK_PARAMS / cols.length));
  const one = qmarks(cols.length);
  let changes = 0;
  for (let i = 0; i < rows.length; i += per) {
    const part = rows.slice(i, i + per);
    changes += sql.run(`${head} (${cols.join(', ')}) VALUES ${part.map(() => one).join(', ')}${tail ? ` ${tail}` : ''}`, ...part.flat()).changes;
  }
  return changes;
}
