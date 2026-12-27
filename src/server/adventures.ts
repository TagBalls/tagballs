import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import { ADV_LIMITS, adventureProblems, defHashInput, isCommunityMap, readDef, type AdventureDef } from '../shared/adventure';
import { adventureOn } from '../shared/adventureLive';
import { courseLevel, isRetiredCourse } from '../shared/maps/courses';
import { BUILTIN_BY_ID } from '../shared/maps';
import { mapHash } from '../shared/runs';
import { levelForXp } from '../shared/protocol';
import { CREATE_AGE_MS, CREATE_LEVEL } from '../shared/communities';
import { staffyName } from '../shared/names';
import { dropInvisible } from '../shared/bio';
import { LINKY } from '../shared/communities';
import { isRemovedBuiltin } from '../shared/removedMaps';
import { networkOf } from '../shared/network';
import { PER, pageOf, parsePage } from '../shared/paging';
import { errLine, type LineParams, type ServerCode } from '../i18n/server';
import { adventuresReady, isEditorOf, sweepGoneAdventures, CLOSED_WHY } from './adventureSchema';
import { clearRunnable } from './clearFirst';
import { deletionOf } from './mapDelete';
import { isTakenDown, versionDef } from './mapPins';
import { fileMapReport, mapReportsSchema } from './mapReports';
import { blockedText } from './wordfilter';
import { isKid, visibleSql } from './privacy';
import { limited } from './auth';
import { logStaff } from './staff';
import { nextId } from './ids';
import { sha256Hex } from './sha256';
import { openRunOf, RUN_SQL } from './adventureRuns';

const MINE_MAX = 50;
/* how long a browser keeps a live community stage (seconds): a takedown reaches every player within it */
const STAGE_MAX_AGE = 30;
const MAKE_DAY = 10; /* example value */
const EDITS_MIN = 30;
/* course picker pages a minute an account */
const COURSES_MIN = 60;
/* body caps: a create or report, and an edit with a def (12 nodes and 36 links are about 2 KB) */
const BODY_SMALL = 4_000;
const BODY_DEF = 16_000;
const DAY = 86_400_000;
const ID_RE = /^a([1-9]\d{0,14})$/;
export const advRef = (id: number) => `a${id}`;
const advReportId = (id: number) => `adv:${advRef(id)}`;
/* the staff reports page (mapReports.ts through api.ts): an adventure's name while it exists, else null (shown from the
   report row, which erasure rewrites: adventureSchema.ts ERASED_ADVENTURE) */
export function adventureReportName(sql: Sql, ref: string): string | null {
  const m = /^adv:a([1-9]\d{0,14})$/.exec(ref);
  if (!m || !adventuresReady(sql)) return null;
  return sql.get<{ name: string }>("SELECT name FROM adventures WHERE id = ? AND state != 'gone'", Number(m[1]))?.name ?? null;
}

export interface AdvCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
  staff(u: UserRow): boolean;
  /* a built-in gravity course as it plays now (null: not one) */
  builtin(id: string): MapDef | null;
  now?: number;
}

type Row = { id: number; owner_id: number; name: string; about: string; state: string; live_ver: number | null; draft_ver: number | null; created: number; updated: number; starts: number; finishes: number; clears: number; players: number; winners: number; why: string; was: string };
type VerRow = { ver: number; def: string; hash: string; clear_ticks: number | null; clear_hearts: number | null; clear_at: number | null; at: number };

const json = (status: number, body: unknown, cache = 'no-store') => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': cache } });
/* a refusal with its server line */
const no = (status: number, c: ServerCode, p?: LineParams, extra: Record<string, unknown> = {}) => {
  const e = errLine(c, p);
  return json(status, { error: e.msg, c: e.c, ...(e.p ? { p: e.p } : {}), ...extra });
};
const notFound = () => no(404, 'adventure.none');

const parseDef = (s: string): AdventureDef | null => {
  try {
    return readDef(JSON.parse(s));
  } catch {
    return null;
  }
};
/* a name or description as kept: compatibility forms read as plain letters (NFKC, as communities' about lines), one
   line, spaces collapsed. Hidden and control characters are not dropped here: textNo refuses them. */
const clean = (v: unknown) => (typeof v === 'string' ? v.normalize('NFKC').replace(/\s+/g, ' ').trim() : '');
const chars = (s: string) => [...s].length;

async function body(req: Request, max: number): Promise<Record<string, unknown> | 'big' | null> {
  if (Number(req.headers.get('content-length') ?? 0) > max) return 'big';
  const text = await req.text().catch(() => '');
  if (text.length > max) return 'big';
  if (!text) return {};
  try {
    const b = JSON.parse(text) as unknown;
    return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/* ---------- reading ---------- */

const rowOf = (sql: Sql, id: number) => sql.get<Row>('SELECT id, owner_id, name, about, state, live_ver, draft_ver, created, updated, starts, finishes, clears, players, winners, why, was FROM adventures WHERE id = ?', id);
const verOf = (sql: Sql, id: number, ver: number | null) => (ver === null ? undefined : sql.get<VerRow>('SELECT ver, def, hash, clear_ticks, clear_hearts, clear_at, at FROM adventure_vers WHERE adv_id = ? AND ver = ?', id, ver));

/* who may see it: live and closed ones anyone; drafts and taken down ones their maker and staff; deleted ones staff */
function mayView(r: Row, user: UserRow | null, staff: boolean): boolean {
  if (r.state === 'live' || r.state === 'closed') return true;
  if (r.state === 'gone') return staff;
  return staff || (!!user && user.id === r.owner_id);
}

/* the maker's name as lists show it: none for a hidden profile (under 13, leaving) */
function makerNames(sql: Sql, ids: number[]): Map<number, string | null> {
  const out = new Map<number, string | null>();
  const uniq = [...new Set(ids)];
  if (!uniq.length) return out;
  const vis = visibleSql();
  for (const r of sql.all<{ id: number; name: string; display_name: string | null; ok: number }>(
    `SELECT id, name, display_name, CASE WHEN ${vis.where} THEN 1 ELSE 0 END ok FROM users WHERE id IN (SELECT value FROM json_each(?))`, ...vis.args, JSON.stringify(uniq),
  )) out.set(r.id, r.ok ? r.display_name || r.name : null);
  return out;
}

/* each node's name and level for the page. A node that can't be played says so (off), with why to its adventure's
   maker and staff; its course's name and map id only while the course is public (else to its maker and staff). */
function nodeInfo(ctx: AdvCtx, def: AdventureDef, id: number, ver: number, makerId: number, staff: boolean, mine: boolean) {
  return def.nodes.map((x) => {
    const st = nodeState(ctx, x.map, x.v, makerId);
    const level = isCommunityMap(x.map) ? undefined : courseLevel(x.map);
    const named = st.shown || staff || (!!ctx.user && ctx.user.id === st.author);
    const stage = `/api/adventures/${advRef(id)}/v/${ver}/stage/${x.n}`;
    const off = st.c ? { off: true, ...(mine || staff ? { why: st.c } : {}) } : {};
    /* (the picture: the page draws it from the stage's map) */
    if (!named) return { n: x.n, row: x.row, name: null, stage, ...off };
    return { n: x.n, map: x.map, v: x.v, row: x.row, name: st.name, ...(level !== undefined ? { level } : {}), stage, ...off };
  });
}

type CardRow = { id: number; name: string; owner_id: number; created: number; live_ver: number; players: number; winners: number; def: string };
function cards(ctx: AdvCtx, rows: CardRow[]) {
  const names = makerNames(ctx.db.sql, rows.map((r) => r.owner_id));
  return rows.map((r) => {
    const def = parseDef(r.def);
    const start = def?.nodes.find((x) => x.n === def.start);
    return {
      id: advRef(r.id), name: r.name, by: names.get(r.owner_id) ?? null, courses: def?.nodes.length ?? 0, hearts: def?.hearts ?? 0, created: r.created,
      /* (the clear rate as the page has it: accounts, from 20 that started) */
      ...(r.players >= 20 ? { rate: Math.round((100 * r.winners) / r.players) } : {}),
      ...(start ? { start: { map: start.map, stage: `/api/adventures/${advRef(r.id)}/v/${r.live_ver}/stage/${start.n}` } } : {}),
    };
  });
}

/* the ISO-ish week key Popular counts in (UTC, weeks from Monday 1970-01-05) */
export const weekKey = (now: number) => `w${Math.floor((now - 4 * DAY) / (7 * DAY))}`;

const CARD = 'SELECT a.id, a.name, a.owner_id, a.created, a.live_ver, a.players, a.winners, v.def FROM adventures a JOIN adventure_vers v ON v.adv_id = a.id AND v.ver = a.live_ver';
/* the list queries, exported so the test shows each one's plan */
const LIST_SQL = {
  count: "SELECT COUNT(*) n FROM adventures WHERE state = 'live'",
  countWeek: "SELECT COUNT(*) n FROM adventures WHERE state = 'live' AND wk = ?",
  new: `${CARD} WHERE a.state = 'live' ORDER BY a.created DESC, a.id DESC LIMIT ? OFFSET ?`,
  week: `${CARD} WHERE a.state = 'live' AND a.wk = ? ORDER BY a.wk_starts DESC, a.id DESC LIMIT ? OFFSET ?`,
  rest: `${CARD} WHERE a.state = 'live' AND a.wk != ? ORDER BY a.created DESC, a.id DESC LIMIT ? OFFSET ?`,
  /* not cleared by you: adv_new's walk, each row's best a primary key read; its total the live count less your
     cleared live ones (adv_best_user) */
  todo: `${CARD} WHERE a.state = 'live' AND NOT EXISTS (SELECT 1 FROM adventure_best b WHERE b.adv_id = a.id AND b.ver = a.live_ver AND b.user_id = ?) ORDER BY a.created DESC, a.id DESC LIMIT ? OFFSET ?`,
  cleared: "SELECT COUNT(*) n FROM adventure_best b JOIN adventures a ON a.id = b.adv_id AND a.live_ver = b.ver WHERE b.user_id = ? AND a.state = 'live'",
  mine: 'SELECT a.id, a.name, a.state, a.live_ver, a.draft_ver, a.updated, a.why, v.def FROM adventures a LEFT JOIN adventure_vers v ON v.adv_id = a.id AND v.ver = COALESCE(a.draft_ver, a.live_ver) WHERE a.owner_id = ? AND a.state != \'gone\' ORDER BY a.updated DESC LIMIT ?',
  /* a board page walks adv_board from its start (LIMIT and an OFFSET of at most ADV_BOARD_PAGES pages); its total is
     the version's stored board_n (triggers on adventure_best), never a count of the rows */
  board: (vis: string) => `SELECT b.user_id, b.ticks, b.hearts, b.at, u.name, u.display_name FROM adventure_best b JOIN users u ON u.id = b.user_id WHERE b.adv_id = ? AND b.ver = ? AND b.held = 0 AND ${vis} ORDER BY b.ticks, b.hearts DESC, b.at LIMIT ? OFFSET ?`,
  boardTotal: 'SELECT board_n n FROM adventure_vers WHERE adv_id = ? AND ver = ?',
  /* the course picker: your public courses and the public ones you co-edit, by name, a page at a time (a maker's maps
     are sorted in memory by SQLite: bounded by what one account makes) */
  ownCourses: "SELECT id, name FROM maps WHERE author_id = ? AND visibility = 'public' AND name LIKE ? ESCAPE '\\'",
  sharedCourses: "SELECT m.id, m.name FROM map_shares s JOIN map_drafts d ON d.id = s.doc AND d.user_id = s.owner_id JOIN maps m ON m.id = d.published AND m.author_id = d.user_id WHERE s.user_id = ? AND s.status = 'active' AND s.role = 'editor' AND m.visibility = 'public' AND m.name LIKE ? ESCAPE '\\'",
  closeRead: 'SELECT m.adv_id FROM adventure_maps m JOIN adventures a ON a.id = m.adv_id AND a.live_ver = m.ver WHERE m.map_id = ?',
} as const;

/* ---------- the course checks ---------- */

/* why a node's course can't go in, or null */
type CourseNo = { c: ServerCode; name: string };
/* a built-in's pin: the map as it plays now */
const builtinPins = new WeakMap<MapDef, string>();
function builtinPin(def: MapDef): string {
  let h = builtinPins.get(def);
  if (!h) builtinPins.set(def, (h = `h:${mapHash(def)}`));
  return h;
}
/* a version of a community map that may be pinned: published (not a draft save), with a clear stamp */
const VERSION_SQL = 'SELECT draft, clear_by FROM map_versions WHERE id = ? AND map_id = ?';

/* A node as it stands now for an adventure made by makerId: c is why it can't be played (null: it can), name its
   course's name, author the course's maker (a deleted one's, as its deletion kept), shown whether the name may go to
   anyone (public, not deleted or taken down). Another maker's course is "not yours" before anything else is said.
   At most five point reads (12 nodes: 60). */
interface NodeState { c: ServerCode | null; name: string; author: number | null; shown: boolean }
function nodeState(ctx: AdvCtx, map: string, v: number | string, makerId: number): NodeState {
  if (!isCommunityMap(map)) {
    const def = ctx.builtin(map);
    if (!def || courseLevel(map) === undefined || isRemovedBuiltin(map)) return { c: 'adventure.courseGone', name: def?.name ?? map, author: null, shown: true };
    return { c: null, name: def.name, author: null, shown: true };
  }
  const sql = ctx.db.sql;
  const row = sql.get<{ name: string; author_id: number | null; visibility: string | null }>('SELECT name, author_id, visibility FROM maps WHERE id = ?', map);
  if (!row) return { c: 'adventure.courseOwn', name: map, author: null, shown: false };
  const del = deletionOf(sql, map);
  const author = del ? del.author_id : row.author_id;
  const down = !del && isTakenDown(sql, map);
  const pub = (row.visibility ?? 'public') === 'public';
  const shown = pub && !del && !down;
  const st = (c: ServerCode | null): NodeState => ({ c, name: row.name, author, shown });
  if (author === null || (author !== makerId && !isEditorOf(sql, map, makerId))) return st('adventure.courseOwn');
  if (del || down) return st('adventure.courseGone');
  if (!pub) return st('adventure.coursePublic');
  if (typeof v !== 'number') return st('adventure.courseVersion');
  const ver = sql.get<{ draft: number; clear_by: string | null }>(VERSION_SQL, v, map);
  if (!ver || ver.draft) return st('adventure.courseVersion');
  if (!ver.clear_by) return st('adventure.courseClear');
  return st(null);
}

export function brokenNode(ctx: AdvCtx, def: AdventureDef, makerId: number): { n: number; c: ServerCode } | null {
  for (const x of def.nodes) {
    const c = nodeState(ctx, x.map, x.v, makerId).c;
    if (c) return { n: x.n, c };
  }
  return null;
}

/* the save and publish check: playable now, plus a built-in pinned as it plays now and a course Play alone can time */
function courseCheck(ctx: AdvCtx, map: string, v: number | string, makerId: number): CourseNo | null {
  const st = nodeState(ctx, map, v, makerId);
  if (st.c) return { c: st.c, name: st.c === 'adventure.courseOwn' ? map : st.name };
  if (!isCommunityMap(map)) {
    const def = ctx.builtin(map)!;
    if (!clearRunnable(def)) return { c: 'adventure.courseKind', name: def.name };
    return v === builtinPin(def) ? null : { c: 'adventure.courseVersion', name: def.name };
  }
  if (!clearRunnable(versionDef(ctx.db, map, v as number))) return { c: 'adventure.courseKind', name: st.name };
  return null;
}
/* every node of a def, and at least one community course of the maker's own */
function defCourses(ctx: AdvCtx, def: AdventureDef, makerId: number): CourseNo | null {
  for (const x of def.nodes) {
    const bad = courseCheck(ctx, x.map, x.v, makerId);
    if (bad) return bad;
  }
  return def.nodes.some((x) => isCommunityMap(x.map)) ? null : { c: 'adventure.needOwn', name: '' };
}

/* ---------- the stage ---------- */

/* a node's pinned map as it plays, for an adventure made by makerId: null once the node can't be played, for anyone */
export function stageDef(ctx: AdvCtx, map: string, v: number | string, makerId: number): MapDef | null {
  if (nodeState(ctx, map, v, makerId).c) return null;
  return isCommunityMap(map) ? versionDef(ctx.db, map, v as number) : ctx.builtin(map);
}

const LIVE_CHECK_MS = 10_000;
const checkedAt = new Map<number, number>();
export function keepLiveTrue(ctx: AdvCtx, r: { id: number; owner_id: number; state: string; live_ver: number | null }, force = false): boolean {
  if (r.state !== 'live') return false;
  const now = ctx.now ?? Date.now();
  if (!force && now - (checkedAt.get(r.id) ?? -Infinity) < LIVE_CHECK_MS) return true;
  if (checkedAt.size > 5_000) checkedAt.clear();
  checkedAt.set(r.id, now);
  const live = verOf(ctx.db.sql, r.id, r.live_ver);
  const def = live ? parseDef(live.def) : null;
  if (def && !brokenNode(ctx, def, r.owner_id)) return true;
  ctx.db.sql.run("UPDATE adventures SET state = 'closed', why = ?, updated = ? WHERE id = ? AND state = 'live'", CLOSED_WHY, now, r.id);
  r.state = 'closed';
  return false;
}

/* ---------- writing ---------- */

/* Text that hides what it says: a control, zero-width, direction or other format character (shared/bio.ts
   dropInvisible's set; the joiner inside an emoji stays), or Latin letters mixed with Cyrillic or Greek ones (look-alike
   letters: "Аdmin" with a Cyrillic A). Refused, never dropped quietly. */
const HIDDEN_SCRIPT = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;
const hidesText = (s: string) => dropInvisible(s) !== s || (/\p{Script=Latin}/u.test(s) && HIDDEN_SCRIPT.test(s));
/* a name or description's refusal, or null: names as communities' (the staff and site words, a letter said three times
   read as two), descriptions as communities' about lines (the slur list and no links: no staff-word check, which
   refuses ordinary words like "support") */
function textNo(name: string | null, about: string | null): Response | null {
  const L = ADV_LIMITS;
  if (name !== null) {
    if (hidesText(name)) return no(400, 'adventure.chars');
    if (chars(name) < L.nameMin || chars(name) > L.nameMax) return no(400, 'adventure.name', { min: L.nameMin, max: L.nameMax });
    if (blockedText(name)) return no(400, 'adventure.blocked');
    if (staffyName(name) || staffyName(name.replace(/(.)\1{2,}/gi, '$1$1'))) return no(400, 'adventure.nameWord');
  }
  if (about) {
    if (hidesText(about)) return no(400, 'adventure.chars');
    if (chars(about) > L.aboutMax) return no(400, 'adventure.about', { max: L.aboutMax });
    if (blockedText(about)) return no(400, 'adventure.aboutBlocked');
    if (LINKY.test(about)) return no(400, 'adventure.aboutLink');
  }
  return null;
}
const nameTaken = (sql: Sql, ownerId: number, name: string, except = 0) =>
  !!sql.get("SELECT 1 FROM adventures WHERE owner_id = ? AND state != 'gone' AND lower(name) = lower(?) AND id != ? LIMIT 1", ownerId, name, except);

/* a def made the draft (or a layout change written in place); returns the version it is now */
function saveDef(sql: Sql, r: Row, def: AdventureDef, now: number): number {
  const hash = sha256Hex(defHashInput(def));
  const text = JSON.stringify(def);
  const draft = verOf(sql, r.id, r.draft_ver), live = verOf(sql, r.id, r.live_ver);
  /* the same graph as the draft or the live version: only the layout moved, its clear stays */
  if (draft && draft.hash === hash) {
    sql.run('UPDATE adventure_vers SET def = ? WHERE adv_id = ? AND ver = ?', text, r.id, draft.ver);
    return draft.ver;
  }
  if (live && live.hash === hash) {
    sql.run('UPDATE adventure_vers SET def = ? WHERE adv_id = ? AND ver = ?', text, r.id, live.ver);
    if (draft) dropVersion(sql, r.id, draft.ver, now);
    sql.run('UPDATE adventures SET draft_ver = NULL, updated = ? WHERE id = ?', now, r.id);
    return live.ver;
  }
  /* the next number from the adventure's own counter: never one a dropped draft had (a run or clear keyed on it can't
     land on this graph) */
  sql.run('UPDATE adventures SET vers = MAX(vers, COALESCE((SELECT MAX(ver) FROM adventure_vers WHERE adv_id = ?), 0)) + 1 WHERE id = ?', r.id, r.id);
  const ver = sql.get<{ vers: number }>('SELECT vers FROM adventures WHERE id = ?', r.id)!.vers;
  if (draft) dropVersion(sql, r.id, draft.ver, now);
  sql.run('INSERT INTO adventure_vers (adv_id, ver, def, hash, at) VALUES (?, ?, ?, ?, ?)', r.id, ver, text, hash, now);
  for (const x of def.nodes) sql.run('INSERT OR IGNORE INTO adventure_maps (map_id, adv_id, ver, mv) VALUES (?, ?, ?, ?)', x.map, r.id, ver, typeof x.v === 'number' ? x.v : null);
  sql.run('UPDATE adventures SET draft_ver = ?, updated = ? WHERE id = ?', ver, now, r.id);
  return ver;
}
function dropVersion(sql: Sql, id: number, ver: number, now: number) {
  sql.run('DELETE FROM adventure_vers WHERE adv_id = ? AND ver = ?', id, ver);
  sql.run('DELETE FROM adventure_maps WHERE adv_id = ? AND ver = ?', id, ver);
  sql.run("UPDATE adventure_runs SET state = 'ended', ended = ?, open_node = NULL, open_nonce = NULL WHERE adv_id = ? AND ver = ? AND state = 'on'", now, id, ver);
}

/* the full view of one adventure */
function view(ctx: AdvCtx, r: Row, staff: boolean) {
  const sql = ctx.db.sql;
  const user = ctx.user;
  const mine = !!user && user.id === r.owner_id;
  keepLiveTrue(ctx, r);
  const by = makerNames(sql, [r.owner_id]).get(r.owner_id) ?? null;
  const kidMade = !mine && !staff && isKid(sql.get<UserRow>('SELECT * FROM users WHERE id = ?', r.owner_id));
  const live = verOf(sql, r.id, r.live_ver);
  const ldef = live ? parseDef(live.def) : null;
  const out: Record<string, unknown> = {
    /* (an under-13 viewer gets no other account's free text: kidText.ts; the name is public content like a map's) */
    id: advRef(r.id), name: r.name, about: kidMade || (!mine && user && isKid(user)) ? '' : r.about, state: r.state, by, mine, created: r.created, updated: r.updated,
    /* (published once: Publish with no draft puts an unpublished one back) */
    ...(mine ? { published: r.live_ver !== null } : {}),
    ...(r.state === 'closed' ? { closed: r.why || CLOSED_WHY } : {}),
    ...(r.state === 'down' && (mine || staff) ? { why: r.why } : {}),
    /* the clear rate: accounts that cleared it over accounts that started it (decision A: not runs) */
    ...(r.players >= 20 ? { rate: Math.round((100 * r.winners) / r.players) } : {}),
  };
  if (live && ldef) {
    out.ver = live.ver;
    out.hearts = ldef.hearts;
    out.start = ldef.start;
    out.goal = ldef.goal;
    out.links = ldef.links;
    out.nodes = nodeInfo(ctx, ldef, r.id, live.ver, r.owner_id, staff, mine);
    /* the maker's "clear it first" stamp certifies a clear, not hearts or time: only its maker and staff see those
       (null for everyone else while ADVENTURE_BOARD_LIVE is off: no other player's time or hearts on a page) */
    const own = mine || staff;
    out.clear = live.clear_at !== null ? { ticks: own ? live.clear_ticks : null, hearts: own ? live.clear_hearts : null, at: live.clear_at } : null;
    /* a closed one: its maker sees whether Publish opens it again now (every node playable) */
    if (r.state === 'closed' && (mine || staff)) out.reopen = !brokenNode(ctx, ldef, r.owner_id);
  }
  if ((mine || staff) && r.draft_ver !== null) {
    const d = verOf(sql, r.id, r.draft_ver);
    const ddef = d ? parseDef(d.def) : null;
    if (d && ddef) out.draft = { ver: d.ver, hearts: ddef.hearts, start: ddef.start, goal: ddef.goal, links: ddef.links, nodes: nodeInfo(ctx, ddef, r.id, d.ver, r.owner_id, staff, mine), cleared: d.clear_at !== null, ...(d.clear_at !== null ? { clear: { ticks: d.clear_ticks, hearts: d.clear_hearts, at: d.clear_at } } : {}) };
  }
  /* your open run (adventureRuns.ts) and your best on the live version */
  if (user) {
    const best = live ? sql.get<{ ticks: number; hearts: number; route: string; at: number; held: number }>(RUN_SQL.best, r.id, live.ver, user.id) : undefined;
    const cleared = sql.get<{ cleared: number }>(RUN_SQL.cleared, r.id, user.id)?.cleared === 1;
    /* (the maker's test run of the draft: its own row, apart from a live run) */
    const test = mine && r.draft_ver !== null ? openRunOf(sql, r.id, user.id, ctx.now ?? Date.now(), true) : null;
    out.you = { ...(test && test.ver === r.draft_ver ? { test } : {}), run: r.state === 'live' ? openRunOf(sql, r.id, user.id, ctx.now ?? Date.now()) : null, best: best ? { ticks: best.ticks, hearts: best.hearts, route: best.route ? best.route.split(',').map(Number) : [], at: best.at, held: best.held === 1 } : null, cleared };
  } else out.you = null;
  return out;
}

/* ---------- the route ---------- */

export async function adventuresRoute(ctx: AdvCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  if (path !== '/api/adventures' && !path.startsWith('/api/adventures/')) return null;
  if (!adventureOn()) return json(404, { error: 'Not found.' });
  const { db, user } = ctx;
  const sql = db.sql;
  /* (tables that can't be made: the feature stays off here, adventureSchema.ts adventuresReady) */
  if (!adventuresReady(sql)) return json(404, { error: 'Not found.' });
  const now = ctx.now ?? Date.now();
  const method = req.method;
  const staff = !!user && ctx.staff(user);
  const rest = path.slice('/api/adventures'.length);

  if (rest === '' || rest === '/') {
    if (method === 'GET') {
      const sort = url.searchParams.get('sort') ?? 'popular';
      if (sort !== 'popular' && sort !== 'new' && sort !== 'todo') return json(400, { error: 'Unknown sort.' });
      /* (unlisted while ADVENTURE_LIST_LIVE is off: played by link only, so the list is empty and says so) */
      return json(200, { adventures: [], total: 0, page: 1, pages: 1, per: PER.cards, listed: false });
    }
    if (method !== 'POST') return json(405, { error: 'Use GET or POST.' });
    if (!user) return no(401, 'adventure.signIn');
    const b = await body(req, BODY_SMALL);
    if (b === 'big') return no(413, 'adventure.big');
    if (!b) return json(400, { error: 'Send { name, about }.' });
    /* (nothing awaits from here to the insert: two sends at once are checked one after the other) */
    if (now - user.created < CREATE_AGE_MS || levelForXp(user.xp) < CREATE_LEVEL) return no(403, 'adventure.young', { level: CREATE_LEVEL });
    if (limited(`advedit:${user.id}`, EDITS_MIN, limit('adventures.advedit.ms'))) return no(429, 'adventure.slow');
    const name = clean(b.name), about = clean(b.about ?? '');
    const bad = textNo(name, about);
    if (bad) return bad;
    /* (under 13: no public free text beyond the name, as bios: privacy.ts kidRefusal) */
    if (about && isKid(user)) return no(403, 'adventure.kidAbout');
    if ((sql.get<{ n: number }>("SELECT COUNT(*) n FROM adventures WHERE owner_id = ? AND state != 'gone'", user.id)?.n ?? 0) >= MINE_MAX) return no(429, 'adventure.madeAll', { max: MINE_MAX });
    if ((sql.get<{ n: number }>('SELECT COUNT(*) n FROM adventures WHERE owner_id = ? AND created > ?', user.id, now - DAY)?.n ?? 0) >= MAKE_DAY) return no(429, 'adventure.madeDay', { max: MAKE_DAY });
    if (limited(`advmake-net:${networkOf(ctx.ip)}`, limit('adventures.advmake-net.count'), DAY)) return no(429, 'adventure.madeDay', { max: MAKE_DAY });
    if (nameTaken(sql, user.id, name)) return no(409, 'adventure.nameTaken');
    const id = sql.run("INSERT INTO adventures (id, owner_id, name, about, state, created, updated) VALUES (?, ?, ?, ?, 'draft', ?, ?)", nextId(sql, 'adventures'), user.id, name, about, now, now).lastId;
    if (Math.random() < 0.05) sweepGoneAdventures(sql, now);
    return json(200, view(ctx, rowOf(sql, id)!, staff));
  }

  if (rest === '/mine') {
    if (method !== 'GET') return json(405, { error: 'Use GET.' });
    if (!user) return no(401, 'adventure.signIn');
    const rows = sql.all<{ id: number; name: string; state: string; live_ver: number | null; draft_ver: number | null; updated: number; why: string; def: string | null }>(LIST_SQL.mine, user.id, MINE_MAX);
    return json(200, {
      adventures: rows.map((r) => {
        const def = r.def ? parseDef(r.def) : null;
        return { id: advRef(r.id), name: r.name, state: r.state, live: r.live_ver !== null, draft: r.draft_ver !== null, updated: r.updated, courses: def?.nodes.length ?? 0, hearts: def?.hearts ?? null, ...(r.state === 'down' || r.state === 'closed' ? { why: r.why } : {}) };
      }),
      max: MINE_MAX,
    });
  }

  if (rest === '/courses') {
    if (method !== 'GET') return json(405, { error: 'Use GET.' });
    if (!user) return no(401, 'adventure.signIn');
    if (limited(`advcourses:${user.id}`, COURSES_MIN, limit('adventures.advcourses.ms'))) return no(429, 'adventure.slow');
    return json(200, eligibleCourses(ctx, user, url));
  }

  const m = /^\/(a\d+)(\/.*)?$/.exec(rest);
  const idm = m ? ID_RE.exec(m[1]) : null;
  if (!m || !idm) return notFound();
  const id = Number(idm[1]);
  const sub = m[2] ?? '';
  const r = rowOf(sql, id);
  if (!r || !mayView(r, user, staff)) return notFound();
  const mine = !!user && user.id === r.owner_id;

  if (sub === '') {
    if (method === 'GET') return json(200, view(ctx, r, staff));
    if (method === 'PUT') {
      if (!user) return no(401, 'adventure.signIn');
      if (!mine) return no(403, 'adventure.notYours');
      if (r.state === 'gone') return notFound();
      const b = await body(req, BODY_DEF);
      if (b === 'big') return no(413, 'adventure.big');
      if (!b) return json(400, { error: 'Send { name, about, def }.' });
      if (limited(`advedit:${user.id}`, EDITS_MIN, limit('adventures.advedit.ms.2'))) return no(429, 'adventure.slow');
      /* (read again after the body's await: a delete or another edit may have landed meanwhile) */
      const cur = rowOf(sql, id);
      if (!cur || cur.state === 'gone' || cur.owner_id !== user.id) return notFound();
      const name = b.name === undefined ? null : clean(b.name);
      const about = b.about === undefined ? null : clean(b.about);
      const bad = textNo(name, about);
      if (bad) return bad;
      if (about && isKid(user)) return no(403, 'adventure.kidAbout');
      if (name !== null && nameTaken(sql, user.id, name, id)) return no(409, 'adventure.nameTaken');
      let def: AdventureDef | null = null;
      if (b.def !== undefined) {
        /* (the problem lines name the caller's own and co-edited courses: one read of the community maps' names; any
           other course is named by its id, so another maker's private map is never named) */
        const names = new Map<string, string>();
        const pre = readDef(b.def);
        const ids = pre ? [...new Set(pre.nodes.map((x) => x.map).filter(isCommunityMap))].slice(0, ADV_LIMITS.maxCourses + 1) : [];
        if (ids.length) for (const x of sql.all<{ id: string; name: string; author_id: number | null }>('SELECT id, name, author_id FROM maps WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids))) if (x.author_id === user.id || isEditorOf(sql, x.id, user.id)) names.set(x.id, x.name);
        const probs = adventureProblems(b.def, (map) => names.get(map) ?? ctx.builtin(map)?.name);
        if (probs.length) return no(400, 'adventure.fix', { text: probs[0].text }, { problems: probs });
        def = readDef(b.def)!;
        const cn = defCourses(ctx, def, user.id);
        if (cn) return no(400, cn.c, cn.name ? { name: cn.name } : undefined);
        /* a retired built-in (shared/maps/courses.ts RETIRED_COURSES) is offered to nobody: one may stay where a version
           of this adventure already has it, never be added */
        const had = new Set<string>();
        for (const v of [verOf(sql, id, cur.live_ver), verOf(sql, id, cur.draft_ver)]) for (const x of (v ? parseDef(v.def) : null)?.nodes ?? []) had.add(x.map);
        const retired = def.nodes.find((x) => !isCommunityMap(x.map) && isRetiredCourse(x.map) && !had.has(x.map));
        if (retired) return no(400, 'adventure.courseGone', { name: ctx.builtin(retired.map)?.name ?? retired.map });
      }
      if (name !== null || about !== null) sql.run('UPDATE adventures SET name = COALESCE(?, name), about = COALESCE(?, about), updated = ? WHERE id = ?', name, about, now, id);
      if (def) saveDef(sql, cur, def, now);
      return json(200, view(ctx, rowOf(sql, id)!, staff));
    }
    if (method === 'DELETE') {
      if (!user) return no(401, 'adventure.signIn');
      if (!mine && !staff) return no(403, 'adventure.notYours');
      if (r.state === 'gone') return notFound();
      if (limited(`advedit:${user.id}`, EDITS_MIN, limit('adventures.advedit.ms.3'))) return no(429, 'adventure.slow');
      sql.run("UPDATE adventures SET state = 'gone', updated = ? WHERE id = ?", now, id);
      if (!mine) logStaff(sql, user, 'delete adventure', { kind: 'map', ref: advReportId(id), name: advRef(id) }, { before: r.state, after: 'deleted' });
      return json(200, { ok: true });
    }
    return json(405, { error: 'Use GET, PUT or DELETE.' });
  }

  if (sub === '/publish') {
    if (method !== 'POST') return json(405, { error: 'Use POST.' });
    if (!user) return no(401, 'adventure.signIn');
    if (!mine) return no(403, 'adventure.notYours');
    if (r.state === 'gone') return notFound();
    if (r.state === 'down') return no(403, 'adventure.down');
    if (limited(`advedit:${user.id}`, EDITS_MIN, limit('adventures.advedit.ms.4'))) return no(429, 'adventure.slow');
    const d = verOf(sql, id, r.draft_ver);
    const def = d ? parseDef(d.def) : null;
    if (!d || !def) {
      /* nothing new, but closed: its live version opens again once every node can be played (brokenNode, as the stage) */
      const live = r.state === 'closed' || r.state === 'draft' ? verOf(sql, id, r.live_ver) : undefined;
      const ldef = live ? parseDef(live.def) : null;
      if (!ldef) return no(400, 'adventure.noDraft');
      const broke = brokenNode(ctx, ldef, user.id);
      if (broke) return no(400, 'adventure.courseOff', undefined, { node: broke.n, why: broke.c });
      sql.run("UPDATE adventures SET state = 'live', why = '', updated = ? WHERE id = ? AND state IN ('closed', 'draft')", now, id);
      return json(200, view(ctx, rowOf(sql, id)!, staff));
    }
    if (d.clear_at === null || d.clear_hearts === null) return no(400, 'adventure.clearFirst', undefined, { code: 'clearFirst' });
    /* (the courses again: one may have gone, gone private or lost its stamp since the save) */
    const cn = defCourses(ctx, def, user.id);
    if (cn) return no(400, cn.c, cn.name ? { name: cn.name } : undefined);
    sql.run("UPDATE adventures SET live_ver = ?, draft_ver = NULL, state = 'live', why = '', updated = ? WHERE id = ?", d.ver, now, id);
    return json(200, view(ctx, rowOf(sql, id)!, staff));
  }

  /* the maker takes it off: only they see it (a draft again), open runs of others end at their next request
     (adventureRuns.ts loadMine), the live version and its numbers stay, Publish puts it back */
  if (sub === '/unpublish') {
    if (method !== 'POST') return json(405, { error: 'Use POST.' });
    if (!user) return no(401, 'adventure.signIn');
    if (!mine) return no(403, 'adventure.notYours');
    if (r.state === 'gone') return notFound();
    if (r.state === 'down') return no(403, 'adventure.down');
    if (limited(`advedit:${user.id}`, EDITS_MIN, limit('adventures.advedit.ms.5'))) return no(429, 'adventure.slow');
    if (r.state === 'live' || r.state === 'closed') sql.run("UPDATE adventures SET state = 'draft', why = '', updated = ? WHERE id = ? AND state IN ('live', 'closed')", now, id);
    return json(200, view(ctx, rowOf(sql, id)!, staff));
  }

  if (sub === '/board') {
    return notFound();
  }

  const st = /^\/v\/([1-9]\d{0,8})\/stage\/(\d{1,2})$/.exec(sub);
  if (st) {
    if (method !== 'GET') return json(405, { error: 'Use GET.' });
    const ver = Number(st[1]), n = Number(st[2]);
    const isDraft = ver === r.draft_ver;
    /* the draft: its maker and staff; any other version that exists went live once (drafts are replaced, not kept) */
    if (isDraft && !mine && !staff) return notFound();
    if (!isDraft && r.state !== 'live' && r.state !== 'closed' && !mine && !staff) return notFound();
    const v = verOf(sql, id, ver);
    const def = v ? parseDef(v.def) : null;
    const node = def?.nodes.find((x) => x.n === n);
    if (!node) return notFound();
    const map = stageDef(ctx, node.map, node.v, r.owner_id);
    if (!map) {
      /* (no name and no map id: the course may be private or taken down; a live adventure closes at once) */
      if (!isDraft && r.state === 'live' && r.live_ver === ver) sql.run("UPDATE adventures SET state = 'closed', why = ?, updated = ? WHERE id = ? AND state = 'live'", CLOSED_WHY, now, id);
      return no(410, 'adventure.courseOff');
    }
    const h = url.searchParams.get('h');
    if (h !== null) return mapHash(map) === h ? json(200, { map }) : no(409, 'adventure.tryAgain', undefined, { code: 'hash' });
    /* a community course's pinned version never changes, but a takedown or a course going private must reach players:
       STAGE_MAX_AGE in the browser, like the guest lists' 30 s; a built-in follows server updates (an hour: the node
       pictures; a try checks its copy against its token's hash and asks with ?h= when they differ) */
    const cache = isDraft || r.state !== 'live' ? 'no-store' : isCommunityMap(node.map) ? `public, max-age=${STAGE_MAX_AGE}` : 'public, max-age=3600';
    return json(200, { map }, cache);
  }

  if (sub === '/report') {
    if (method !== 'POST') return json(405, { error: 'Use POST.' });
    if (!user) return no(401, 'adventure.signIn');
    if (r.state !== 'live' && r.state !== 'closed') return notFound();
    if (limited(`mapreport:${user.id}`, limit('adventures.mapreport.count'), limit('adventures.mapreport.ms'))) return no(429, 'adventure.slow');
    const b = await body(req, BODY_SMALL);
    if (b === 'big') return no(413, 'adventure.big');
    if (!b) return json(400, { error: 'Pick a reason.' });
    mapReportsSchema(sql);
    const rep = fileMapReport(sql, advReportId(id), r.name, user, b.reason, b.note, now);
    if (typeof rep === 'string') return json(400, { error: rep });
    return json(200, { mine: { reason: rep.reason, note: rep.note, at: rep.at }, updated: rep.updated });
  }

  if (sub === '/down' || sub === '/up') {
    if (method !== 'POST') return json(405, { error: 'Use POST.' });
    if (!user || !staff) return json(403, { error: 'Moderators only.' });
    if (r.state === 'gone') return notFound();
    const b = await body(req, BODY_SMALL);
    if (b === 'big') return no(413, 'adventure.big');
    const cur = rowOf(sql, id);
    if (!cur || cur.state === 'gone') return notFound();
    if (sub === '/down') {
      const reason = clean(b?.reason).slice(0, 200);
      if (!reason) return json(400, { error: 'Say why.' });
      /* (`was`: the state it replaced, for the lift) */
      if (cur.state !== 'down') sql.run("UPDATE adventures SET state = 'down', was = ?, why = ?, updated = ? WHERE id = ?", cur.state, reason, now, id);
      logStaff(sql, user, 'take down adventure', { kind: 'map', ref: advReportId(id), name: advRef(id) }, { before: cur.state, after: 'down', reason });
      return json(200, view(ctx, rowOf(sql, id)!, staff));
    }
    if (cur.state !== 'down') return json(200, view(ctx, cur, staff));
    const live = verOf(sql, id, cur.live_ver);
    const ldef = live ? parseDef(live.def) : null;
    const next = !ldef || cur.was === 'draft' ? 'draft' : brokenNode(ctx, ldef, cur.owner_id) ? 'closed' : 'live';
    sql.run("UPDATE adventures SET state = ?, was = '', why = ?, updated = ? WHERE id = ?", next, next === 'closed' ? CLOSED_WHY : '', now, id);
    logStaff(sql, user, 'lift adventure takedown', { kind: 'map', ref: advReportId(id), name: advRef(id) }, { before: 'down', after: next });
    return json(200, view(ctx, rowOf(sql, id)!, staff));
  }

  return notFound();
}

/* GET /api/adventures/courses: your courses (made or co-edited, public), by name, a page at a time, each with the
   newest published version that carries a clear stamp (v null with why 'clear' when none: "Clear it first"; why 'kind'
   for a course Play alone can't time, so the total counts what the pages show); and the built-ins */
function eligibleCourses(ctx: AdvCtx, user: UserRow, url: URL) {
  const sql = ctx.db.sql;
  const q = clean(url.searchParams.get('q') ?? '').slice(0, 60);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  /* (deleted maps have no maker and taken-down ones are private, so neither query returns them) */
  let from = `${LIST_SQL.ownCourses} UNION ${LIST_SQL.sharedCourses}`;
  let args: unknown[] = [user.id, like, user.id, like];
  const count = () => sql.get<{ n: number }>(`SELECT COUNT(*) n FROM (${from})`, ...args)?.n ?? 0;
  let total: number;
  try {
    total = count();
  } catch {
    /* no shares tables yet */
    from = LIST_SQL.ownCourses;
    args = [user.id, like];
    total = count();
  }
  const p = pageOf(total, parsePage(url.searchParams.get('page')), PER.cards);
  const rows = sql.all<{ id: string; name: string }>(`SELECT id, name FROM (${from}) ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?`, ...args, p.per, p.from);
  const mine = rows.map(({ id, name }) => {
    const v = sql.get<{ id: number }>('SELECT id FROM map_versions WHERE map_id = ? AND draft = 0 AND clear_by IS NOT NULL ORDER BY id DESC LIMIT 1', id);
    if (!v) return { map: id, name, v: null, why: 'clear' };
    return clearRunnable(versionDef(ctx.db, id, v.id)) ? { map: id, name, v: v.id } : { map: id, name, v: null, why: 'kind' };
  });
  const ql = q.toLowerCase();
  const builtins = BUILTIN_IDS().flatMap((id) => {
    const def = ctx.builtin(id);
    if (!def || isRemovedBuiltin(id) || !clearRunnable(def) || (ql && !def.name.toLowerCase().includes(ql))) return [];
    return [{ map: id, name: def.name, v: builtinPin(def), level: courseLevel(id)! }];
  });
  return { courses: mine, page: p.page, pages: p.pages, total: p.total, builtins };
}

/* the built-in gravity courses with a level, Easy first (shared/maps/courses.ts courseLevel, as courseList.ts RATED) */
let builtinIds: string[] | null = null;
/* (retired courses left out of the picker; a node that already holds one still plays: nodeState) */
const BUILTIN_IDS = () => (builtinIds ??= Object.keys(BUILTIN_BY_ID).filter((id) => courseLevel(id) !== undefined && !isRetiredCourse(id)).sort((a, b) => courseLevel(a)! - courseLevel(b)!));
