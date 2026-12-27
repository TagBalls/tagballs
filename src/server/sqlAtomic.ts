import type { Sql } from './db';

/* what keeps a table's row counts in memory (notify.ts, recentPlays.ts: their trims) forgets them when a transaction
   is rolled back, so a write undone under them never leaves a count one row off */
const onRollback: ((sql: Sql) => void)[] = [];
export const forgetOnRollback = (f: (sql: Sql) => void) => void onRollback.push(f);
const rolledBack = (sql: Sql) => { for (const f of onRollback) f(sql); };

/* fn as one transaction: Sql.tx where the storage offers it, else a SAVEPOINT (node:sqlite: tests and Node tools). A
   throw rolls back every write fn made and is thrown on. Synchronous only (no await inside). */
let depth = 0;
export function atomic<T>(sql: Sql, fn: () => T): T {
  if (sql.tx) {
    try {
      return sql.tx(fn);
    } catch (e) {
      rolledBack(sql);
      throw e;
    }
  }
  const name = `tb_atomic_${++depth}`;
  try {
    sql.exec(`SAVEPOINT ${name}`);
    try {
      const out = fn();
      sql.exec(`RELEASE ${name}`);
      return out;
    } catch (e) {
      sql.exec(`ROLLBACK TO ${name}`);
      sql.exec(`RELEASE ${name}`);
      rolledBack(sql);
      throw e;
    }
  } finally {
    depth--;
  }
}
