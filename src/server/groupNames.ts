import type { Sql } from './db';

type GroupKind = 'clan' | 'community' | 'team';
interface KeyAsk {
  kind: 'name' | 'tag';
  /* nameKey of the name or tag */
  key: string;
  /* a tag as typed, lower case (teams.tag_lc) */
  lc?: string;
  self: { kind: GroupKind; id: number };
  leader?: number;
  now: number;
}

const own = (k: GroupKind, a: KeyAsk) => (a.self.kind === k ? a.self.id : 0);
const cross = (k: GroupKind, a: KeyAsk) => a.self.kind !== k && a.leader !== undefined;

export function keyTaken(sql: Sql, a: KeyAsk): boolean {
  const col = a.kind === 'name' ? 'name_key' : 'tag_key';
  const lead = a.leader ?? 0;
  /* clans: live, and held */
  if (sql.get(`SELECT 1 FROM clans WHERE ${col} = ? AND disbanded = 0 AND id != ?${cross('clan', a) ? ' AND (owner_id IS NULL OR owner_id != ?)' : ''} LIMIT 1`, a.key, own('clan', a), ...(cross('clan', a) ? [lead] : []))) return true;
  if (sql.get('SELECT 1 FROM clan_names WHERE key = ? AND clan_id != ? AND until > ?', `${a.kind === 'name' ? 'n' : 't'}:${a.key}`, own('clan', a), a.now)) return true;
  /* communities: live, and an old name held */
  if (sql.get(`SELECT 1 FROM communities WHERE ${col} = ? AND disbanded = 0 AND id != ?${cross('community', a) ? ' AND (owner_id IS NULL OR owner_id != ?)' : ''} LIMIT 1`, a.key, own('community', a), ...(cross('community', a) ? [lead] : []))) return true;
  if (sql.get('SELECT 1 FROM community_names WHERE name_key = ? AND community_id != ? AND until > ?', a.kind === 'name' ? a.key : `t:${a.key}`, own('community', a), a.now)) return true;
  /* teams: a live tag; a live name only for the other kinds */
  if (a.kind === 'name' && a.self.kind === 'team') return false;
  const where = a.kind === 'name' ? 't.name_key = ?' : '(t.tag_key = ? OR t.tag_lc = ?)';
  const args = a.kind === 'name' ? [a.key] : [a.key, a.lc ?? a.key];
  const notLed = cross('team', a) ? " AND NOT EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = ? AND tm.role = 'captain')" : '';
  return !!sql.get(`SELECT 1 FROM teams t WHERE ${where} AND t.disbanded = 0 AND t.id != ?${notLed} LIMIT 1`, ...args, own('team', a), ...(notLed ? [lead] : []));
}

export function sharesWithLed(sql: Sql, self: { kind: GroupKind; id: number }, leader: number, k: { name: string | null; tag: string | null; lc?: string | null }): boolean {
  const n = k.name ?? '', t = k.tag ?? '';
  for (const tb of ['clans', 'communities'] as const) {
    if (self.kind === (tb === 'clans' ? 'clan' : 'community')) continue;
    if (sql.get(`SELECT 1 FROM ${tb} WHERE (name_key = ? OR tag_key = ?) AND disbanded = 0 AND owner_id = ? LIMIT 1`, n, t, leader)) return true;
  }
  if (self.kind === 'team') return false;
  return !!sql.get("SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.user_id = ? AND tm.role = 'captain' AND t.disbanded = 0 AND (t.name_key = ? OR t.tag_key = ? OR t.tag_lc = ?) LIMIT 1", leader, n, t, k.lc ?? t);
}
