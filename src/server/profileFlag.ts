import type { Db, Sql, UserRow } from './db';
import { isKid } from './privacy';
import { isCountry } from '../shared/countries';

export function flagSchema(sql: Sql) {
  try {
    sql.exec('ALTER TABLE users ADD COLUMN flag TEXT');
  } catch {
    /* already there */
  }
  /* answering Under 13 (any path: the question, staff) takes the flag off */
  try {
    sql.exec("CREATE TRIGGER IF NOT EXISTS users_kid_flag AFTER UPDATE OF age_band ON users WHEN NEW.age_band = 'u13' AND NEW.flag IS NOT NULL BEGIN UPDATE users SET flag = NULL WHERE id = NEW.id; END");
  } catch (e) {
    console.error('profile flags: no trigger', e);
  }
}

/* the flag an account shows: its pick, never for an account under 13 */
export function flagOf(u: Pick<UserRow, 'id'> & Partial<UserRow>): string | null {
  const f = (u as { flag?: string | null }).flag ?? null;
  return f && isCountry(f) && !isKid(u as UserRow) ? f : null;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function flagRoute(db: Db, user: UserRow | null, req: Request, path: string): Promise<Response | null> {
  if (path !== '/api/me/flag') return null;
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  if (!user) return json(401, { error: 'Sign in first.' });
  if (isKid(user)) return json(403, { error: 'Not for accounts under 13.' });
  const b = (await req.json().catch(() => ({}))) as { cc?: unknown };
  const cc = b.cc === null || b.cc === '' ? null : typeof b.cc === 'string' ? b.cc.toUpperCase() : undefined;
  if (cc === undefined || (cc !== null && !isCountry(cc))) return json(400, { error: 'Pick a country from the list.' });
  db.sql.run('UPDATE users SET flag = ? WHERE id = ?', cc, user.id);
  return json(200, { flag: cc });
}
