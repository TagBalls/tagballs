import type { Sql } from './db';
import { blobStore } from './replayShares';
import { qmarks } from './sqlChunks';

const BACKUP_KEY = 'map_backup';
const WATCH_KEY = 'map_backup_watch';
const PART_BYTES = 4 << 20;
const PAGE_ROWS = 200;
const TICK_MS = 15_000;
const TICK_PARTS = 20;
/* the hour (UTC) after which the day's run starts */
const BACKUP_HOUR = 0;
const FULL_EVERY_MS = 6.5 * 86_400_000;
const STALE_MS = 26 * 3_600_000;
/* the cron ticks every 5 minutes: none for this long is an alert */
const BEAT_MS = 90 * 60_000;
const FULL_LONG_MS = 3 * 86_400_000;
const REMIND_MS = 86_400_000;
/* how often the tick reads back the manifests under the base and the newest run */
const CHECK_MS = 60 * 60_000;
const LOST_SHOW_MS = 86_400_000;
/* bucket writes failing this long is an alert */
const ERROR_MS = 30 * 60_000;
const KEEP_DAYS = { daily: 30, full: 90 } as const;

type Row = Record<string, unknown>;
type Kind = 'rows' | 'keys' | 'bytes';
/* track: 'updated' (a daily run writes rows changed since; keys files), 'append' (rows past the base's mark), none: the
   whole table each run. order: the paging order (rowid when unset); sortKey: the map id column files are sorted by. */
interface TableSpec { name: string; track?: 'updated' | 'append'; heavy?: string[]; mapCol?: string; userCol?: string; change?: string; order?: string[]; sortKey?: string }
const TABLES: TableSpec[] = [
  { name: 'maps', track: 'updated', heavy: ['def'], mapCol: 'id', userCol: 'author_id', change: 'updated', order: ['id'], sortKey: 'id' },
  { name: 'map_drafts', track: 'updated', heavy: ['def'], mapCol: 'id', userCol: 'user_id', change: 'updated', order: ['id'], sortKey: 'id' },
  { name: 'map_versions', track: 'append', mapCol: 'map_id', order: ['map_id', 'id'], sortKey: 'map_id' },
  { name: 'map_templates', userCol: 'user_id' },
  { name: 'map_lists', userCol: 'user_id' },
  { name: 'map_list_items', mapCol: 'map_id' },
  { name: 'map_folders', userCol: 'user_id' },
  { name: 'map_files', mapCol: 'key', userCol: 'user_id' },
  { name: 'map_deletions', mapCol: 'map_id', userCol: 'author_id' },
  { name: 'map_takedowns', mapCol: 'map_id' },
  { name: 'map_pins', mapCol: 'map_id' },
  { name: 'map_shares', mapCol: 'doc', userCol: 'owner_id' },
  { name: 'map_images', userCol: 'user_id', order: ['id'], sortKey: 'id' },
  { name: 'map_overrides', mapCol: 'id' },
];
const specOf = (t: string) => TABLES.find((x) => x.name === t)!;

/* ---- the bucket ---- */
export interface BackupStore {
  put(key: string, body: Uint8Array, type?: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  /* every key under the prefix */
  list(prefix: string): Promise<string[]>;
}
interface R2Like {
  put(key: string, body: Uint8Array, o?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  list(o: { prefix: string; cursor?: string; limit?: number; delimiter?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
}
export function r2Store(b: R2Like): BackupStore {
  return {
    put: async (k, body, type) => void (await b.put(k, body, type ? { httpMetadata: { contentType: type } } : undefined)),
    get: async (k) => {
      const o = await b.get(k);
      return o ? new Uint8Array(await o.arrayBuffer()) : null;
    },
    list: async (prefix) => {
      const out: string[] = [];
      let cursor: string | undefined;
      do {
        const r = await b.list({ prefix, cursor, limit: 1000 });
        for (const o of r.objects) out.push(o.key);
        cursor = r.truncated ? r.cursor : undefined;
      } while (cursor);
      return out;
    },
  };
}

/* ---- bytes ---- */
async function gz(s: string): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}
async function sha256(b: Uint8Array | string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', (typeof b === 'string' ? new TextEncoder().encode(b) : b) as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const b64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const plain = (r: Row): Row => {
  const o: Row = {};
  for (const [k, v] of Object.entries(r)) o[k] = v instanceof Uint8Array || v instanceof ArrayBuffer ? null : typeof v === 'bigint' ? Number(v) : v;
  return o;
};

/* ---- state ---- */
/* from and to: the paging cursor before and after the part (JSON), so a read-back sees that the parts of a step join up */
interface FileEntry { key: string; table: string; kind: Kind; rows: number; bytes: number; sha: string; lo?: string; hi?: string; from?: string; to?: string }
interface Step { table: string; kind: Kind }
/* planned: per step (table.kind), the rows the database held for it, the smaller of the counts at the step's start and end:
   every row there for the whole step is in the run, so fewer written means a part was lost */
interface Run { folder: string; kind: 'full' | 'daily'; since: number; started: number; prev: string | null; prevHash: string | null; root: string; step: number; after: unknown[] | null; part: number; files: FileEntry[]; marks: Record<string, number>; prevMarks: Record<string, number>; planned?: Record<string, number>; seq?: number }
/* bad: why the run is not good (it is never restored from). A finished run's files and manifest are never written again. */
interface Manifest { v: 2; folder: string; kind: 'full' | 'daily'; since: number; started: number; at: number; prev: string | null; prevHash: string | null; files: FileEntry[]; counts: Record<string, number>; bytes: number; hash: string; marks: Record<string, number>; planned?: Record<string, number>; bad?: string[] }
type HashExtra = Pick<Manifest, 'planned' | 'bad'>;
interface Done { folder: string; kind: 'full' | 'daily'; at: number; started: number; files: number; counts: Record<string, number>; bytes: number; hash: string; marks: Record<string, number>; root: string }
interface BackupState {
  runs?: Run[];
  /* the last run that finished (the view, the alert), and the one the next daily builds on (its chain reaches the newest
     full) */
  last?: (Done & { verified?: boolean | null; verifiedAt?: number; bad?: string[] }) | null;
  base?: Done | null;
  lastFull?: { folder: string; at: number } | null;
  /* finished runs not yet read back */
  toVerify?: string[];
  badRun?: { folder: string; bad: string[] } | null;
  startedDay?: number;
  /* the last tick (the heartbeat) */
  beat?: number;
  firstSeen?: number;
  /* first: when the failing started (cleared by the next tick that works) */
  error?: { at: number; msg: string; first?: number } | null;
  index?: { folder: string; at: number; seq?: number }[];
  /* runs started so far (each run's seq), the last manifest read-back (checkChains), and a run lost after it finished */
  seq?: number;
  checkedAt?: number;
  lost?: { folder: string; msg: string; at: number } | null;
}
function loadKey<T>(sql: Sql, key: string): T {
  try {
    return JSON.parse(sql.get<{ value: string }>('SELECT value FROM site_settings WHERE key = ?', key)?.value ?? '{}') as T;
  } catch {
    return {} as T;
  }
}
function saveKey(sql: Sql, key: string, v: unknown) {
  sql.run('INSERT INTO site_settings (key, value, updated) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = excluded.updated', key, JSON.stringify(v), Date.now());
}
const loadState = (sql: Sql) => loadKey<BackupState>(sql, BACKUP_KEY);
const saveState = (sql: Sql, s: BackupState) => saveKey(sql, BACKUP_KEY, s);

const tableOk = (sql: Sql, t: string) => !!sql.get("SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = ?", t);
const colsOf = (sql: Sql, t: string) => sql.all<{ name: string; pk: number }>(`PRAGMA table_info(${t})`);
const stampOf = (t: number) => new Date(t).toISOString().slice(0, 16).replace(':', '');
const maxRowid = (sql: Sql, t: string) => Number(sql.get<{ m: number | null }>(`SELECT MAX(rowid) m FROM ${t}`)?.m ?? 0);
const dayOf = (t: number) => Math.floor(t / 86_400_000);

function stepsOf(sql: Sql): Step[] {
  const out: Step[] = [];
  for (const t of TABLES) {
    if (!tableOk(sql, t.name)) continue;
    if (t.track === 'updated') out.push({ table: t.name, kind: 'keys' });
    out.push({ table: t.name, kind: 'rows' });
  }
  if (tableOk(sql, 'map_images') && tableOk(sql, 'replay_files')) out.push({ table: 'map_images', kind: 'bytes' });
  return out;
}

/* the runs to start now: a full every FULL_EVERY_MS (it counts as the day's run), else the day's daily after
   BACKUP_HOUR; a daily starts while a full still runs (it builds on the last finished run) */
function dueRuns(s: BackupState, now: number): ('full' | 'daily')[] {
  const runs = s.runs ?? [];
  if (s.startedDay === dayOf(now)) return [];
  if (s.last && new Date(now).getUTCHours() < BACKUP_HOUR) return [];
  const fullDue = !s.lastFull || now - s.lastFull.at >= FULL_EVERY_MS;
  if (fullDue && !runs.some((r) => r.kind === 'full')) return ['full'];
  if (s.base && !runs.some((r) => r.kind === 'daily')) return ['daily'];
  return [];
}

function startRun(sql: Sql, s: BackupState, kind: 'full' | 'daily', now: number): Run {
  const marks: Record<string, number> = {};
  for (const t of TABLES) if (t.track === 'append' && tableOk(sql, t.name)) marks[t.name] = maxRowid(sql, t.name);
  /* two runs of a kind in one minute (a run now right after the schedule's) get their own folders: -2, -3 sort after the
     minute's first and before the next minute */
  const taken = new Set([...(s.index ?? []).map((r) => r.folder), ...(s.runs ?? []).map((r) => r.folder), s.base?.folder, s.last?.folder]);
  let folder = `${kind}/${stampOf(now)}`;
  for (let n = 2; taken.has(folder); n++) folder = `${kind}/${stampOf(now)}-${n}`;
  const base = kind === 'daily' ? s.base! : null;
  s.seq = (s.seq ?? 0) + 1;
  return {
    folder, kind, started: now, seq: s.seq,
    /* a minute of overlap: a row saved as the base run began is in both */
    since: base ? base.started - 60_000 : 0,
    prev: base?.folder ?? null, prevHash: base?.hash ?? null, root: base ? base.root : folder,
    step: 0, after: null, part: 0, files: [], marks, prevMarks: base?.marks ?? {},
  };
}

/* the rows a step covers (without the cursor) */
function stepWhere(run: Run, st: Step): { where: string[]; args: unknown[] } {
  const spec = specOf(st.table);
  const where: string[] = [];
  const args: unknown[] = [];
  if (st.kind === 'bytes') {
    where.push('removed = 0');
    if (run.kind === 'daily') (where.push('created >= ?'), args.push(run.since));
    return { where, args };
  }
  if (run.kind === 'daily' && st.kind === 'rows' && spec.track === 'updated') (where.push(`${spec.change} >= ?`), args.push(run.since));
  if (spec.track === 'append') {
    where.push('rowid <= ?');
    args.push(run.marks[st.table] ?? 0);
    if (run.kind === 'daily') (where.push('rowid > ?'), args.push(run.prevMarks[st.table] ?? 0));
  }
  return { where, args };
}
function stepCount(sql: Sql, run: Run, st: Step): number {
  const { where, args } = stepWhere(run, st);
  return Number(sql.get<{ n: number }>(`SELECT COUNT(*) n FROM ${st.table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`, ...args)?.n ?? 0);
}
/* one page of a step's rows past the cursor */
function page(sql: Sql, run: Run, st: Step, after: unknown[] | null, limit: number): { cur: unknown[]; row: Row }[] {
  const spec = specOf(st.table);
  const order = spec.order ?? ['rowid'];
  let cols = '*';
  if (st.kind === 'keys') cols = colsOf(sql, st.table).map((c) => c.name).filter((c) => !spec.heavy?.includes(c)).join(', ');
  const { where, args } = stepWhere(run, st);
  if (after) (where.unshift(`(${order.join(', ')}) > ${qmarks(order.length)}`), args.unshift(...after));
  return sql.all<Row>(`SELECT rowid AS _rid, ${cols} FROM ${st.table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY ${order.join(', ')} LIMIT ?`, ...args, limit).map((r) => {
    const { _rid, ...row } = r;
    return { cur: order.map((c) => (c === 'rowid' ? Number(_rid) : row[c])), row: plain(row) };
  });
}
/* one page of image bytes (live, not removed; a daily: those made since its base began) */
function imagePage(sql: Sql, run: Run, after: unknown[] | null, limit: number): { cur: unknown[]; row: Row; size: number }[] {
  const out: { cur: unknown[]; row: Row; size: number }[] = [];
  const rows = sql.all<{ id: string; type: string }>(`SELECT id, type FROM map_images WHERE removed = 0 AND id > ?${run.kind === 'daily' ? ' AND created >= ?' : ''} ORDER BY id LIMIT ?`, ...[String(after?.[0] ?? ''), ...(run.kind === 'daily' ? [run.since] : []), limit]);
  for (const r of rows) {
    const b = blobStore.get(sql, `img-${r.id}`);
    const data = b ? b64(b) : null;
    out.push({ cur: [r.id], row: { id: r.id, type: r.type, b64: data }, size: data?.length ?? 0 });
  }
  return out;
}

async function manifestHash(files: FileEntry[], prev: string | null = null, prevHash: string | null = null, x: HashExtra = {}): Promise<string> {
  const extra = (x.planned ? `planned ${JSON.stringify(x.planned)}\n` : '') + (x.bad?.length ? `bad ${JSON.stringify(x.bad)}\n` : '');
  return sha256(`prev ${prev ?? '-'} ${prevHash ?? '-'}\n` + files.map((f) => `${f.key} ${f.rows} ${f.bytes} ${f.sha} ${f.lo ?? ''} ${f.hi ?? ''}${f.from != null ? ` ${f.from} ${f.to}` : ''}\n`).join('') + extra);
}
const hashOf = (m: Manifest) => manifestHash(m.files, m.prev, m.prevHash, m);
/* N-H2: a run is good only if every step's parts join up (each starts where the one before ended) and hold at least the rows
   planned from the database */
function checkRun(files: FileEntry[], planned: Record<string, number> | undefined): string[] {
  const bad: string[] = [];
  if (!planned) return bad;
  for (const [sk, want] of Object.entries(planned)) {
    const fs = files.filter((f) => `${f.table}.${f.kind}` === sk);
    const got = fs.reduce((n, f) => n + f.rows, 0);
    if (got < want) bad.push(`${sk}: ${got} of ${want} planned rows`);
    let to = 'null';
    for (const f of fs) {
      if (f.from != null && f.from !== to) {
        bad.push(`${sk}: a gap before ${f.key}`);
        break;
      }
      to = f.to ?? to;
    }
  }
  return bad;
}
const stampPart = (folder: string) => folder.split('/')[1] ?? folder;
function newerRun(s: BackupState, a: string, b: string): boolean {
  const sa = s.index?.find((r) => r.folder === a)?.seq, sb = s.index?.find((r) => r.folder === b)?.seq;
  return sa != null && sb != null ? sa >= sb : stampPart(a) >= stampPart(b);
}
function errorLine(e: unknown, folder: string | null): string {
  const x = e as { name?: unknown; status?: unknown; message?: unknown } | null;
  const code = typeof x?.status === 'number' ? x.status : Number(/\b(\d{3,5})\b/.exec(String(x?.message ?? ''))?.[1] ?? NaN);
  const cls = `${typeof x?.name === 'string' && /^\w{1,40}$/.test(x.name) ? x.name : 'Error'}${Number.isFinite(code) ? ` ${code}` : ''}`;
  return `a storage call failed (${cls}), run ${folder ?? 'none'}; the full text is in the server log`;
}

interface TickOpts { now?: number; ms?: number; parts?: number; partBytes?: number; pageRows?: number; start?: 'full' | 'daily' | null; clock?: () => number }
interface TickResult { off?: boolean; did: string[]; done?: Manifest; verified?: boolean | null }

/* One slice of work: note the heartbeat, read back one finished run, start the runs due (or asked), carry them on within
   the budget (dailies first: a long full never holds them up). */
export async function backupTick(sql: Sql, store: BackupStore | null, o: TickOpts = {}): Promise<TickResult> {
  const now = o.now ?? Date.now();
  const clock = o.clock ?? Date.now;
  const t0 = clock();
  const did: string[] = [];
  let done: Manifest | undefined;
  if (!store) return { off: true, did };
  const s = loadState(sql);
  s.firstSeen ??= now;
  s.beat = now;
  s.runs ??= [];
  const budget = { parts: 0, max: o.parts ?? TICK_PARTS, over: () => clock() - t0 > (o.ms ?? TICK_MS) };
  const spent = () => budget.parts >= budget.max || budget.over();
  let at: string | null = null;
  try {
    const v0 = s.toVerify?.[0];
    if (v0) {
      at = v0;
      const v = await verifyRun(store, v0);
      s.toVerify!.shift();
      if (s.last?.folder === v0) Object.assign(s.last, { verified: v.ok, verifiedAt: now, bad: v.bad.slice(0, 10) });
      if (!v.ok) {
        s.badRun = { folder: v0, bad: v.bad.slice(0, 10) };
        retire(s, v0);
      } else if (s.badRun && newerRun(s, v0, s.badRun.folder)) s.badRun = null; // N-M4: a newer good run ends the alert
      did.push(`verified ${v0}: ${v.ok ? 'ok' : `bad ${v.bad.length}`}`);
    }
    if (s.index?.length && now - (s.checkedAt ?? 0) >= CHECK_MS) {
      s.checkedAt = now;
      at = s.base?.folder ?? null;
      await checkChains(store, s, now, did);
    }
    let kinds = dueRuns(s, now);
    if (o.start && !s.runs.some((r) => r.kind === o.start)) kinds = [o.start === 'daily' && !s.base ? 'full' : o.start];
    for (const k of kinds) {
      if (s.runs.some((r) => r.kind === k)) continue;
      const run = startRun(sql, s, k, now);
      s.runs.push(run);
      s.startedDay = dayOf(now);
      did.push(`started ${run.folder}`);
    }
    saveState(sql, s);
    for (const run of [...s.runs].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'daily' ? -1 : 1))) {
      if (spent()) break;
      at = run.folder;
      if (!(await advance(sql, store, s, run, o, budget, spent))) continue;
      done = await finish(store, s, run, now);
      did.push(`done ${done.folder}: ${done.files.length} files, ${done.bytes} bytes`);
    }
    s.error = null;
    saveState(sql, s);
    return { did, done, verified: s.last?.verified ?? null };
  } catch (e) {
    /* nothing past the last confirmed write is noted (advance), so the next tick writes the same part again */
    console.error('map backup tick failed', at ?? 'none', String((e as Error)?.message ?? e).slice(0, 500));
    s.error = { at: now, msg: errorLine(e, at), first: s.error?.first ?? now };
    saveState(sql, s);
    throw e;
  }
}
/* a run that is not good never becomes the base of a daily: the next day starts a new full (the bad run is never restored
   from and expires with the bucket's rules) */
function retire(s: BackupState, folder: string) {
  if (s.base && (s.base.folder === folder || s.base.root === folder)) s.base = null;
  if (s.lastFull?.folder === folder || !s.base) s.lastFull = null;
}

async function checkChains(store: BackupStore, s: BackupState, now: number, did: string[]) {
  const cache = new Map<string, Manifest | null>();
  const newest = (await listRuns(store, s.index)).at(-1)?.folder;
  for (const h of [...new Set([s.base?.folder, newest].filter((f): f is string => !!f))]) {
    const c = await chainFrom(store, h, cache);
    if (c.ok) continue;
    if (s.lost?.folder !== c.folder && !(s.badRun?.folder === c.folder && /not a good run/.test(c.msg))) s.lost = { folder: c.folder, msg: c.msg, at: now };
    if (s.base?.folder === h) {
      s.base = null;
      s.lastFull = null;
      s.runs = (s.runs ?? []).filter((r) => r.kind !== 'daily' || r.prev !== h);
    }
    retire(s, c.folder);
    did.push(`check ${h}: ${c.msg}`);
  }
}

async function advance(sql: Sql, store: BackupStore, s: BackupState, run: Run, o: TickOpts, budget: { parts: number }, spent: () => boolean): Promise<boolean> {
  const steps = stepsOf(sql);
  const max = o.partBytes ?? PART_BYTES;
  run.planned ??= {};
  while (run.step < steps.length) {
    const st = steps[run.step];
    const spec = specOf(st.table);
    const sk = `${st.table}.${st.kind}`;
    if (run.after == null && run.part === 0) run.planned[sk] = stepCount(sql, run, st);
    const lines: string[] = [];
    /* N-H2: the cursor moves in a local; the run's cursor moves only once the part's write is confirmed */
    let after = run.after;
    const from = JSON.stringify(after ?? null);
    let size = 0, end = false, lo: string | undefined, hi: string | undefined;
    for (;;) {
      const rows = st.kind === 'bytes' ? imagePage(sql, run, after, 25) : page(sql, run, st, after, o.pageRows ?? PAGE_ROWS);
      if (!rows.length) {
        end = true;
        break;
      }
      for (const r of rows) {
        const l = JSON.stringify(r.row);
        lines.push(l);
        size += l.length + 1;
        after = r.cur;
        const k = st.kind === 'bytes' ? r.row.id : spec.sortKey ? r.row[spec.sortKey] : undefined;
        if (k != null) (lo ??= String(k), hi = String(k));
        if (size >= max) break;
      }
      if (size >= max) break;
    }
    if (lines.length) {
      const key = `${run.folder}/${st.table}.${st.kind}.${run.part}.ndjson.gz`;
      const body = await gz(lines.join('\n') + '\n');
      await store.put(key, body, 'application/gzip');
      const entry: FileEntry = { key, table: st.table, kind: st.kind, rows: lines.length, bytes: body.length, sha: await sha256(body), ...(lo != null ? { lo, hi } : {}), from, to: JSON.stringify(after ?? null) };
      run.files = [...run.files.filter((f) => f.key !== key), entry];
      run.part++;
      budget.parts++;
    }
    run.after = after;
    if (end) {
      run.planned[sk] = Math.min(run.planned[sk] ?? 0, stepCount(sql, run, st));
      run.step++;
      run.after = null;
      run.part = 0;
    }
    saveState(sql, s);
    if (spent()) break;
  }
  return run.step >= steps.length;
}

async function finish(store: BackupStore, s: BackupState, run: Run, now: number): Promise<Manifest> {
  const counts: Record<string, number> = {};
  for (const f of run.files) counts[`${f.table}.${f.kind}`] = (counts[`${f.table}.${f.kind}`] ?? 0) + f.rows;
  const bad = checkRun(run.files, run.planned);
  const m: Manifest = { v: 2, folder: run.folder, kind: run.kind, since: run.since, started: run.started, at: now, prev: run.prev, prevHash: run.prevHash, files: run.files, counts, bytes: run.files.reduce((n, f) => n + f.bytes, 0), hash: '', marks: run.marks, planned: run.planned, ...(bad.length ? { bad } : {}) };
  m.hash = await hashOf(m);
  await store.put(`${run.folder}/manifest.json`, new TextEncoder().encode(JSON.stringify(m)), 'application/json');
  const d: Done = { folder: m.folder, kind: m.kind, at: now, started: m.started, files: m.files.length, counts, bytes: m.bytes, hash: m.hash, marks: m.marks, root: run.root };
  s.index = [...(s.index ?? []).filter((r) => r.folder !== m.folder && now - r.at < (KEEP_DAYS[r.folder.startsWith('full/') ? 'full' : 'daily'] - 1) * 86_400_000), { folder: m.folder, at: m.started, ...(run.seq != null ? { seq: run.seq } : {}) }].slice(-400);
  s.runs = (s.runs ?? []).filter((r) => r.folder !== run.folder);
  if (bad.length) {
    /* not good: alerted once (backupPage), never a base, never restored from */
    s.last = { ...d, verified: false, verifiedAt: now, bad: bad.slice(0, 10) };
    s.badRun = { folder: m.folder, bad: bad.slice(0, 10) };
    retire(s, m.folder);
    return m;
  }
  s.last = { ...d, verified: null };
  if (m.kind === 'full') {
    s.lastFull = { folder: m.folder, at: m.started };
    s.base = d;
  } else if (run.root === s.lastFull?.folder) s.base = d;
  s.toVerify = [...(s.toVerify ?? []), m.folder].slice(-10);
  return m;
}

/* ---- reading a run ---- */
async function readManifest(store: BackupStore, folder: string): Promise<Manifest | null> {
  const b = await store.get(`${folder}/manifest.json`);
  if (!b) return null;
  try {
    return JSON.parse(new TextDecoder().decode(b)) as Manifest;
  } catch {
    return null;
  }
}
async function verifyRun(store: BackupStore, folder: string): Promise<{ ok: boolean; bad: string[] }> {
  const m = await readManifest(store, folder);
  if (!m) return { ok: false, bad: ['manifest.json'] };
  const bad: string[] = [...(m.bad ?? []), ...checkRun(m.files, m.planned).filter((x) => !m.bad?.includes(x))];
  if ((await hashOf(m)) !== m.hash) bad.push('manifest hash');
  for (const f of m.files) {
    const b = await store.get(f.key);
    if (!b || b.length !== f.bytes || (await sha256(b)) !== f.sha) bad.push(f.key);
  }
  return { ok: !bad.length, bad };
}
/* every finished run, oldest first. With World's index (state.index, kept by finish) the bucket is not listed at all;
   only a World that lost its state (or an empty index) lists it, once a request. Order (R3 8b, 8c): the start number
   World gives each run (seq: a clock that steps back changes nothing), else the folder stamp with its -n counter read as
   a number (-10 after -9). */
interface IndexEntry { folder: string; at?: number; seq?: number }
interface RunRef { folder: string; kind: 'full' | 'daily'; stamp: string; seq?: number }
const counterOf = (stamp: string) => Number(/-(\d+)$/.exec(stamp)?.[1] ?? 1);
const plainStamp = (stamp: string) => stamp.replace(/-\d+$/, '');
function runOrder(a: RunRef, b: RunRef): number {
  if (a.seq != null && b.seq != null) return a.seq - b.seq;
  const x = plainStamp(a.stamp), y = plainStamp(b.stamp);
  if (x !== y) return x < y ? -1 : 1;
  if (counterOf(a.stamp) !== counterOf(b.stamp)) return counterOf(a.stamp) - counterOf(b.stamp);
  return a.kind === b.kind ? 0 : a.kind === 'full' ? -1 : 1;
}
async function listRuns(store: BackupStore, index?: IndexEntry[] | null): Promise<RunRef[]> {
  const entries: IndexEntry[] = index?.length ? index : [...(await store.list('full/')), ...(await store.list('daily/'))].filter((k) => k.endsWith('/manifest.json')).map((k) => ({ folder: k.slice(0, -'/manifest.json'.length) }));
  return entries.map((e) => {
    const [kind, stamp] = e.folder.split('/') as ['full' | 'daily', string];
    return { folder: e.folder, kind, stamp, ...(e.seq != null ? { seq: e.seq } : {}) };
  }).sort(runOrder);
}
type Link = { ok: true; chain: Manifest[] } | { ok: false; folder: string; msg: string };
/* the chain under one run: that run, then each run it builds on, back to a full. Every link is checked: the manifest must
   be there, match its own hash and folder, be a good run, and be the run the later one recorded (hash and start). */
async function chainFrom(store: BackupStore, folder: string, cache = new Map<string, Manifest | null>(), bad?: Set<string>): Promise<Link> {
  const read = async (f: string) => {
    if (!cache.has(f)) cache.set(f, await readManifest(store, f));
    return cache.get(f)!;
  };
  let at = folder;
  let m = await read(folder);
  const chain: Manifest[] = [];
  for (let i = 0; i < 400; i++) {
    if (!m) return { ok: false, folder: at, msg: `${at} has a missing or unreadable manifest` };
    if (m.v !== 2 || m.folder !== at || (await hashOf(m)) !== m.hash) return { ok: false, folder: at, msg: `${at} is damaged (its manifest does not match its hash)` };
    if (m.bad?.length) return { ok: false, folder: at, msg: `${at} is not a good run (${m.bad.slice(0, 3).join('; ')})` };
    if (bad?.has(at)) return { ok: false, folder: at, msg: `${at} is not a good run (World's read-back found a file that does not match its hash)` };
    chain.unshift(m);
    if (m.kind === 'full') return { ok: true, chain };
    if (!m.prev) return { ok: false, folder: at, msg: `${at} names no run it builds on` };
    const p: Manifest | null = await read(m.prev);
    if (!p) return { ok: false, folder: m.prev, msg: `${m.prev} is missing (${at} builds on it)` };
    if (p.hash !== m.prevHash || m.since !== p.started - 60_000) return { ok: false, folder: m.prev, msg: `${m.prev} is not the run ${at} builds on (replaced or damaged)` };
    at = m.prev;
    m = p;
  }
  return { ok: false, folder, msg: 'the chain is longer than 400 runs' };
}

/* ---- watching ---- */
/* id: what the alert is about (a bad run's folder): a bad run pages once, by name, and never again (N-M4) */
interface BackupAlert { kind: 'hash' | 'schedule' | 'write' | 'stale' | 'fullLong'; label: string; v: number; id?: string }
const hours = (ms: number) => Math.floor(ms / 3_600_000);
function backupAlert(s: BackupState, now: number, on: boolean): BackupAlert | null {
  if (!on) return null;
  const bad = s.badRun ?? (s.last?.verified === false ? { folder: s.last.folder, bad: s.last.bad ?? [] } : null);
  if (s.lost && now - s.lost.at < LOST_SHOW_MS) return { kind: 'hash', label: `map backup run ${s.lost.folder} was lost or damaged after it finished (${s.lost.msg}); the next run is a full copy, and a restore with no date reads the newest good run`, v: 1, id: `lost ${s.lost.folder}` };
  if (bad) return { kind: 'hash', label: `map backup run ${bad.folder} is not good (${bad.bad.slice(0, 2).join('; ') || 'files do not match their hashes'}); it is never restored from and the next good run ends this alert`, v: bad.bad.length || 1, id: bad.folder };
  const beat = s.beat ?? s.firstSeen;
  if (beat == null) return { kind: 'schedule', label: 'the backup schedule has never run', v: 0 };
  if (now - beat > BEAT_MS) return { kind: 'schedule', label: `the backup schedule has not run for ${Math.floor((now - beat) / 60_000)} min (the Worker’s cron)`, v: Math.floor((now - beat) / 60_000) };
  if (s.error?.first != null && now - s.error.first > ERROR_MS) return { kind: 'write', label: `map backup ticks have failed for ${Math.floor((now - s.error.first) / 60_000)} min: ${s.error.msg}`, v: Math.floor((now - s.error.first) / 60_000) };
  const since = s.last?.at ?? s.firstSeen ?? beat;
  if (now - since > STALE_MS) return { kind: 'stale', label: `no map backup finished for ${hours(now - since)} h`, v: hours(now - since) };
  const full = (s.runs ?? []).find((r) => r.kind === 'full');
  if (full && now - full.started > FULL_LONG_MS) return { kind: 'fullLong', label: `the weekly full copy has run for ${hours(now - full.started)} h`, v: hours(now - full.started) };
  return null;
}
/* the phone: one page when an alert starts (or changes kind), then at most one reminder a day while it lasts */
interface WatchState { firstSeen?: number; paged?: { kind: string; at: number; id?: string } | null }
function backupPage(w: WatchState, a: BackupAlert | null, now: number): { text: string | null; w: WatchState } {
  if (!a) return { text: null, w: { ...w, paged: null } };
  const sameAlert = !!w.paged && w.paged.kind === a.kind && (w.paged.id ?? '') === (a.id ?? '');
  if (sameAlert && (a.kind === 'hash' || now - w.paged!.at < REMIND_MS)) return { text: null, w };
  return { text: `TagBalls alert: map backups: ${a.label}${sameAlert ? ' (still, a daily reminder)' : ''} (RUNBOOK.md section 29)`, w: { ...w, paged: { kind: a.kind, at: now, ...(a.id ? { id: a.id } : {}) } } };
}
/* World's check (worker.ts, at most every 10 minutes): the text to send, or null. firstSeen is noted here too, so a bucket
   whose cron never fires still alerts. */
export function backupWatch(sql: Sql, now: number, on: boolean): string | null {
  if (!on) return null;
  const w = loadKey<WatchState>(sql, WATCH_KEY);
  w.firstSeen ??= now;
  const s = loadState(sql);
  const r = backupPage(w, backupAlert({ ...s, firstSeen: s.firstSeen ?? w.firstSeen }, now, on), now);
  saveKey(sql, WATCH_KEY, r.w);
  return r.text;
}

