import { DurableObject } from 'cloudflare:workers';
import type { Sql } from './db';
import { doSql } from './doSql';
import { StatusCore, alertChannels, mergeHosts, statusParts } from './status';
import { roomHosts } from './hostTicket';
import { REGIONS } from './regions';
import { STATUS_ALERTS_LIVE, STATUS_LIVE } from '../shared/statusLive';

interface StatusEnv {
  ROOM_HOSTS?: string;
  OPS_ALERT_WEBHOOK?: string;
  NTFY_URL?: string;
  NTFY_TOKEN?: string;
}

const MIN = 60_000;
/* the site's own address it checks (the address the Worker was reached on: tagballs.example live, the staging address on
   staging, localhost under wrangler dev) */
export const statusOriginOk = (o: string) => /^https:\/\/([a-z0-9-]+\.)*(tagballs\.com|workers\.dev)$/.test(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);

/* changes and lastId as node:sqlite gives them (doSql.ts) */
const sqlOf = (ctx: DurableObjectState): Sql => doSql(ctx.storage.sql);

export class StatusWatch extends DurableObject<StatusEnv> {
  private core: StatusCore | null = null;
  private origin: string | null = null;
  private auto: Record<string, string[]> | null = null;

  private channels() {
    return alertChannels({ discord: this.env.OPS_ALERT_WEBHOOK, ntfy: this.env.NTFY_URL, ntfyToken: this.env.NTFY_TOKEN });
  }

  private status(): StatusCore {
    if (this.core) return this.core;
    const sql = sqlOf(this.ctx);
    sql.exec('CREATE TABLE IF NOT EXISTS status_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    this.origin ??= sql.get<{ v: string }>("SELECT v FROM status_kv WHERE k = 'origin'")?.v ?? null;
    try {
      this.auto ??= JSON.parse(sql.get<{ v: string }>("SELECT v FROM status_kv WHERE k = 'hosts'")?.v ?? '{}') as Record<string, string[]>;
    } catch {
      this.auto = {};
    }
    this.core = new StatusCore(sql, {
      /* (before the site's address is known the rows are only listed: the alarm is set once a kick brings it) */
      parts: () => statusParts({ origin: this.origin ?? 'https://tagballs.example', regions: REGIONS, hosts: mergeHosts(roomHosts(this.env.ROOM_HOSTS).regions, this.auto) }),
      send: (m) => this.channels().send(m),
      alerts: STATUS_ALERTS_LIVE,
    });
    return this.core;
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const core = this.status();
    if (url.pathname === '/kick') {
      const origin = url.searchParams.get('origin') ?? '';
      const rank = (o: string | null) => (!o ? -1 : /^https:\/\/tagballs\.com$/.test(o) ? 2 : o.startsWith('https://') ? 1 : 0);
      if (STATUS_LIVE && statusOriginOk(origin) && origin !== this.origin && rank(origin) >= rank(this.origin)) {
        this.origin = origin;
        sqlOf(this.ctx).run("INSERT OR REPLACE INTO status_kv (k, v) VALUES ('origin', ?)", origin);
      }
      if (STATUS_LIVE && this.origin && (await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 1000);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/read') return Response.json(core.read());
    if (url.pathname === '/hosts' && req.method === 'POST') {
      const b = (await req.json().catch(() => null)) as { regions?: unknown } | null;
      if (!b || !b.regions || typeof b.regions !== 'object') return Response.json({ error: 'regions is required.' }, { status: 400 });
      this.auto = mergeHosts({}, b.regions as Record<string, string[]>);
      sqlOf(this.ctx).run("INSERT OR REPLACE INTO status_kv (k, v) VALUES ('hosts', ?)", JSON.stringify(this.auto));
      return Response.json({ ok: true });
    }
    if (url.pathname === '/deploy' && req.method === 'POST') {
      const b = (await req.json().catch(() => null)) as { ok?: unknown; why?: unknown; build?: unknown } | null;
      if (!b || typeof b.ok !== 'boolean') return Response.json({ error: 'ok must be true or false.' }, { status: 400 });
      return Response.json(await core.deploy(b.ok, typeof b.why === 'string' ? b.why : '', typeof b.build === 'string' ? b.build : ''));
    }
    if (url.pathname === '/test' && req.method === 'POST') return Response.json(await core.test(this.channels()));
    return new Response('Not found.', { status: 404 });
  }

  override async alarm() {
    if (!STATUS_LIVE) return;
    try {
      await this.status().tick();
    } finally {
      /* the next minute, a few seconds in (minutes are keyed by their start, so a late alarm never doubles one) */
      const now = Date.now();
      await this.ctx.storage.setAlarm(now - (now % MIN) + MIN + 3000);
    }
  }
}
