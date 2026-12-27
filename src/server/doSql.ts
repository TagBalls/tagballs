import type { Sql } from './db';

/* the part of a Durable Object's SqlStorage this needs (scripts/do-sql-changes-test.ts fakes it) */
interface DoSqlStorage {
  exec(q: string, ...p: unknown[]): { toArray(): unknown[]; one(): unknown };
}

const WRITE = /^\s*(INSERT|UPDATE|DELETE|REPLACE|WITH)\b/i;
const PLAIN_INSERT = /^\s*INSERT\s+INTO\b/i, UPSERT = /\bON\s+CONFLICT\b/i;
const CHANGES_Q = 'SELECT changes() AS c';
const CHANGES_ID_Q = 'SELECT changes() AS c, last_insert_rowid() AS id';

/* txn: the object's storage.transactionSync, for Sql.tx (db.ts atomic) */
export function doSql(s: DoSqlStorage, txn?: <T>(fn: () => T) => T): Sql {
  return {
    ...(txn ? { tx: txn } : {}),
    exec: (q) => void s.exec(q),
    get: (q, ...p) => s.exec(q, ...p).toArray()[0] as never,
    all: (q, ...p) => s.exec(q, ...p).toArray() as never,
    run: (q, ...p) => {
      /* (read to the end: a statement runs as its cursor is read) */
      s.exec(q, ...p).toArray();
      if (!WRITE.test(q)) return { changes: 0, lastId: 0 };
      if (PLAIN_INSERT.test(q) && !UPSERT.test(q)) {
        const r = s.exec(CHANGES_ID_Q).one() as { c: number; id: number };
        return { changes: Number(r.c), lastId: Number(r.id) };
      }
      return { changes: Number((s.exec(CHANGES_Q).one() as { c: number }).c), lastId: 0 };
    },
  };
}
