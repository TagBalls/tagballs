import type { Sql } from './db';
import {
  DEDICATED_CITY, STATUS_ALERT, STATUS_DAYS, STATUS_MINUTES_KEPT_MS, STATUS_REGION_LABEL, STATUS_SLOW_MS, STATUS_TIMEOUT_MS, better, dayOf, regionRank, worse,
  type StatusData, type StatusDay, type StatusGroup, type StatusIncident, type StatusPart, type StatusRegion, type StatusState,
} from '../shared/status';

const MIN = 60_000;
const DAY = 86_400_000;

/* ---------- probes ---------- */

interface ProbeResult {
  state: StatusState;
  /* how long the answer took, null without one */
  ms: number | null;
  /* a Dedicated server over a paging bound (tick lateness, event loop delay, memory guard) */
  hot?: boolean;
  /* a Dedicated server with no room for a new game (full, finishing its games, or not answering) */
  full?: boolean;
  /* why, for the alert ("no answer in 10 s", "answered 502", "tick p99 14 ms") */
  why?: string;
  /* matchmaking's answer: players and games by region */
  regions?: Record<string, [number, number]>;
  /* game TLS on and its port not listening or refusing new players (why), on a server switched on only */
  tlsBad?: string;
}

interface PartDef {
  id: string;
  group: StatusGroup;
  label: string;
  region?: string;
  probe: () => Promise<ProbeResult>;
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/* a GET with a time limit: the answer, how long it took, or why it failed */
async function timed(fetcher: Fetcher, url: string, timeout: number, init: RequestInit = {}): Promise<{ res: Response | null; ms: number; why?: string }> {
  const t0 = Date.now();
  try {
    const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(timeout), headers: { 'user-agent': 'example-status', accept: '*/*', ...(init.headers ?? {}) }, redirect: 'manual' });
    return { res, ms: Date.now() - t0 };
  } catch (e) {
    const name = (e as Error)?.name;
    return { res: null, ms: Date.now() - t0, why: name === 'TimeoutError' || name === 'AbortError' ? `no answer in ${Math.round(timeout / 1000)} s` : 'no connection' };
  }
}

/* an answer's state from whether it was right and how long it took */
function classify(ok: boolean, ms: number | null, slowMs: number): StatusState {
  if (!ok) return 'down';
  return ms !== null && ms > slowMs ? 'slow' : 'up';
}

/* players in public games and listed games per region from /api/rooms' rows (the Games page: its region chips count
   humans in public games; every listed game is a row) */
function regionCounts(rows: unknown): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  if (!Array.isArray(rows)) return out;
  for (const r of rows as { region?: unknown; humans?: unknown; custom?: unknown }[]) {
    if (!r || typeof r.region !== 'string' || !/^[a-z]{2,8}$/.test(r.region)) continue;
    const c = (out[r.region] ??= [0, 0]);
    c[1]++;
    if (!r.custom) c[0] += Math.max(0, Math.min(1000, Number(r.humans) || 0));
  }
  return out;
}

const http = (u: string) => u.replace(/^ws/, 'http');

/* the parts to check: the site's three, Cloud games in each region, then each Dedicated server (by region, with its
   city; a second one in a region is "US West · Los Angeles 2") */
export function statusParts(o: { origin: string; regions: readonly string[]; hosts: Record<string, string[]>; fetcher?: Fetcher }): PartDef[] {
  const f: Fetcher = o.fetcher ?? ((u, i) => fetch(u, i));
  const base = o.origin.replace(/\/$/, '');
  const httpPart = (id: string, label: string, path: string, check: (res: Response) => Promise<Partial<ProbeResult> | false>): PartDef => ({
    id, group: 'site', label,
    probe: async () => {
      const { res, ms, why } = await timed(f, base + path, STATUS_TIMEOUT_MS.http);
      if (!res) return { state: 'down', ms: null, why };
      if (res.status !== 200) {
        void res.body?.cancel().catch(() => {});
        return { state: 'down', ms, why: `answered ${res.status}` };
      }
      const extra = await check(res).catch(() => false as const);
      if (!extra) return { state: 'down', ms, why: 'a wrong answer' };
      return { state: classify(true, ms, STATUS_SLOW_MS.http), ms, ...extra, ...(ms > STATUS_SLOW_MS.http ? { why: `answered in ${(ms / 1000).toFixed(1)} s` } : {}) };
    },
  });
  const parts: PartDef[] = [
    httpPart('site', 'Website', '/', async (r) => ((await r.text()).includes('id="root"') ? {} : false)),
    httpPart('accounts', 'Sign-in and accounts', '/api/me', async (r) => {
      const b = (await r.json()) as Record<string, unknown> | null;
      return b && typeof b === 'object' && 'user' in b ? {} : false;
    }),
    httpPart('match', 'Matchmaking', '/api/rooms', async (r) => {
      const b = (await r.json()) as { rooms?: unknown } | null;
      return b && Array.isArray(b.rooms) ? { regions: regionCounts(b.rooms) } : false;
    }),
  ];
  /* (regions in the order the site lists them, shared/status.ts) */
  for (const region of [...o.regions].sort((a, b) => regionRank(a) - regionRank(b))) {
    parts.push({
      id: `cloud-${region}`, group: 'cloud', region, label: STATUS_REGION_LABEL[region] ?? region,
      probe: async () => {
        const { res, ms, why } = await timed(f, `${base}/api/ping?region=${region}`, STATUS_TIMEOUT_MS.ping);
        if (!res) return { state: 'down', ms: null, why };
        void res.body?.cancel().catch(() => {});
        const ok = res.status === 204 || res.status === 200;
        return { state: classify(ok, ms, STATUS_SLOW_MS.ping), ms, ...(ok ? (ms > STATUS_SLOW_MS.ping ? { why: `answered in ${(ms / 1000).toFixed(1)} s` } : {}) : { why: `answered ${res.status}` }) };
      },
    });
  }
  for (const [region, urls] of Object.entries(o.hosts).sort(([a], [b]) => regionRank(a) - regionRank(b))) {
    urls.forEach((url, i) => {
      /* (a Dedicated server names its city: "US West · Los Angeles", shared/status.ts DEDICATED_CITY) */
      const name = DEDICATED_CITY[region] ? `${STATUS_REGION_LABEL[region] ?? region} · ${DEDICATED_CITY[region]}` : STATUS_REGION_LABEL[region] ?? region;
      parts.push({ id: `box-${region}-${i + 1}`, group: 'dedicated', region, label: urls.length > 1 ? `${name} ${i + 1}` : name, probe: () => boxProbe(f, url) });
    });
  }
  return parts;
}

export function mergeHosts(fixed: Record<string, string[]>, auto: Record<string, string[]> | null | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [r, urls] of Object.entries(fixed)) out[r] = [...urls];
  for (const [r, urls] of Object.entries(auto ?? {})) {
    if (!Array.isArray(urls)) continue;
    for (const u of urls) if (typeof u === 'string' && /^wss?:\/\/[a-z0-9.-]+(:\d+)?$/.test(u) && !(out[r] ??= []).includes(u)) out[r].push(u);
  }
  for (const r of Object.keys(out)) if (!out[r].length) delete out[r];
  return out;
}

/* a Dedicated server's /healthz (server/roomHost.ts): 200 or 503 (finishing its games for a rolling deploy) with its
   numbers is an answer; over a paging bound is Slow */
async function boxProbe(f: Fetcher, url: string): Promise<ProbeResult> {
  const { res, ms, why } = await timed(f, `${http(url)}/healthz`, STATUS_TIMEOUT_MS.box, { headers: { accept: 'application/json' } });
  if (!res) return { state: 'down', ms: null, why, full: true };
  const b = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b !== 'object' || (res.status !== 200 && res.status !== 503)) return { state: 'down', ms, why: `answered ${res.status}`, full: true };
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const tick = n(b.tickP99), eld = n(b.eldP99), rooms = n(b.rooms), max = n(b.max);
  const reasons: string[] = [];
  if (tick !== null && tick > STATUS_ALERT.boxTickP99) reasons.push(`tick lateness p99 ${Math.round(tick)} ms (over ${STATUS_ALERT.boxTickP99})`);
  if (eld !== null && eld > STATUS_ALERT.boxEldP99) reasons.push(`event loop delay p99 ${Math.round(eld)} ms (over ${STATUS_ALERT.boxEldP99})`);
  if (b.memLow === true) reasons.push('memory low');
  /* (a box that serves its own certificate, directTls.ts: renewal is failing once it's under 14 days) */
  const certDays = n(b.certDays);
  if (certDays !== null && certDays < STATUS_ALERT.certDays) reasons.push(`certificate expires in ${Math.max(0, certDays)} days`);
  const tls = b.tls && typeof b.tls === 'object' ? (b.tls as Record<string, unknown>) : null;
  if (tls) {
    const tlsDays = n(tls.certDays);
    if (tlsDays !== null && tlsDays < STATUS_ALERT.certDays) reasons.push(`game TLS certificate expires in ${Math.max(0, tlsDays)} days`);
    if (tls.certStale === true) reasons.push('game TLS serves its last good certificate (the new one was refused)');
  }
  /* (game TLS's own alert, STATUS_ALERT.tlsMin minutes in a row, not the 3-minute hot one: the page's direct dial
     falls back to the front, so the server stays Up; only a server switched on has `tls`) */
  const tlsBad = tls ? [...(tls.listening !== true ? ['game TLS port not listening'] : []), ...(tls.refusing === true ? ['game TLS refusing new players'] : [])].join(', ') : '';
  /* the room's read limits (/healthz `reads`, absent until something was put off): connections
     past their allowance now, and closed for staying past it in the last minute; the machine's kernel TCP memory
     (`tcpMem`, pages) past its low mark, where the kernel starts holding every socket back */
  const reads = b.reads && typeof b.reads === 'object' ? (b.reads as Record<string, unknown>) : null;
  if (reads) {
    const over = n(reads.overNow), closedMin = n(reads.closedMin);
    if (over !== null && over >= STATUS_ALERT.readsOver) reasons.push(`${over} connections past their read allowance`);
    if (closedMin !== null && closedMin >= STATUS_ALERT.readsClosedMin) reasons.push(`${closedMin} connections closed in a minute for staying past their read allowance`);
  }
  const tcp = b.tcpMem && typeof b.tcpMem === 'object' ? (b.tcpMem as Record<string, unknown>) : null;
  if (tcp) {
    const pages = n(tcp.pages), low = n(tcp.low);
    if (pages !== null && low !== null && low > 0 && pages >= low) reasons.push(`kernel TCP memory past its low mark (${pages} of ${low} pages)`);
  }
  const hot = reasons.length > 0;
  const full = b.full === true || b.draining === true || res.status === 503 || (rooms !== null && max !== null && rooms >= max);
  const slowAnswer = ms > STATUS_SLOW_MS.box;
  if (slowAnswer) reasons.push(`answered in ${(ms / 1000).toFixed(1)} s`);
  return { state: hot || slowAnswer ? 'slow' : 'up', ms, hot, full, ...(reasons.length ? { why: reasons.join(', ') } : {}), ...(tlsBad ? { tlsBad } : {}) };
}

/* ---------- alerts ---------- */

interface AlertMsg {
  kind: 'alert' | 'recovered' | 'test';
  key: string;
  text: string;
}
interface ChannelResult {
  channel: 'discord' | 'ntfy';
  ok: boolean;
  status: number | null;
  /* why it failed, in a word or two: the status ("429"), "timeout", "no connection" */
  why?: string;
}

/* an error's reason without any address in it (a fetch error can name the URL it went to) */
function failWhy(e: unknown): string {
  const name = (e as Error)?.name;
  if (name === 'TimeoutError' || name === 'AbortError') return 'timeout';
  const msg = String((e as Error)?.message ?? e).replace(/[a-z]+:\/\/\S+/gi, '').replace(/\b[\w-]+(\.[\w-]+)+\/\S*/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return msg ? `no connection: ${msg}` : 'no connection';
}

/* the channels whose secrets are set: a Discord webhook (OPS_ALERT_WEBHOOK) and an ntfy topic URL (NTFY_URL, with
   NTFY_TOKEN for a topic that needs one). Results carry the channel, the way and the status or reason only, never an address or a token. */
export function alertChannels(s: { discord?: string; ntfy?: string; ntfyToken?: string }, fetcher: Fetcher = (u, i) => fetch(u, i)) {
  const discord = s.discord && /^https:\/\//.test(s.discord) ? s.discord : null;
  const ntfy = s.ntfy && /^https:\/\//.test(s.ntfy) ? s.ntfy : null;
  const post = async (channel: ChannelResult['channel'], url: string, init: RequestInit): Promise<ChannelResult> => {
    try {
      const r = await fetcher(url, { ...init, method: 'POST', signal: AbortSignal.timeout(10_000) });
      void r.body?.cancel().catch(() => {});
      return { channel, ok: r.ok, status: r.status, ...(r.ok ? {} : { why: String(r.status) }) };
    } catch (e) {
      return { channel, ok: false, status: null, why: failWhy(e) };
    }
  };
  return {
    /* the secrets' names that aren't set */
    missing: [...(discord ? [] : ['OPS_ALERT_WEBHOOK']), ...(ntfy ? [] : ['NTFY_URL'])],
    async send(m: AlertMsg): Promise<ChannelResult[]> {
      const jobs: Promise<ChannelResult | ChannelResult[]>[] = [];
      if (discord) jobs.push(post('discord', discord, { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: m.text, allowed_mentions: { parse: [] } }) }));
      if (ntfy) {
        const a = {
          title: m.kind === 'alert' ? 'TagBalls alert' : m.kind === 'recovered' ? 'TagBalls recovered' : 'TagBalls test',
          priority: m.kind === 'alert' ? 'urgent' : 'default',
          tags: m.kind === 'alert' ? 'rotating_light' : m.kind === 'recovered' ? 'white_check_mark' : 'bell',
          text: m.text.slice(0, 1000),
        };
        jobs.push((async () => {
          const out: ChannelResult[] = [];
          if (ntfy) {
            const h: Record<string, string> = { title: a.title, priority: a.priority, tags: a.tags, 'content-type': 'text/plain; charset=utf-8' };
            if (s.ntfyToken) h.authorization = `Bearer ${s.ntfyToken}`;
            out.push(await post('ntfy', ntfy, { headers: h, body: a.text }));
          }
          return out;
        })());
      }
      return (await Promise.all(jobs)).flat();
    },
  };
}

interface Gate {
  key: string;
  /* the condition holds now */
  bad: boolean;
  /* an alert went out and its "recovered" hasn't */
  sent: boolean;
  /* when the last alert went out (0: never) */
  last: number;
  /* when the condition started (for the recovered line) */
  since: number;
  note: string;
}

/* One alert per problem, one "recovered" when it clears, the same key again only STATUS_ALERT.repeatMs after its last
   alert (held until then, dropped if it clears first). Returns what to send now. */
function gateStep(g: Gate, bad: boolean, now: number, repeatMs: number = STATUS_ALERT.repeatMs): 'alert' | 'recovered' | null {
  if (bad && !g.bad) g.since = now;
  g.bad = bad;
  if (bad && !g.sent && now - g.last >= repeatMs) {
    g.sent = true;
    g.last = now;
    return 'alert';
  }
  if (!bad && g.sent) {
    g.sent = false;
    return 'recovered';
  }
  return null;
}

/* ---------- the checker ---------- */

interface PartNow {
  id: string;
  group: StatusGroup;
  label: string;
  region: string | null;
  sort: number;
  state: StatusState;
  since: number;
  /* the newest minutes first: raw states, paging-bound flags */
  raw: StatusState[];
  hot: boolean[];
  /* the newest minutes first: game TLS not listening or refusing (ProbeResult.tlsBad), and the newest reason */
  tls: boolean[];
  tlsWhy: string;
  why: string;
  /* the open incident's id and worst state */
  inc: number | null;
  incKind: 'down' | 'slow' | null;
}

interface MinuteRow {
  /* raw state per part */
  p: Record<string, StatusState>;
  /* answer time per part (ms) */
  x?: Record<string, number | null>;
  /* parts over a paging bound */
  h?: string[];
  /* parts whose game TLS is not listening or refusing */
  t?: string[];
  /* regions with players and no Dedicated room free */
  c?: string[];
  /* players and games per region */
  r?: Record<string, [number, number]>;
}

interface StatusOptions {
  now?: () => number;
  /* the parts to check this minute */
  parts: () => PartDef[];
  /* where alerts go (alertChannels(...).send); unset: nothing is sent */
  send?: (m: AlertMsg) => Promise<unknown>;
  /* false: record only (shared/statusLive.ts STATUS_ALERTS_LIVE) */
  alerts?: boolean;
}

const hhmm = (t: number) => `${new Date(t).toISOString().slice(11, 16)} UTC`;
const dur = (ms: number) => {
  const m = Math.max(1, Math.round(ms / MIN));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export class StatusCore {
  private now: () => number;
  private parts = new Map<string, PartNow>();
  private gates = new Map<string, Gate>();
  private lastT = 0;
  private first: number | null = null;
  /* players and games per region from the newest minute's matchmaking answer (null: it didn't answer) */
  private regions: Record<string, [number, number]> | null = null;
  private noCap: string[][] = [];
  private current: string[] = [];
  private readCache: { at: number; data: StatusData } | null = null;
  private pruneAt = 0;
  private running: Promise<void> | null = null;

  constructor(private sql: Sql, private opts: StatusOptions) {
    this.now = opts.now ?? Date.now;
    sql.exec('CREATE TABLE IF NOT EXISTS status_min (t INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS status_day (day TEXT NOT NULL, part TEXT NOT NULL, up INTEGER NOT NULL, slow INTEGER NOT NULL, down INTEGER NOT NULL, PRIMARY KEY (part, day)) WITHOUT ROWID');
    sql.exec('CREATE TABLE IF NOT EXISTS status_part (id TEXT PRIMARY KEY, grp TEXT NOT NULL, label TEXT NOT NULL, region TEXT, sort INTEGER NOT NULL, state TEXT NOT NULL, since INTEGER NOT NULL, inc INTEGER, inc_kind TEXT)');
    sql.exec('CREATE TABLE IF NOT EXISTS status_incident (id INTEGER PRIMARY KEY AUTOINCREMENT, part TEXT NOT NULL, label TEXT NOT NULL, kind TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER)');
    sql.exec('CREATE INDEX IF NOT EXISTS status_incident_start ON status_incident (start)');
    sql.exec('CREATE TABLE IF NOT EXISTS status_alert (key TEXT PRIMARY KEY, bad INTEGER NOT NULL, sent INTEGER NOT NULL, last INTEGER NOT NULL, since INTEGER NOT NULL, note TEXT NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS status_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    const first = sql.get<{ v: string }>("SELECT v FROM status_kv WHERE k = 'first'");
    this.first = first ? Number(first.v) : null;
    for (const g of sql.all<{ key: string; bad: number; sent: number; last: number; since: number; note: string }>('SELECT key, bad, sent, last, since, note FROM status_alert')) {
      this.gates.set(g.key, { key: g.key, bad: !!g.bad, sent: !!g.sent, last: Number(g.last), since: Number(g.since), note: g.note });
    }
    /* the newest minutes rebuild each part's recent results */
    const mins = sql.all<{ t: number; data: string }>('SELECT t, data FROM status_min ORDER BY t DESC LIMIT 3');
    const rows = mins.map((m) => ({ t: Number(m.t), d: JSON.parse(m.data) as MinuteRow }));
    if (rows.length) {
      this.lastT = rows[0].t;
      this.current = Object.keys(rows[0].d.p);
      this.regions = rows[0].d.r ?? null;
      this.noCap = rows.map((r) => r.d.c ?? []);
    }
    for (const p of sql.all<{ id: string; grp: string; label: string; region: string | null; sort: number; state: string; since: number; inc: number | null; inc_kind: string | null }>('SELECT * FROM status_part')) {
      this.parts.set(p.id, {
        id: p.id, group: p.grp as StatusGroup, label: p.label, region: p.region, sort: Number(p.sort), state: p.state as StatusState, since: Number(p.since),
        raw: rows.map((r) => r.d.p[p.id]).filter((s): s is StatusState => !!s), hot: rows.map((r) => (r.d.h ?? []).includes(p.id)), tls: rows.map((r) => (r.d.t ?? []).includes(p.id)), tlsWhy: '', why: '',
        inc: p.inc === null ? null : Number(p.inc), incKind: (p.inc_kind as 'down' | 'slow' | null) ?? null,
      });
    }
  }

  /* the minute's checks (the alarm, or the Node server's timer); a minute already checked is skipped */
  tick(): Promise<void> {
    this.running ??= this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run() {
    const now = this.now();
    const t = now - (now % MIN);
    if (t <= this.lastT) return;
    const defs = this.opts.parts();
    /* (nothing to check yet: the Durable Object before it knows the site's address) */
    if (!defs.length) return;
    const results = await Promise.all(defs.map((d) => d.probe().catch((): ProbeResult => ({ state: 'down', ms: null, why: 'the check failed' }))));
    await this.record(t, defs, results);
  }

  /* one minute's results: kept, rolled into the day, rows' states moved, alerts checked */
  async record(t: number, defs: PartDef[], results: ProbeResult[]) {
    if (t <= this.lastT) return;
    this.lastT = t;
    const sql = this.sql;
    if (this.first === null) {
      this.first = t;
      sql.run("INSERT OR REPLACE INTO status_kv (k, v) VALUES ('first', ?)", String(t));
    }
    const row: MinuteRow = { p: {}, x: {}, h: [], c: [], t: [] };
    const match = results[defs.findIndex((d) => d.id === 'match')];
    if (match?.regions) row.r = match.regions;
    this.regions = row.r ?? null;
    const day = dayOf(t);
    const sends: AlertMsg[] = [];
    defs.forEach((d, i) => {
      const res = results[i];
      row.p[d.id] = res.state;
      row.x![d.id] = res.ms;
      if (res.hot) row.h!.push(d.id);
      if (res.tlsBad) row.t!.push(d.id);
      let p = this.parts.get(d.id);
      const fresh = !p;
      p ??= { id: d.id, group: d.group, label: d.label, region: d.region ?? null, sort: i, state: res.state, since: t, raw: [], hot: [], tls: [], tlsWhy: '', why: '', inc: null, incKind: null };
      const metaChanged = p.label !== d.label || p.sort !== i || p.group !== d.group;
      p.label = d.label;
      p.sort = i;
      p.group = d.group;
      p.region = d.region ?? null;
      p.why = res.why ?? '';
      p.raw = [res.state, ...p.raw].slice(0, 3);
      p.hot = [!!res.hot, ...p.hot].slice(0, 3);
      p.tls = [!!res.tlsBad, ...p.tls].slice(0, 3);
      if (res.tlsBad) p.tlsWhy = res.tlsBad;
      /* the better of the last two minutes */
      const shown = p.raw.length >= 2 ? better(p.raw[0], p.raw[1]) : p.raw[0];
      const was = p.state;
      let changed = fresh || metaChanged;
      if (shown !== was) {
        /* worse: since the first of the two minutes that agree; better: now */
        p.since = worse(shown, was) === shown && p.raw.length >= 2 ? t - MIN : t;
        p.state = shown;
        changed = true;
      }
      /* incidents: a stretch not Up, with its worst state */
      if (shown !== 'up' && p.inc === null) {
        p.incKind = shown;
        p.inc = sql.run('INSERT INTO status_incident (part, label, kind, start, end) VALUES (?, ?, ?, ?, NULL)', d.id, d.label, shown, p.since).lastId;
        changed = true;
      } else if (shown === 'down' && p.inc !== null && p.incKind === 'slow') {
        p.incKind = 'down';
        sql.run("UPDATE status_incident SET kind = 'down' WHERE id = ?", p.inc);
        changed = true;
      } else if (shown === 'up' && p.inc !== null) {
        sql.run('UPDATE status_incident SET end = ? WHERE id = ?', t, p.inc);
        p.inc = null;
        p.incKind = null;
        changed = true;
      }
      this.parts.set(d.id, p);
      if (changed) sql.run('INSERT OR REPLACE INTO status_part (id, grp, label, region, sort, state, since, inc, inc_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', p.id, p.group, p.label, p.region, p.sort, p.state, p.since, p.inc, p.incKind);
      sql.run(
        `INSERT INTO status_day (day, part, up, slow, down) VALUES (?, ?, ?, ?, ?) ON CONFLICT (part, day) DO UPDATE SET up = up + excluded.up, slow = slow + excluded.slow, down = down + excluded.down`,
        day, d.id, shown === 'up' ? 1 : 0, shown === 'slow' ? 1 : 0, shown === 'down' ? 1 : 0,
      );
      /* alerts: Down two minutes in a row; a Dedicated server over a bound three minutes in a row */
      const downNow = p.raw.length >= STATUS_ALERT.downMin && p.raw.slice(0, STATUS_ALERT.downMin).every((s) => s === 'down');
      const msg = this.gate(`down:${d.id}`, downNow, t, () => `TagBalls: ${this.name(p!)} is down since ${hhmm(t - (STATUS_ALERT.downMin - 1) * MIN)}${p!.why ? ` (${p!.why})` : ''}.`, (g) => `TagBalls: ${this.name(p!)} is back up after ${dur(t - g.since + (STATUS_ALERT.downMin - 1) * MIN)}.`);
      if (msg) sends.push(msg);
      if (d.group === 'dedicated') {
        const hotNow = p.hot.length >= STATUS_ALERT.hotMin && p.hot.slice(0, STATUS_ALERT.hotMin).every(Boolean);
        const m2 = this.gate(`hot:${d.id}`, hotNow, t, () => `TagBalls: ${this.name(p!)} is slow for ${STATUS_ALERT.hotMin} min: ${p!.why}.`, () => `TagBalls: ${this.name(p!)} is back under its limits.`);
        if (m2) sends.push(m2);
        /* game TLS on and not listening or refusing over a minute (STATUS_ALERT.tlsMin checks in a row); a server
           switched off has no `tls` in its /healthz, so it never gets here */
        const tlsNow = p.tls.length >= STATUS_ALERT.tlsMin && p.tls.slice(0, STATUS_ALERT.tlsMin).every(Boolean);
        const m3 = this.gate(`tls:${d.id}`, tlsNow, t, () => `TagBalls: ${this.name(p!)}: ${p!.tlsWhy} for over a minute (pages join through the front meanwhile; npx tsx scripts/rooms-tls.ts status, RUNBOOK section 35).`, () => `TagBalls: ${this.name(p!)}: game TLS listening and taking players again.`);
        if (m3) sends.push(m3);
      }
    });
    /* a region with players in public games and no Dedicated room free, two minutes in a row */
    const byRegion = new Map<string, boolean[]>();
    defs.forEach((d, i) => {
      if (d.group !== 'dedicated' || !d.region) return;
      (byRegion.get(d.region) ?? byRegion.set(d.region, []).get(d.region)!).push(!!results[i].full || results[i].state === 'down');
    });
    for (const [region, fulls] of byRegion) if (fulls.every(Boolean) && (this.regions?.[region]?.[0] ?? 0) > 0) row.c!.push(region);
    this.noCap = [row.c!, ...this.noCap].slice(0, 3);
    for (const region of byRegion.keys()) {
      const capNow = this.noCap.length >= STATUS_ALERT.capMin && this.noCap.slice(0, STATUS_ALERT.capMin).every((c) => c.includes(region));
      const name = STATUS_REGION_LABEL[region] ?? region;
      const m = this.gate(`cap:${region}`, capNow, t, () => `TagBalls: ${name} has players and no free Dedicated room (new games go to Cloud).`, () => `TagBalls: ${name} has free Dedicated rooms again.`);
      if (m) sends.push(m);
    }
    const ids = new Set(defs.map((d) => d.id));
    for (const p of this.parts.values()) {
      if (ids.has(p.id)) continue;
      if (p.inc !== null) {
        sql.run('UPDATE status_incident SET end = ? WHERE id = ?', t, p.inc);
        p.inc = null;
        p.incKind = null;
        p.state = 'up';
        p.raw = [];
        p.hot = [];
        p.tls = [];
        sql.run('INSERT OR REPLACE INTO status_part (id, grp, label, region, sort, state, since, inc, inc_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', p.id, p.group, p.label, p.region, p.sort, p.state, t, null, null);
      }
      for (const key of [`down:${p.id}`, `hot:${p.id}`, `tls:${p.id}`]) {
        const g = this.gates.get(key);
        if (!g?.bad) continue;
        g.bad = false;
        g.sent = false;
        g.since = t;
        sql.run('INSERT OR REPLACE INTO status_alert (key, bad, sent, last, since, note) VALUES (?, ?, ?, ?, ?, ?)', key, 0, 0, g.last, g.since, g.note);
      }
    }
    sql.run('INSERT OR REPLACE INTO status_min (t, data) VALUES (?, ?)', t, JSON.stringify(row));
    this.current = defs.map((d) => d.id);
    this.readCache = null;
    if (t >= this.pruneAt) {
      this.pruneAt = t + 3_600_000;
      sql.run('DELETE FROM status_min WHERE t < ?', t - STATUS_MINUTES_KEPT_MS);
      sql.run('DELETE FROM status_day WHERE day < ?', dayOf(t - (STATUS_DAYS - 1) * DAY));
      sql.run('DELETE FROM status_incident WHERE end IS NOT NULL AND end < ?', t - STATUS_DAYS * DAY);
    }
    await this.deliver(sends);
  }

  /* a deploy's smoke check (scripts/deploy-safe.mjs, POST /api/status/deploy with the deploy key) */
  async deploy(ok: boolean, why: string, build: string) {
    const t = this.now();
    const what = why.replace(/[^\w .,:;()/'-]/g, '').slice(0, 160);
    const b = build.replace(/[^\w.-]/g, '').slice(0, 40);
    const m = this.gate('deploy', !ok, t, () => `TagBalls: a deploy${b ? ` (${b})` : ''} failed its smoke check${what ? `: ${what}` : ''}.`, () => `TagBalls: a later deploy${b ? ` (${b})` : ''} passed its smoke check.`);
    await this.deliver(m ? [m] : []);
    return { ok: true };
  }

  async test(channels: { send: (m: AlertMsg) => Promise<ChannelResult[]>; missing: string[] }) {
    const sent = await channels.send({ kind: 'test', key: 'test', text: `TagBalls: test alert from the Ops page at ${hhmm(this.now())}. Phone alerts work.` });
    return { sent, missing: channels.missing };
  }

  private name(p: PartNow) {
    return p.group === 'cloud' ? `Cloud games in ${p.label}` : p.group === 'dedicated' ? `the ${p.label} Dedicated Server` : p.label;
  }

  private gate(key: string, bad: boolean, t: number, alert: () => string, recovered: (g: Gate) => string): AlertMsg | null {
    let g = this.gates.get(key);
    if (!g && !bad) return null;
    g ??= { key, bad: false, sent: false, last: 0, since: t, note: '' };
    this.gates.set(key, g);
    const before = `${g.bad}${g.sent}${g.last}${g.since}`;
    const since = g.since;
    const step = gateStep(g, bad, t);
    let msg: AlertMsg | null = null;
    if (step === 'alert') msg = { kind: 'alert', key, text: alert() };
    else if (step === 'recovered') msg = { kind: 'recovered', key, text: recovered({ ...g, since }) };
    if (`${g.bad}${g.sent}${g.last}${g.since}` !== before) this.sql.run('INSERT OR REPLACE INTO status_alert (key, bad, sent, last, since, note) VALUES (?, ?, ?, ?, ?, ?)', key, g.bad ? 1 : 0, g.sent ? 1 : 0, g.last, g.since, g.note);
    return msg;
  }

  private async deliver(sends: AlertMsg[]) {
    if (!sends.length || this.opts.alerts === false || !this.opts.send) return;
    for (const m of sends) {
      try {
        await this.opts.send(m);
      } catch {
        /* a channel that fails never stops the checker */
      }
    }
  }

  /* GET /api/status: every current row with its 90 days, players and games per region, the newest incidents */
  read(): StatusData {
    const now = this.now();
    if (this.readCache && now - this.readCache.at < 10_000) return this.readCache.data;
    const from = dayOf(now - (STATUS_DAYS - 1) * DAY);
    const days = new Map<string, StatusDay[]>();
    for (const r of this.sql.all<{ day: string; part: string; up: number; slow: number; down: number }>('SELECT day, part, up, slow, down FROM status_day WHERE day >= ? ORDER BY day', from)) {
      const n = Number(r.up) + Number(r.slow) + Number(r.down);
      if (!n) continue;
      const w: StatusState = r.down > 0 ? 'down' : r.slow > 0 ? 'slow' : 'up';
      (days.get(r.part) ?? days.set(r.part, []).get(r.part)!).push({ d: r.day, w, n, pct: Math.round(((n - Number(r.down)) / n) * 10_000) / 100 });
    }
    /* before the first check (the first minute after the object is made): the rows to come, each Collecting */
    if (!this.current.length) {
      const defs = this.opts.parts();
      const data: StatusData = {
        now, checked: null, first: this.first,
        parts: defs.map((d) => ({ id: d.id, group: d.group, label: d.label, ...(d.region ? { region: d.region } : {}), state: null, since: null, days: [], pct: null })),
        regions: [], incidents: [],
      };
      this.readCache = { at: now, data };
      return data;
    }
    const parts: StatusPart[] = this.current
      .map((id) => this.parts.get(id))
      .filter((p): p is PartNow => !!p)
      .sort((a, b) => a.sort - b.sort)
      .map((p) => {
        const ds = days.get(p.id) ?? [];
        const n = ds.reduce((s, d) => s + d.n, 0);
        const up = ds.reduce((s, d) => s + (d.n * d.pct) / 100, 0);
        return { id: p.id, group: p.group, label: p.label, ...(p.region ? { region: p.region } : {}), state: p.state, since: p.since, days: ds, pct: n ? Math.round((up / n) * 10_000) / 100 : null };
      });
    const regions: StatusRegion[] = Object.keys(STATUS_REGION_LABEL)
      .filter((r) => this.current.includes(`cloud-${r}`) || this.current.some((id) => id.startsWith(`box-${r}-`)) || this.regions?.[r])
      .map((r) => ({ region: r, label: STATUS_REGION_LABEL[r], players: this.regions ? this.regions[r]?.[0] ?? 0 : null, games: this.regions ? this.regions[r]?.[1] ?? 0 : null }));
    const incidents: StatusIncident[] = this.sql
      .all<{ part: string; label: string; kind: string; start: number; end: number | null }>('SELECT part, label, kind, start, end FROM status_incident WHERE start >= ? ORDER BY start DESC LIMIT 10', now - STATUS_DAYS * DAY)
      .map((i) => ({ part: i.part, label: i.label, kind: i.kind === 'down' ? 'down' : 'slow', start: Number(i.start), end: i.end === null ? null : Number(i.end) }));
    const data: StatusData = { now, checked: this.lastT || null, first: this.first, parts, regions, incidents };
    this.readCache = { at: now, data };
    return data;
  }
}

/* the public answers: JSON, never a cookie, cached briefly at the edge (the page polls every 60 s) */
export function statusResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=15', 'x-content-type-options': 'nosniff' } });
}
/* GET /api/health for outside monitors: ok and the build, 503 when the part asked about doesn't answer */
export function healthResponse(ok: boolean, build: string | null, extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ ok, build, ...extra }), { status: ok ? 200 : 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
