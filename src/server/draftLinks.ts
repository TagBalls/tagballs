import { limit } from './limits';
import { isLinkKind, isLinkToken, LINK_BAD_MSG, LINK_OFF_MSG, LINK_RESET_MSG, LINK_SIGN_IN_MSG, LINK_SIGNED_IN_DEFAULT, LINK_TOKEN_LEN, type DraftLink, type DraftLinks, type LinkKind, type LinkOpen } from '../shared/draftLinks';
import { DRAFT_LINKS_ON } from '../shared/draftLinksLive';
import { COLLABORATORS_MAX, isShareRole } from '../shared/mapFiles';
import { limited } from './auth';
import type { Db, Sql, UserRow } from './db';
import { recordVersion } from './mapVersions';
import { MapRoomFull, ownerRoomMsg } from './mapRoom';
import { reindexDoc } from './coEditors';
import { draftKey } from './draftOwn';
import { networkOf } from '../shared/network';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const isDocId = (id: string) => /^d-[a-z0-9]{6,16}$/.test(id);
const shown = (u: { name: string; display_name?: string | null }) => u.display_name || u.name;
const newLinkToken = () => Array.from(crypto.getRandomValues(new Uint8Array(LINK_TOKEN_LEN)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

export function draftLinksSchema(sql: Sql) {
  /* one row per draft and kind; live: turned on. signed_in: only signed-in people get in */
  sql.exec('CREATE TABLE IF NOT EXISTS draft_links (doc TEXT NOT NULL, kind TEXT NOT NULL, token TEXT NOT NULL, live INTEGER NOT NULL DEFAULT 0, signed_in INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, PRIMARY KEY (doc, kind))');
  sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS draft_links_token ON draft_links(token)');
}
export const dropDocLinks = (sql: Sql, doc: string) => sql.run('DELETE FROM draft_links WHERE doc = ?', doc);

type Row = { kind: string; token: string; live: number; signed_in: number };
function linksOf(sql: Sql, doc: string): DraftLinks {
  const out = {} as DraftLinks;
  for (const kind of ['view', 'edit'] as const) out[kind] = { kind, on: false, token: null, signedIn: LINK_SIGNED_IN_DEFAULT[kind] };
  for (const r of sql.all<Row>('SELECT kind, token, live, signed_in FROM draft_links WHERE doc = ?', doc)) {
    if (isLinkKind(r.kind)) out[r.kind] = { kind: r.kind, on: !!r.live, token: r.token, signedIn: !!r.signed_in };
  }
  return out;
}

/* how many of a draft's links are on (a draft with one on opens in its live session, like a shared one) */
export const liveLinks = (sql: Sql, doc: string) => (DRAFT_LINKS_ON ? sql.get<{ n: number }>('SELECT COUNT(*) n FROM draft_links WHERE doc = ? AND live = 1', doc)?.n ?? 0 : 0);

/* The link a token opens on this draft, if it's on: its kind and whether it needs an account. */
export function linkFor(sql: Sql, doc: string, token: unknown): { kind: LinkKind; signedIn: boolean } | null {
  if (!DRAFT_LINKS_ON || !isLinkToken(token)) return null;
  const r = sql.get<Row>('SELECT kind, token, live, signed_in FROM draft_links WHERE doc = ? AND token = ? AND live = 1', doc, token);
  return r && isLinkKind(r.kind) ? { kind: r.kind, signedIn: !!r.signed_in } : null;
}

export function snapBeforeLink(db: Db, doc: string, who: string): boolean | 'room' {
  const d = db.sql.get<{ def: string; user_id: number; published: string | null }>('SELECT def, user_id, published FROM map_drafts WHERE id = ?', doc);
  const owner = d ? db.userById(d.user_id) : undefined;
  if (!d || !owner) return false;
  const key = draftKey(db.sql, doc);
  const def = JSON.parse(d.def);
  const last = db.sql.get<{ def: string }>('SELECT def FROM map_versions WHERE map_id = ? ORDER BY id DESC LIMIT 1', key);
  if (last?.def === JSON.stringify(def)) return false;
  try {
    recordVersion(db.sql, key, def, owner, `Before ${who} joined by edit link`, true);
  } catch (e) {
    if (e instanceof MapRoomFull) return 'room';
    throw e;
  }
  return true;
}

/* An edit link opened by a signed-in person: on People as an editor (a viewer moves up; an invite is accepted). */
export function joinByEditLink(db: Db, doc: string, user: UserRow): 'editor' | 'full' | 'room' {
  const sql = db.sql;
  const owner = sql.get<{ user_id: number }>('SELECT user_id FROM map_drafts WHERE id = ?', doc)!.user_id;
  const had = sql.get<{ role: string; status: string }>('SELECT role, status FROM map_shares WHERE doc = ? AND user_id = ?', doc, user.id);
  if (had?.status === 'active' && had.role === 'editor') return 'editor';
  if (!had && (sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_shares WHERE doc = ?', doc)?.n ?? 0) >= COLLABORATORS_MAX) return 'full';
  if (snapBeforeLink(db, doc, shown(user)) === 'room') return 'room';
  const now = Date.now();
  if (had) sql.run("UPDATE map_shares SET role = 'editor', status = 'active', answered = ? WHERE doc = ? AND user_id = ?", now, doc, user.id);
  else sql.run("INSERT INTO map_shares (doc, owner_id, user_id, role, status, created, answered) VALUES (?, ?, ?, 'editor', 'active', ?, ?)", doc, owner, user.id, now, now);
  reindexDoc(sql, doc);
  return 'editor';
}

interface LinksCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
  /* put out the people in a draft's live session only through this link (guestsOnly: just those not signed in) */
  drop(doc: string, kind: LinkKind, guestsOnly: boolean, msg: string): void;
  /* a collaborator's new role reaches the live session (mapShares.ts push) */
  push(doc: string, userId: number, role: 'editor'): void;
}

export async function draftLinksRoute(ctx: LinksCtx, req: Request, path: string): Promise<Response | null> {
  const m = /^\/api\/draft-links\/([a-z0-9-]{3,20})(?:\/(view|edit|open))?$/.exec(path);
  if (!m) return null;
  if (!DRAFT_LINKS_ON) return json(404, { error: 'Not found.' });
  const { db, user } = ctx;
  const sql = db.sql;
  const doc = m[1], sub = m[2];
  const method = req.method;
  const body = async (): Promise<Record<string, unknown>> => {
    const text = await req.text();
    if (text.length > 2000) return {};
    try {
      return JSON.parse(text || '{}');
    } catch {
      return {};
    }
  };
  const d = isDocId(doc) ? sql.get<{ user_id: number; name: string }>('SELECT user_id, name FROM map_drafts WHERE id = ?', doc) : undefined;

  if (sub === 'open') {
    if (method !== 'POST') return json(405, { error: 'Use POST.' });
    if (limited(`dlink:${networkOf(ctx.ip)}`, limit('draftLinks.dlink.count'), limit('draftLinks.dlink.ms'))) return json(429, { error: 'Too many links opened. Wait a minute.' });
    const k = (await body()).k;
    if (!d) return json(404, { error: 'This map was deleted.' });
    const owner = db.userById(d.user_id);
    const base = { doc, name: d.name, owner: owner ? shown(owner) : '' };
    if (user?.id === d.user_id) return json(200, { ...base, role: 'owner', member: true, via: null } satisfies LinkOpen);
    const link = linkFor(sql, doc, k);
    if (!link) {
      /* a switched-off link says so; a reset or made-up one only that it doesn't work */
      const off = isLinkToken(k) && sql.get('SELECT 1 FROM draft_links WHERE doc = ? AND token = ? AND live = 0', doc, k);
      return json(403, { error: off ? LINK_OFF_MSG : LINK_BAD_MSG });
    }
    if (sql.get('SELECT 1 FROM map_files WHERE user_id = ? AND key = ? AND trashed IS NOT NULL', d.user_id, doc)) return json(403, { error: 'This map is in its owner’s trash.' });
    if (link.signedIn && !user) return json(401, { error: LINK_SIGN_IN_MSG, signIn: true });
    const mine = user ? sql.get<{ role: string; status: string }>('SELECT role, status FROM map_shares WHERE doc = ? AND user_id = ?', doc, user.id) : undefined;
    const theirs = mine?.status === 'active' && isShareRole(mine.role) ? mine.role : null;
    if (link.kind === 'edit' && user) {
      const j = joinByEditLink(db, doc, user);
      if (j === 'full') return json(409, { error: `A map can have ${COLLABORATORS_MAX} people at most.` });
      if (j === 'room') return json(409, { error: ownerRoomMsg(base.owner) });
      if (theirs !== 'editor') ctx.push(doc, user.id, 'editor');
      return json(200, { ...base, role: 'editor', member: true, via: null } satisfies LinkOpen);
    }
    /* already on People: they open it as themselves */
    if (theirs) return json(200, { ...base, role: theirs, member: true, via: null } satisfies LinkOpen);
    /* (with the map, to show while the live session connects) */
    const def = JSON.parse(sql.get<{ def: string }>('SELECT def FROM map_drafts WHERE id = ?', doc)!.def);
    return json(200, { ...base, role: link.kind === 'edit' ? 'editor' : 'viewer', member: false, via: link.kind, map: def } satisfies LinkOpen);
  }

  if (!user) return json(401, { error: 'Sign in first.' });
  if (!d) return json(404, { error: 'No such map.' });
  if (d.user_id !== user.id) return json(403, { error: 'Only the owner can share by link.' });
  if (!sub) {
    if (method !== 'GET') return json(405, { error: 'Use GET.' });
    return json(200, { links: linksOf(sql, doc) });
  }
  if (method !== 'POST') return json(405, { error: 'Use POST.' });
  if (limited(`dlinkset:${user.id}`, limit('draftLinks.dlinkset.count'), limit('draftLinks.dlinkset.ms'))) return json(429, { error: 'Too many changes. Wait a minute.' });
  const kind = sub as LinkKind;
  const b = await body();
  const was: DraftLink = linksOf(sql, doc)[kind];
  const on = typeof b.on === 'boolean' ? b.on : was.on;
  const signedIn = typeof b.signedIn === 'boolean' ? b.signedIn : was.signedIn;
  const reset = b.reset === true;
  const token = !was.token || reset ? newLinkToken() : was.token;
  sql.run(
    'INSERT INTO draft_links (doc, kind, token, live, signed_in, created) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (doc, kind) DO UPDATE SET token = excluded.token, live = excluded.live, signed_in = excluded.signed_in',
    doc, kind, token, on ? 1 : 0, signedIn ? 1 : 0, Date.now(),
  );
  /* who's in only through this link and may not be any more */
  if (was.on && !on) ctx.drop(doc, kind, false, LINK_OFF_MSG);
  else if (was.on && reset) ctx.drop(doc, kind, false, LINK_RESET_MSG);
  else if (was.on && signedIn && !was.signedIn) ctx.drop(doc, kind, true, LINK_SIGN_IN_MSG);
  return json(200, { links: linksOf(sql, doc) });
}
