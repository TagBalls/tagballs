import { limit } from './limits';
import { limited, randomToken } from './auth';
import type { Sql, UserRow } from './db';
import { networkOf } from './maptests';
import type { UserLite } from './hostTypes';
import type { GroupSeat } from '../shared/groups';
import {
  HOSTED_BUSY_MSG, HOSTED_GONE_MSG, HOSTED_KID_MSG, HOSTED_LIMITS, isHostedCode, isLanAddr, type HostedInfo, type HostedUser,
} from '../shared/hosted';
import { BANNED_MSG } from '../shared/social';

interface Entry {
  code: string;
  hostId: number;
  hostName: string;
  hostUser: string;
  region: string;
  /* the host's public network, so LAN addresses go only to people on it */
  ip: string;
  lan: string[];
  group?: string;
  map: string;
  phase: string;
  humans: number;
  created: number;
  beat: number;
  /* the hash of the host's secret ('' : none yet, the game was just passed on: the new host's first check-in gets
     one), and when its beat was last saved to hosted_games */
  secret: string;
  saved: number;
}

interface Ticket {
  code: string;
  user: HostedUser | null;
  key: string;
  group?: string;
  at: number;
  /* the network that asked (maptests.ts networkOf), so one network can't push out everyone else's */
  net: string;
}

/* LAN tickets kept at once, and per network: past either, the oldest go (not all of them) */
const TICKETS_MAX = 2000;
const TICKETS_PER_NET = limit('hosted.TICKETS_PER_NET');

interface HostedHooks {
  /* the account behind a request's cookie, as a room sees it */
  userLite(h: Headers): UserLite | null;
  /* groups.ts seat(): where a member of `group` goes in this game */
  seat(group: string, key: string, room: string): GroupSeat | null;
  max(): number;
  /* the relay is set up (the RELAY binding on Cloudflare; always in dev): without it the site offers no hosting */
  relay?(): boolean;
  now?(): number;
  /* World's database, for hosted_games (none: a restart forgets every game, nothing is made again) */
  sql?: Sql;
}

function hostedSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS hosted_games (code TEXT PRIMARY KEY, host_id INTEGER NOT NULL, secret TEXT NOT NULL, grp TEXT, created INTEGER NOT NULL, beat INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS hosted_games_host ON hosted_games(host_id)');
}

/* the stored form of a host's secret */
async function secretHash(secret: string) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`tagballs-hosted:${secret}`)));
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const newSecret = () => randomToken(32);
/* beats saved to hosted_games at most this often (restoreMs is minutes) */
const SAVE_MS = 60_000;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const GID_RE = /^[A-Za-z0-9_-]{8,40}$/;

function hostedUser(u: UserLite | null): HostedUser | null {
  if (!u || u.banned) return null;
  const worn = JSON.stringify(u.cosmetics ?? {});
  const owned = (u.owned ?? []).filter((id) => worn.includes(`"${id}"`) || worn.includes(`"${id.slice(id.indexOf('.') + 1)}"`)).slice(0, 40);
  return {
    id: u.id, name: u.name, display: u.display ?? null, xp: u.xp, flair: u.flair, cosmetics: (u.cosmetics ?? {}) as Record<string, unknown>, owned, plus: !!u.plus,
    hideDegree: !!u.hideDegree, mutedUntil: u.mutedUntil ?? 0,
    /* (nothing that marks a child: kids never reach a hosted game, and a host is a stranger) */
  };
}

export class Hosted {
  private games = new Map<string, Entry>();
  private tickets = new Map<string, Ticket>();

  constructor(private hooks: HostedHooks) {
    if (hooks.sql) hostedSchema(hooks.sql);
  }

  private now() {
    return this.hooks.now ? this.hooks.now() : Date.now();
  }

  private swept = 0;
  /* games not heard from lately are gone; so are old tickets, and (once a minute) stored games past bringing back */
  private sweep() {
    const now = this.now();
    for (const [c, e] of this.games) if (now - e.beat > HOSTED_LIMITS.staleMs || now - e.created > HOSTED_LIMITS.maxMs) this.games.delete(c);
    for (const [k, t] of this.tickets) if (now - t.at > HOSTED_LIMITS.ticketMs) this.tickets.delete(k);
    if (this.hooks.sql && now - this.swept > SAVE_MS) {
      this.swept = now;
      this.hooks.sql.run('DELETE FROM hosted_games WHERE beat < ? OR created < ?', now - HOSTED_LIMITS.restoreMs, now - HOSTED_LIMITS.maxMs);
    }
  }

  private forget(code: string) {
    this.hooks.sql?.run('DELETE FROM hosted_games WHERE code = ?', code);
  }

  /* After a restart: the game made again for its host's check-in, only from the account that holds it and with its
     secret, and only while it could still be running (else null: the caller says it's gone). */
  private async restore(code: string, user: UserRow, b: Record<string, unknown>, region: string, ip: string): Promise<Entry | null> {
    const sql = this.hooks.sql;
    if (!sql || typeof b.secret !== 'string' || b.secret.length > 200) return null;
    const row = sql.get<{ host_id: number; secret: string; grp: string | null; created: number; beat: number }>('SELECT host_id, secret, grp, created, beat FROM hosted_games WHERE code = ?', code);
    const now = this.now();
    if (!row || row.host_id !== user.id || now - row.beat > HOSTED_LIMITS.restoreMs || now - row.created > HOSTED_LIMITS.maxMs) return null;
    if ((await secretHash(b.secret)) !== row.secret) return null;
    if (this.games.has(code) || this.games.size >= this.hooks.max() || [...this.games.values()].some((x) => x.hostId === user.id)) return null;
    const e: Entry = {
      code, hostId: user.id, hostName: user.display_name || user.name, hostUser: user.name, region, ip, lan: [], group: row.grp ?? undefined,
      map: '', phase: 'warmup', humans: 1, created: row.created, beat: now, secret: row.secret, saved: now,
    };
    sql.run('UPDATE hosted_games SET beat = ? WHERE code = ?', now, code);
    this.games.set(code, e);
    return e;
  }

  get(code: string): Entry | null {
    this.sweep();
    return this.games.get(code) ?? null;
  }

  count() {
    this.sweep();
    return this.games.size;
  }

  /* groups.ts: a group's hosted game is running while its host checks in */
  roomState(code: string): { phase: string; map: string } | null {
    if (!isHostedCode(code)) return null;
    const e = this.get(code);
    return e ? { phase: e.phase, map: e.map } : null;
  }

  /* The relay passed the game to `user` (its host left or gave it away): they host it now. False if it's gone. */
  pass(code: string, user: HostedUser): boolean {
    const e = this.get(code);
    if (!e) return false;
    /* the old host's secret is no good any more; the new host's first check-in gets its own */
    e.secret = '';
    this.forget(code);
    e.hostId = user.id;
    e.hostName = user.display || user.name;
    e.hostUser = user.name;
    /* their network and LAN addresses come with their first check-in */
    e.lan = [];
    e.ip = '';
    e.beat = this.now();
    return true;
  }

  /* the relay ended the game (nobody could take it over, a limit): it's gone */
  drop(code: string) {
    this.games.delete(code);
    this.forget(code);
    for (const [k, t] of this.tickets) if (t.code === code) this.tickets.delete(k);
  }

  /* groups.ts: the leader's live hosted game, for a group's custom game */
  mineFor(code: string, userId: number | null): Entry | null {
    const e = isHostedCode(code) ? this.get(code) : null;
    return e && userId !== null && e.hostId === userId ? e : null;
  }

  /* The relay router asks before piping a socket. host: only the account that started it. player: anyone but a
     banned account; the server says who they are and where their group seats them, never the host. */
  auth(o: { code: string; role: 'host' | 'player'; headers: Headers; gid?: string; group?: string }):
    | { error: string }
    | { region: string; user: HostedUser | null; seat: GroupSeat | null } {
    const e = isHostedCode(o.code) ? this.get(o.code) : null;
    if (!e) return { error: HOSTED_GONE_MSG };
    const u = this.hooks.userLite(o.headers);
    if (u?.banned) return { error: BANNED_MSG };
    /* under 13: not as host, player or watcher (a watcher comes as a player) */
    if (u?.kid) return { error: HOSTED_KID_MSG };
    if (o.role === 'host') {
      if (!u || u.id !== e.hostId) return { error: 'Only the host’s app can host this game.' };
      e.beat = this.now();
      return { region: e.region, user: hostedUser(u), seat: null };
    }
    const key = u ? `u:${u.id}` : o.gid && GID_RE.test(o.gid) ? `g:${o.gid}` : '';
    const seat = o.group && key ? this.hooks.seat(o.group, key, e.code) : null;
    return { region: e.region, user: hostedUser(u), seat };
  }

  /* room for one more ticket from network `net`: its own oldest past TICKETS_PER_NET, everyone's oldest past
     TICKETS_MAX (a Map keeps insertion order, so the first is the oldest). It used to clear them all at 2,000, so one
     busy network broke everyone's LAN joins. */
  private makeRoom(net: string) {
    let mine = 0;
    let oldestMine: string | null = null;
    for (const [k, t] of this.tickets) {
      if (t.net !== net) continue;
      oldestMine ??= k;
      mine++;
    }
    if (mine >= TICKETS_PER_NET && oldestMine) this.tickets.delete(oldestMine);
    while (this.tickets.size >= TICKETS_MAX) this.tickets.delete(this.tickets.keys().next().value!);
  }

  private info(e: Entry, user: UserRow | null, ip: string, headers: Headers): HostedInfo {
    const mine = !!user && user.id === e.hostId;
    return {
      code: e.code, host: { name: e.hostName, user: e.hostUser }, mine, map: e.map, phase: e.phase, humans: e.humans,
      lan: e.lan.length && (mine || (ip && ip === e.ip)) ? e.lan : undefined,
      group: e.group,
      you: mine ? hostedUser(this.hooks.userLite(headers)) ?? undefined : undefined,
    };
  }

  async route(req: Request, path: string, user: UserRow | null, ip: string, region: string): Promise<Response | null> {
    if (path !== '/api/hosted' && !path.startsWith('/api/hosted/')) return null;
    this.sweep();
    const method = req.method;
    /* may this site host games at all (the Where row asks before it offers My computer) */
    if (path === '/api/hosted/status') return method === 'GET' ? json(200, { relay: !!this.hooks.relay?.() }) : json(405, { error: 'Method not allowed.' });
    let b: Record<string, unknown> = {};
    if (method === 'POST') {
      const text = await req.text();
      if (text.length > 4000) return json(413, { error: 'Too large.' });
      try {
        b = JSON.parse(text || '{}');
      } catch {
        b = {};
      }
    }
    if (path === '/api/hosted') {
      if (method !== 'POST') return json(405, { error: 'Method not allowed.' });
      if (!user) return json(401, { error: 'Sign in to host a game.' });
      if (this.hooks.userLite(req.headers)?.kid) return json(403, { error: HOSTED_KID_MSG });
      if (limited(`hosted:${user.id}`, HOSTED_LIMITS.startsPer10Min, limit('hosted.hosted.ms'))) return json(429, { error: 'You’ve hosted a lot of games. Wait a few minutes.' });
      /* one hosted game per account: a new one replaces the old */
      for (const [c, e] of this.games) if (e.hostId === user.id) this.games.delete(c);
      this.hooks.sql?.run('DELETE FROM hosted_games WHERE host_id = ?', user.id);
      if (this.games.size >= this.hooks.max()) return json(503, { error: HOSTED_BUSY_MSG });
      let code = '';
      do code = `h${randomToken(8).replace(/[^a-z0-9]/gi, '').toLowerCase().padEnd(7, 'x').slice(0, 7)}`;
      while (this.games.has(code));
      const now = this.now();
      const group = typeof b.group === 'string' && /^[a-z0-9]{6}$/.test(b.group) ? b.group : undefined;
      /* the host's secret: only its app has it (it comes with every check-in), only its hash is kept */
      const secret = newSecret();
      const hash = await secretHash(secret);
      this.games.set(code, {
        code, hostId: user.id, hostName: user.display_name || user.name, hostUser: user.name, region, ip, lan: [], group,
        map: typeof b.map === 'string' ? b.map.slice(0, 60) : '', phase: 'warmup', humans: 1, created: now, beat: now, secret: hash, saved: now,
      });
      this.hooks.sql?.run('INSERT OR REPLACE INTO hosted_games (code, host_id, secret, grp, created, beat) VALUES (?, ?, ?, ?, ?, ?)', code, user.id, hash, group ?? null, now, now);
      return json(200, { code, secret, limits: { beatMs: HOSTED_LIMITS.beatMs, maxPlayers: HOSTED_LIMITS.maxPlayers, maxMs: HOSTED_LIMITS.maxMs } });
    }
    const m = /^\/api\/hosted\/([a-z0-9]+)(?:\/(beat|ticket|redeem))?$/.exec(path);
    if (!m || !isHostedCode(m[1])) return json(404, { error: HOSTED_GONE_MSG });
    let e = this.games.get(m[1]);
    const act = m[2];
    /* under 13: no hosted game at all, so not its page either (the page shows this line); ending one of your own
       still works */
    if (user && this.hooks.userLite(req.headers)?.kid && !(!act && method === 'DELETE' && e?.hostId === user.id)) return json(403, { error: HOSTED_KID_MSG });
    /* home base restarted (a deploy) and forgot the game: its host's next check-in (its account and secret) makes it
       again; anyone else's check-in for the code is told it's gone */
    if (!e && act === 'beat' && method === 'POST' && user) e = (await this.restore(m[1], user, b, region, ip)) ?? undefined;
    if (!act && method === 'GET') return e ? json(200, { game: this.info(e, user, ip, req.headers) }) : json(404, { error: HOSTED_GONE_MSG });
    if (!e) return json(404, { error: HOSTED_GONE_MSG });
    const isHost = !!user && user.id === e.hostId;
    if (!act && method === 'DELETE') {
      if (!isHost) return json(403, { error: 'Only the host can end it.' });
      this.games.delete(e.code);
      this.forget(e.code);
      for (const [k, t] of this.tickets) if (t.code === e.code) this.tickets.delete(k);
      return json(200, { ok: true });
    }
    if (act === 'beat' && method === 'POST') {
      if (!isHost) return json(403, { error: 'Only the host checks in.' });
      const now = this.now();
      e.beat = now;
      /* a game just passed on: its new host's secret, made here and sent back once */
      let fresh: string | undefined;
      if (!e.secret && this.hooks.sql) {
        fresh = newSecret();
        e.secret = await secretHash(fresh);
        e.saved = now;
        this.hooks.sql.run('INSERT OR REPLACE INTO hosted_games (code, host_id, secret, grp, created, beat) VALUES (?, ?, ?, ?, ?, ?)', e.code, e.hostId, e.secret, e.group ?? null, e.created, now);
      } else if (now - e.saved > SAVE_MS) {
        e.saved = now;
        this.hooks.sql?.run('UPDATE hosted_games SET beat = ? WHERE code = ?', now, e.code);
      }
      /* a passed-on game learns its new host's network here (LAN addresses go only to it) */
      if (!e.ip && ip) e.ip = ip;
      if (Array.isArray(b.lan)) e.lan = b.lan.filter(isLanAddr).slice(0, 4);
      if (typeof b.map === 'string') e.map = b.map.slice(0, 60);
      if (typeof b.phase === 'string' && /^[a-z]{3,12}$/.test(b.phase)) e.phase = b.phase;
      if (typeof b.humans === 'number' && Number.isFinite(b.humans)) e.humans = Math.max(0, Math.min(99, Math.round(b.humans)));
      return json(200, fresh ? { ok: true, secret: fresh } : { ok: true });
    }
    /* a LAN join: the player's app gets a one-use ticket here and gives it to the host's app, which reads it back
       (redeem), so the host learns who they are from us, not from them */
    if (act === 'ticket' && method === 'POST') {
      if (limited(`hosted-ticket:${networkOf(ip)}`, limit('hosted.hosted-ticket.count'), limit('hosted.hosted-ticket.ms'))) return json(429, { error: 'Too many joins from your network. Wait a minute.' });
      const lite = user ? this.hooks.userLite(req.headers) : null;
      if (lite?.banned) return json(403, { error: BANNED_MSG });
      const gid = typeof b.gid === 'string' && GID_RE.test(b.gid) ? b.gid : '';
      const ticket = randomToken(18).replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
      const net = networkOf(ip);
      this.makeRoom(net);
      this.tickets.set(ticket, {
        code: e.code, user: hostedUser(lite), key: lite ? `u:${lite.id}` : gid ? `g:${gid}` : '', at: this.now(), net,
        group: typeof b.group === 'string' && /^[a-z0-9]{6}$/.test(b.group) ? b.group : undefined,
      });
      return json(200, { ticket });
    }
    if (act === 'redeem' && method === 'POST') {
      if (!isHost) return json(403, { error: 'Only the host reads tickets.' });
      const t = typeof b.ticket === 'string' ? this.tickets.get(b.ticket) : undefined;
      if (!t || t.code !== e.code) return json(404, { error: 'That ticket is used or old.' });
      this.tickets.delete(b.ticket as string);
      const seat = t.group && t.key ? this.hooks.seat(t.group, t.key, e.code) : null;
      return json(200, { user: t.user, seat });
    }
    return json(405, { error: 'Method not allowed.' });
  }
}
