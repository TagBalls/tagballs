import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import { networkLabel, networkOf } from '../shared/network';
import { IP_KEEP_DAYS, type IpBan } from '../shared/adminAudit';

const DAY = 864e5;
const VISIT_GAP = limit('ipLinks.VISIT_GAP');
const WRITE_GAP = limit('ipLinks.WRITE_GAP');
const SINCE_KEY = 'ip-seen-since';

export function ipLinksSchema(sql: Sql, now = Date.now()) {
  sql.exec('CREATE TABLE IF NOT EXISTS ip_seen (ip TEXT NOT NULL, who TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (ip, who))');
  sql.exec('CREATE INDEX IF NOT EXISTS ip_seen_who ON ip_seen(who, last)');
  sql.exec('CREATE INDEX IF NOT EXISTS ip_seen_last ON ip_seen(last)');
  if (!sql.all<{ name: string }>('PRAGMA table_info(ip_seen)').some((c) => c.name === 'net')) sql.exec('ALTER TABLE ip_seen ADD COLUMN net TEXT');
  sql.exec('CREATE INDEX IF NOT EXISTS ip_seen_net ON ip_seen(net, who)');
  fillNets(sql);
  sql.exec('CREATE TABLE IF NOT EXISTS ip_bans (ip TEXT PRIMARY KEY, until INTEGER NOT NULL, reason TEXT NOT NULL, by_id INTEGER, by_name TEXT NOT NULL, at INTEGER NOT NULL)');
  widenBans(sql);
  sql.exec('CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)');
  sql.run('INSERT OR IGNORE INTO site_settings (key, value, updated) VALUES (?, ?, ?)', SINCE_KEY, String(now), now);
}

/* rows from before the net column: IPv4 in one statement, the rest (IPv6, mapped IPv4) a batch at a time */
function fillNets(sql: Sql, batch = 5000) {
  sql.run("UPDATE ip_seen SET net = ip WHERE net IS NULL AND ip NOT LIKE '%:%'");
  for (;;) {
    const rows = sql.all<{ ip: string }>('SELECT DISTINCT ip FROM ip_seen WHERE net IS NULL LIMIT ?', batch);
    if (!rows.length) return;
    for (const r of rows) sql.run('UPDATE ip_seen SET net = ? WHERE ip = ? AND net IS NULL', networkOf(r.ip) || r.ip, r.ip);
    if (rows.length < batch) return;
  }
}
function widenBans(sql: Sql) {
  for (const b of sql.all<{ ip: string; until: number; reason: string; by_id: number | null; by_name: string; at: number }>("SELECT * FROM ip_bans WHERE ip LIKE '%:%'")) {
    const net = networkOf(b.ip);
    if (!net || net === b.ip) continue;
    sql.run(
      'INSERT INTO ip_bans (ip, until, reason, by_id, by_name, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(ip) DO UPDATE SET until = MAX(until, excluded.until)',
      net, b.until, b.reason, b.by_id, b.by_name, b.at,
    );
    sql.run('DELETE FROM ip_bans WHERE ip = ?', b.ip);
  }
}

/* account deleted: its IPs go (the id may be given to a new account) */
export function deleteIpsOf(sql: Sql, userId: number) {
  sql.run('DELETE FROM ip_seen WHERE who = ?', `u:${userId}`);
}

const cleanIp = (ip: string) => ip.trim().slice(0, 64);
const GUEST_RE = /^[A-Za-z0-9_-]{8,40}$/;
export const guestKey = (gid: string | null | undefined) => (gid && GUEST_RE.test(gid) ? `g:${gid}` : null);

/* last write per (who, ip) in this process, so a busy player costs one write per 5 minutes */
const wrote = new Map<string, number>();
let prunedAt = 0;

/* someone (an account or a guest) used this IP */
export function seenIp(sql: Sql, who: string | null, ipRaw: string, now = Date.now()) {
  const ip = cleanIp(ipRaw);
  if (!who || !ip) return;
  const k = `${who}|${ip}`;
  if (now - (wrote.get(k) ?? 0) < WRITE_GAP) return;
  if (wrote.size > 50_000) wrote.clear();
  wrote.set(k, now);
  sql.run(
    `INSERT INTO ip_seen (ip, who, first, last, n, net) VALUES (?, ?, ?, ?, 1, ?)
     ON CONFLICT(ip, who) DO UPDATE SET n = n + (CASE WHEN excluded.last - ip_seen.last >= ${VISIT_GAP} THEN 1 ELSE 0 END), last = MAX(last, excluded.last), net = excluded.net`,
    ip, who, now, now, networkOf(ip) || ip,
  );
  if (now - prunedAt > 3_600_000) pruneIps(sql, now);
}

/* rows unseen for 180 days, and IP bans that ended that long ago */
function pruneIps(sql: Sql, now = Date.now()) {
  prunedAt = now;
  const cut = now - IP_KEEP_DAYS * DAY;
  const a = sql.run('DELETE FROM ip_seen WHERE last < ?', cut).changes;
  sql.run('DELETE FROM ip_bans WHERE until < ?', cut);
  return a;
}

const banRow = (r: { ip: string; until: number; reason: string; by_name: string; at: number }): IpBan => ({ ip: networkLabel(r.ip), until: r.until, reason: r.reason, by: r.by_name, at: r.at });

/* the IP's ban while it's on, else null: a ban of the address itself or of its network (an IPv6 address's /64) */
export function ipBan(sql: Sql, ipRaw: string, now = Date.now()): IpBan | null {
  const ip = cleanIp(ipRaw);
  if (!ip) return null;
  const r = sql.get<{ ip: string; until: number; reason: string; by_name: string; at: number }>('SELECT * FROM ip_bans WHERE ip IN (?, ?) AND until > ? ORDER BY until DESC LIMIT 1', ip, networkOf(ip) || ip, now);
  return r ? banRow(r) : null;
}
export const IP_BANNED_MSG = 'This network is banned.';

/* ---------- reading ---------- */

/* ---------- route ---------- */

export async function ipLinksRoute(ctx: { db: Db; user: UserRow | null; ip: string }, req: Request, path: string, url: URL): Promise<Response | null> {
  const ours = false;
  return null;
}
