import { COMMUNITY_NEW_POSTS_PER_HOUR, COMMUNITY_NEW_REPLIES_PER_HOUR, COMMUNITY_POSTS_PER_HOUR, COMMUNITY_REPLIES_PER_HOUR, NEW_POSTS_PER_HOUR, NEW_REPLIES_PER_HOUR, POST_GAP_MS, POSTS_PER_HOUR, REACTS_PER_MIN, REPLIES_PER_HOUR, REPLY_GAP_MS } from './pace';
import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import { nextId } from './ids';
import { chunkedAll } from './sqlChunks';
import { atomic } from './sqlAtomic';
import { limited, limitedAll } from './auth';
import { isPlus } from './store';
import { isKid, profileHidden } from './privacy';
import { isBanned, isMuted } from './moderation';
import { can, logStaff } from './staff';
import { blockedText } from './wordfilter';
import { wrongField, type FieldType } from './bodyTypes';
import { avatarOfRow } from '../shared/avatars';
import { levelForXp } from '../shared/protocol';
import { capMarks, dropInvisible } from '../shared/bio';
import { REPEAT_MS, hasLink, ipLink } from '../shared/chatRules';
import { networkOf } from '../shared/network';
import { errLine, type LineParams, type ServerCode } from '../i18n/server';
import { linkPlain, mayDo, slowOf, type CommunityRole } from '../shared/communities';
import { officerLog } from './communityLog';
import { STAFF_POST_DELETE, keepPost, keptRef, postKeptSchema } from './communityPostKept';
import { COMMUNITY_HOME_ON } from '../shared/communityHomeLive';
import { NEW_MEMBER_MS, POST_LINES, POST_MAX, POSTS_PER, REACTS, REPLIES_MAX, REPLIES_PER, REPLY_MAX, isReact, parseCardLink, type CommunityPost, type PostAuthor, type PostCard, type PostFeed, type PostReply, type React, type ReplyPage } from '../shared/communityPosts';

import { cpostReportId } from './reportIds';
/* the hosts a card's full address may name (beside the request's own) */
const OUR_HOSTS = ['tagballs.example', 'www.tagballs.example'];
const HOUR = 3_600_000;

const broken = new WeakSet<Sql>();
export const postsOff = (sql: Sql) => broken.has(sql);
/* additive, safe to run again; never throws (a table of another shape turns the posts off for that database) */
export function communityPostsSchema(sql: Sql) {
  try {
    postsTables(sql);
    /* (the columns the code reads, so a same-named table without them is caught here, not at the first read) */
    sql.get(`SELECT ${COLS} FROM community_posts LIMIT 0`);
    sql.get('SELECT post_id, user_id, community_id, react FROM community_post_reacts LIMIT 0');
    broken.delete(sql);
    postKeptSchema(sql);
  } catch (e) {
    broken.add(sql);
    console.error('community posts off: their tables have another shape', String(e).slice(0, 200));
  }
}
function postsTables(sql: Sql) {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS community_posts (id INTEGER PRIMARY KEY, community_id INTEGER NOT NULL, user_id INTEGER NOT NULL, parent_id INTEGER NOT NULL DEFAULT 0,
     body TEXT NOT NULL, card TEXT NOT NULL DEFAULT '', news INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, replies INTEGER NOT NULL DEFAULT 0,
     r_like INTEGER NOT NULL DEFAULT 0, r_love INTEGER NOT NULL DEFAULT 0, r_laugh INTEGER NOT NULL DEFAULT 0, r_fire INTEGER NOT NULL DEFAULT 0, r_gg INTEGER NOT NULL DEFAULT 0,
     at INTEGER NOT NULL)`,
  );
  /* the feed (parent 0, newest first), a post's replies, the clean-up of a disbanded community: one range each */
  sql.exec('CREATE INDEX IF NOT EXISTS community_posts_feed ON community_posts(community_id, parent_id, id)');
  /* the pinned post: one row at most a community */
  sql.exec('CREATE INDEX IF NOT EXISTS community_posts_pin ON community_posts(community_id) WHERE pinned > 0');
  /* account deletion */
  sql.exec('CREATE INDEX IF NOT EXISTS community_posts_user ON community_posts(user_id)');
  /* who wrote the replies under a page of posts (the reply count a reader is shown): read from the index alone */
  sql.exec('CREATE INDEX IF NOT EXISTS community_posts_reply_by ON community_posts(community_id, parent_id, user_id) WHERE parent_id > 0');
  sql.exec('CREATE TABLE IF NOT EXISTS community_post_reacts (post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, community_id INTEGER NOT NULL, react TEXT NOT NULL, PRIMARY KEY (post_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS community_post_reacts_user ON community_post_reacts(user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS community_post_reacts_c ON community_post_reacts(community_id)');
}
/* a disbanded community's rows go in communities.ts cleanStep's bounded steps */
export const POST_TABLES = ['community_post_reacts', 'community_posts'] as const;

const COLS = `id, community_id, user_id, parent_id, body, card, news, pinned, replies, ${REACTS.map((r) => `r_${r}`).join(', ')}, at`;
interface PRow {
  id: number;
  community_id: number;
  user_id: number;
  parent_id: number;
  body: string;
  card: string;
  news: number;
  pinned: number;
  replies: number;
  r_like: number;
  r_love: number;
  r_laugh: number;
  r_fire: number;
  r_gg: number;
  at: number;
}

/* account deleted: their reactions (counts moved), replies (their posts' counts moved), posts with the replies and
   reactions under them; one transaction */
export function deletePostsOf(sql: Sql, userId: number) {
  if (postsOff(sql)) return;
  atomic(sql, () => {
    for (const r of sql.all<{ post_id: number; react: string }>('SELECT post_id, react FROM community_post_reacts WHERE user_id = ?', userId)) {
      if (isReact(r.react)) sql.run(`UPDATE community_posts SET r_${r.react} = MAX(0, r_${r.react} - 1) WHERE id = ?`, r.post_id);
    }
    sql.run('DELETE FROM community_post_reacts WHERE user_id = ?', userId);
    const mine = sql.all<{ id: number; community_id: number; parent_id: number }>('SELECT id, community_id, parent_id FROM community_posts WHERE user_id = ?', userId);
    for (const p of mine) {
      if (p.parent_id) sql.run('UPDATE community_posts SET replies = MAX(0, replies - 1) WHERE id = ?', p.parent_id);
      else dropPost(sql, p.community_id, p.id);
    }
    sql.run('DELETE FROM community_posts WHERE user_id = ?', userId);
  });
}
/* a top-level post with its replies and reactions (at most REPLIES_MAX replies; reactions one a member) */
function dropPost(sql: Sql, cid: number, id: number) {
  sql.run('DELETE FROM community_post_reacts WHERE post_id = ?', id);
  sql.run('DELETE FROM community_posts WHERE community_id = ? AND parent_id = ?', cid, id);
  sql.run('DELETE FROM community_posts WHERE id = ?', id);
}

/* ---------- helpers ---------- */

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const no = (status: number, c: ServerCode, p?: LineParams, more?: Record<string, unknown>) => {
  const e = errLine(c, p);
  return json(status, { error: e.msg, code: e.c, params: e.p, ...more });
};
/* one line as the chat cleans it; line breaks kept (blank runs to one, at most POST_LINES breaks, the rest joined) */
function cleanPost(v: unknown, max: number): string {
  const lines = String(v ?? '').slice(0, max * 4).replace(/\r\n?/g, '\n').split('\n').map((l) =>
    capMarks(dropInvisible(l)).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim());
  const kept: string[] = [];
  for (const l of lines) if (l || (kept.length && kept[kept.length - 1])) kept.push(l);
  while (kept.length && !kept[kept.length - 1]) kept.pop();
  return (kept.length > POST_LINES + 1 ? [...kept.slice(0, POST_LINES), kept.slice(POST_LINES).filter(Boolean).join(' ')] : kept).join('\n').trim();
}
const intOf = (v: unknown) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
/* the slur list on the text as typed and in plain letters (full-width and other forms) */
const blocked = (t: string) => blockedText(t) || blockedText(t.normalize('NFKC'));

interface CRow { id: number; mode: string; hidden: number; members: number; slow: number; name: string; tag: string }
interface MRow { role: CommunityRole; joined: number }
/* kidMark: a signed-out browser carrying the signed under-13 mark (privacy.ts tb_age), read by communities.ts */
interface PostCtx { db: Db; user: UserRow | null; ip: string; kidMark?: boolean }
interface PostPath { cid: number; post?: number; act?: 'reply' | 'replies' | 'react' | 'pin' | 'delete' | 'report' }

/* the same text from the same account again within REPEAT_MS (memory per database) */
const said = new WeakMap<Sql, Map<number, { text: string; at: number }[]>>();
function repeated(sql: Sql, userId: number, text: string, now: number, note: boolean) {
  let m = said.get(sql);
  if (!m) said.set(sql, (m = new Map()));
  const mine = (m.get(userId) ?? []).filter((x) => now - x.at < REPEAT_MS);
  const hit = mine.some((x) => x.text === text.toLowerCase());
  if (note && !hit) {
    mine.push({ text: text.toLowerCase(), at: now });
    if (m.size > 10_000) m.clear();
    m.set(userId, mine.slice(-20));
  }
  return hit;
}

/* a card's snapshot for a link, or null (not ours, missing, not public) */
function resolveCard(sql: Sql, link: string, host: string): PostCard | null {
  const p = parseCardLink(link, [host.toLowerCase(), ...OUR_HOSTS]);
  if (!p) return null;
  try {
    if (p.kind === 'map' || p.kind === 'course') {
      const m = sql.get<{ id: string; name: string; visibility?: string }>('SELECT id, name, visibility FROM maps WHERE id = ?', p.id);
      if (!m || (m.visibility && m.visibility !== 'public')) return null;
      return { kind: p.kind, id: m.id, title: m.name, map: m.id };
    }
    if (p.kind === 'replay') {
      const r = sql.get<{ id: string; map_id: string; map_name: string; score: string }>('SELECT id, map_id, map_name, score FROM replay_shares WHERE id = ?', p.id);
      return r ? { kind: 'replay', id: r.id, title: r.score ? `${r.map_name} ${r.score}` : r.map_name, map: r.map_id } : null;
    }
    const c = sql.get<{ id: string; map_id: string; map_name: string }>('SELECT id, map_id, map_name FROM home_clips WHERE id = ? AND removed = 0 AND gone = 0', p.id);
    return c ? { kind: 'clip', id: c.id, title: c.map_name, map: c.map_id } : null;
  } catch {
    return null;
  }
}
const CARD_KEEP_MS = 30_000;
const cardSeen = new WeakMap<Sql, Map<string, { at: number; c: PostCard | null }>>();
function cardNow(sql: Sql, raw: string, now: number): PostCard | undefined {
  if (!raw) return undefined;
  let c: PostCard;
  try {
    c = JSON.parse(raw) as PostCard;
  } catch {
    return undefined;
  }
  let m = cardSeen.get(sql);
  if (!m) cardSeen.set(sql, (m = new Map()));
  const key = `${c.kind}:${c.id}`;
  const hit = m.get(key);
  if (hit && now - hit.at < CARD_KEEP_MS) return hit.c ?? undefined;
  let out: PostCard | null = null;
  try {
    if (c.kind === 'map' || c.kind === 'course') {
      const r = sql.get<{ name: string }>("SELECT name FROM maps WHERE id = ? AND COALESCE(visibility, 'public') = 'public'", c.id);
      if (r) out = { kind: c.kind, id: String(c.id), title: String(r.name), map: String(c.map) };
    } else if (c.kind === 'replay') {
      const r = sql.get<{ map_name: string; score: string }>('SELECT map_name, score FROM replay_shares WHERE id = ?', c.id);
      if (r) out = { kind: 'replay', id: String(c.id), title: r.score ? `${r.map_name} ${r.score}` : String(r.map_name), map: String(c.map) };
    } else {
      const r = sql.get<{ map_name: string }>('SELECT map_name FROM home_clips WHERE id = ? AND removed = 0 AND gone = 0', c.id);
      if (r) out = { kind: 'clip', id: String(c.id), title: String(r.map_name), map: String(c.map) };
    }
  } catch {
    out = null;
  }
  if (m.size > 5000) m.clear();
  m.set(key, { at: now, c: out });
  return out ?? undefined;
}

const mayDelete = (me: MRow | undefined, authorRole: CommunityRole | undefined, own: boolean) =>
  own || (!!me && (authorRole === 'owner' ? false : mayDo(me.role, authorRole === 'officer' ? 'removeOfficer' : 'remove')));

const authorHidden = (u: Pick<UserRow, 'banned_until'>, mod: boolean) => profileHidden(u as UserRow) || (!mod && isBanned(u));

/* the rows as the reader sees them: hidden and blocked authors left out, authors' names, roles, the reader's reactions */
function shape(sql: Sql, cid: number, rows: PRow[], reader: UserRow | null, me: MRow | undefined, staff: boolean, blockedIds: Set<number>, mod: boolean) {
  const ids = [...new Set(rows.map((r) => r.user_id))];
  const users = new Map(ids.length ? chunkedAll<UserRow>(sql, ids, (q) => `SELECT * FROM users WHERE id IN ${q}`).map((u) => [u.id, u]) : []);
  const roles = new Map(ids.length ? chunkedAll<{ user_id: number; role: CommunityRole }>(sql, ids, (q) => `SELECT user_id, role FROM community_members WHERE community_id = ${Number(cid)} AND user_id IN ${q}`).map((r) => [r.user_id, r.role]) : []);
  const shown = rows.filter((r) => users.has(r.user_id) && !authorHidden(users.get(r.user_id)!, mod) && !blockedIds.has(r.user_id));
  const author = (r: PRow): PostAuthor => {
    const u = users.get(r.user_id)!;
    const a: PostAuthor = { user: u.name, name: u.display_name || u.name, level: levelForXp(u.xp), av: avatarOfRow(u), flair: u.flair === 'plus' && !isPlus(u) ? null : u.flair, role: roles.get(r.user_id) ?? null };
    if (isPlus(u)) a.plus = true;
    if (isBanned(u)) a.banned = true;
    return a;
  };
  const extra = (r: PRow) => {
    const own = !!reader && r.user_id === reader.id;
    return { ...(own ? { own: true as const } : {}), ...(staff || mayDelete(me, roles.get(r.user_id), own) ? { canDelete: true as const } : {}) };
  };
  return { shown, author, extra };
}

export function postsRoute(ctx: PostCtx, method: string, p: PostPath, b: Record<string, any>, url: URL, now: number): Response | null {
  if (!COMMUNITY_HOME_ON || postsOff(ctx.db.sql)) return null;
  const { db, user } = ctx;
  const sql = db.sql;
  const { cid } = p;
  const isGet = method === 'GET';
  if (isGet ? !(p.act === undefined || p.act === 'replies') : method !== 'POST' || p.act === 'replies') return null;
  /* a field of the wrong type: refused before any check (as api.ts bodyTypeRefusal) */
  if (!isGet) {
    const types: Record<string, FieldType> = p.act === undefined ? { text: 'string', link: 'string', news: 'boolean' }
      : p.act === 'reply' ? { text: 'string' } : p.act === 'react' ? { react: 'string' } : p.act === 'pin' ? { on: 'boolean' } : p.act === 'report' ? { reason: 'string' } : {};
    const bad = wrongField(b, types);
    if (bad !== null) return json(400, { error: bad ? `Send ${bad} as ${types[bad] === 'boolean' ? 'true or false' : 'text'}.` : 'Send a JSON object.' });
  }
  const net = networkOf(ctx.ip);
  if (isGet && (limited(`cpostr:${user?.id ?? `n${net}`}`, limit('communityPosts.cpostr.count'), limit('communityPosts.cpostr.ms')) || limited(`cpostrn:${net}`, limit('communityPosts.cpostrn.count'), limit('communityPosts.cpostrn.ms')))) return no(429, 'community.slow');
  if (!isGet) {
    if (!user) return no(401, 'community.signIn');
    if (isBanned(user)) return no(403, 'community.banned');
  }
  const c = sql.get<CRow>('SELECT id, mode, hidden, members, slow, name, tag FROM communities WHERE id = ? AND disbanded = 0', cid);
  const me = user && c ? sql.get<MRow>('SELECT role, joined FROM community_members WHERE community_id = ? AND user_id = ?', cid, user.id) : undefined;
  let staffSeen: boolean | undefined;
  const staff = () => (staffSeen ??= !!user && can(sql, user, 'moderate'));
  if (!c || (c.hidden && !me && !staff())) return no(404, 'community.notFound');
  const readable = !!me || c.mode !== 'invite' || staff();
  let blSeen: Set<number> | undefined;
  const blockedIds = () => {
    if (blSeen) return blSeen;
    blSeen = new Set<number>();
    if (!user) return blSeen;
    for (const r of sql.all<{ blocked_id: number }>('SELECT blocked_id FROM blocks WHERE user_id = ?', user.id)) blSeen.add(r.blocked_id);
    if (!officer && !staff()) for (const r of sql.all<{ user_id: number }>('SELECT user_id FROM blocks WHERE blocked_id = ?', user.id)) blSeen.add(r.user_id);
    return blSeen;
  };
  /* a post or reply this account is shown (its author not hidden and no block between them; a reply: its post too) */
  const seen = (r: PRow): boolean => {
    if (!shape(sql, cid, [r], user, me, false, blockedIds(), mod()).shown.length) return false;
    if (!r.parent_id) return true;
    const up = postOf(r.parent_id);
    return !!up && shape(sql, cid, [up], user, me, false, blockedIds(), mod()).shown.length > 0;
  };
  /* why this member can't write now (null: they can) */
  const whyNot = (): PostFeed['why'] | null => {
    if (!user || !me) return 'out';
    if (isKid(user)) return 'kid';
    if (isMuted(user)) return 'muted';
    const mu = sql.get<{ until: number }>('SELECT until FROM community_chat_mutes WHERE community_id = ? AND user_id = ?', cid, user.id);
    return mu && mu.until > now ? 'chatMuted' : null;
  };
  const refuseWhy = (w: NonNullable<PostFeed['why']>) => {
    if (w === 'out') return no(403, 'community.postMembers');
    if (w === 'kid') return no(403, 'community.kid');
    if (w === 'muted') return no(403, 'community.muted', undefined, { mutedUntil: user!.muted_until ?? 0 });
    const until = sql.get<{ until: number }>('SELECT until FROM community_chat_mutes WHERE community_id = ? AND user_id = ?', cid, user!.id)?.until ?? now;
    return no(403, 'community.chatMuted', { n: Math.max(1, Math.ceil((until - now) / 60_000)) }, { mutedUntil: until });
  };
  const officer = !!me && mayDo(me.role, 'remove');
  const mod = () => officer || staff();
  const kidOut = !me && (user ? isKid(user) : !!ctx.kidMark);
  const postOf = (id: number) => sql.get<PRow>(`SELECT ${COLS} FROM community_posts WHERE id = ? AND community_id = ?`, id, cid);
  const reactsOf = (r: PRow) => Object.fromEntries(REACTS.filter((k) => r[`r_${k}`] > 0).map((k) => [k, r[`r_${k}`]])) as CommunityPost['reacts'];

  /* ---------- the feed ---------- */
  if (isGet && p.act === undefined) {
    if (!readable) return no(403, 'community.closed');
    const canNews = officer && !whyNot();
    const why = whyNot();
    const base: PostFeed = { posts: [], canPost: !why, ...(canNews ? { canNews: true } : {}), ...(why && why !== 'out' ? { why } : !me ? { why: 'out' as const } : {}) };
    if (kidOut) return json(200, { ...base, hidden: true, canPost: false });
    const before = intOf(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
    const raw = sql.all<PRow>(`SELECT ${COLS} FROM community_posts WHERE community_id = ? AND parent_id = 0 AND id < ? ORDER BY id DESC LIMIT ?`, cid, before, POSTS_PER + 1);
    const more = raw.length > POSTS_PER;
    const page = raw.slice(0, POSTS_PER);
    const pin = before === Number.MAX_SAFE_INTEGER ? sql.get<PRow>(`SELECT ${COLS} FROM community_posts WHERE community_id = ? AND pinned > 0 LIMIT 1`, cid) : undefined;
    const all = pin ? [pin, ...page.filter((r) => r.id !== pin.id)] : page;
    const bl = blockedIds();
    const { shown, author, extra } = shape(sql, cid, all, user, me, staff(), bl, mod());
    const ids = shown.map((r) => r.id);
    const under = shown.filter((r) => r.replies > 0).map((r) => r.id);
    const by = under.length ? chunkedAll<{ parent_id: number; user_id: number; n: number }>(sql, under, (q) => `SELECT parent_id, user_id, COUNT(*) n FROM community_posts WHERE community_id = ${Number(cid)} AND parent_id > 0 AND parent_id IN ${q} GROUP BY parent_id, user_id`) : [];
    const writers = [...new Set(by.map((x) => x.user_id))];
    const okWriter = new Set(writers.length ? chunkedAll<UserRow>(sql, writers, (q) => `SELECT id, age_band, delete_at, banned_until FROM users WHERE id IN ${q}`).filter((u) => !authorHidden(u, mod()) && !bl.has(u.id)).map((u) => u.id) : []);
    const replyCount = new Map<number, number>();
    for (const x of by) if (okWriter.has(x.user_id)) replyCount.set(x.parent_id, (replyCount.get(x.parent_id) ?? 0) + x.n);
    const mine = new Map(user && ids.length ? chunkedAll<{ post_id: number; react: string }>(sql, ids, (q) => `SELECT post_id, react FROM community_post_reacts WHERE user_id = ${Number(user.id)} AND post_id IN ${q}`).map((r) => [r.post_id, r.react]) : []);
    const out = (r: PRow): CommunityPost => {
      const card = cardNow(sql, r.card, now);
      const m = mine.get(r.id);
      return {
        id: r.id, at: r.at, text: r.body, by: author(r), replies: replyCount.get(r.id) ?? 0, reacts: reactsOf(r),
        ...(card ? { card } : {}), ...(r.news ? { news: true as const } : {}), ...(r.pinned ? { pinned: true as const } : {}), ...(isReact(m) ? { mine: m } : {}), ...extra(r),
      };
    };
    const feed: PostFeed = { ...base, posts: shown.filter((r) => !pin || r.id !== pin.id).map(out) };
    const pinShown = pin && shown.find((r) => r.id === pin.id);
    if (pinShown) feed.pinned = out(pinShown);
    if (more) feed.next = page[page.length - 1].id;
    return json(200, feed);
  }

  /* ---------- a post's replies ---------- */
  if (isGet && p.act === 'replies') {
    if (!readable) return no(403, 'community.closed');
    if (kidOut) return json(200, { replies: [] } satisfies ReplyPage);
    const parent = postOf(p.post!);
    if (!parent || parent.parent_id) return no(404, 'community.postGone');
    const bl = blockedIds();
    if (!shape(sql, cid, [parent], user, me, false, bl, mod()).shown.length) return no(404, 'community.postGone');
    const after = intOf(url.searchParams.get('after'));
    const raw = sql.all<PRow>(`SELECT ${COLS} FROM community_posts WHERE community_id = ? AND parent_id = ? AND id > ? ORDER BY id LIMIT ?`, cid, parent.id, after, REPLIES_PER + 1);
    const more = raw.length > REPLIES_PER;
    const page = raw.slice(0, REPLIES_PER);
    const { shown, author, extra } = shape(sql, cid, page, user, me, staff(), bl, mod());
    const out: ReplyPage = { replies: shown.map((r): PostReply => ({ id: r.id, at: r.at, text: r.body, by: author(r), ...extra(r) })) };
    if (more) out.next = page[page.length - 1].id;
    return json(200, out);
  }

  /* ---------- a post or a reply ---------- */
  if (p.act === undefined || p.act === 'reply') {
    const why = whyNot();
    if (why) return refuseWhy(why);
    const reply = p.act === 'reply';
    const max = reply ? REPLY_MAX : POST_MAX;
    const text = cleanPost(b.text, max);
    if (!text) return no(400, 'community.chatEmpty');
    if (text.length > max) return no(400, 'community.chatLong', { max });
    if (blocked(text)) return no(400, 'community.postWord');
    if (hasLink(linkPlain(text)) || ipLink(linkPlain(text))) return no(400, 'community.postLink');
    let parent: PRow | undefined;
    if (reply) {
      parent = postOf(p.post!);
      /* (a post this member is not shown, its author hidden or a block between them: as if it were not there) */
      if (!parent || parent.parent_id || !seen(parent)) return no(404, 'community.postGone');
      if (parent.replies >= REPLIES_MAX) return no(400, 'community.repliesFull', { max: REPLIES_MAX });
    }
    let card: PostCard | null = null;
    const link = typeof b.link === 'string' ? b.link.trim() : '';
    if (!reply && link) {
      card = resolveCard(sql, link, url.host);
      if (!card) return no(400, 'community.postCard');
    }
    const news = !reply && b.news === true;
    if (news && !officer) return no(403, 'community.role');
    if (repeated(sql, user!.id, text, now, false)) return no(400, 'community.chatSame');
    /* slow mode (the chat's step, never under its floor by size) spaces posts too */
    const slow = slowOf(c.slow, c.members);
    const gap = reply ? REPLY_GAP_MS : Math.max(POST_GAP_MS, slow * 1000);
    if (limited(`${reply ? 'creply' : 'cpost'}:${user!.id}`, limit('communityPosts.key.count'), gap)) return no(429, 'community.postWait', { n: Math.ceil(gap / 1000) });
    const k = reply ? 'creply' : 'cpost';
    const fresh = !officer && now - me!.joined < NEW_MEMBER_MS;
    const wins: [string, number, number][] = [[`${k}h:${user!.id}`, reply ? REPLIES_PER_HOUR : POSTS_PER_HOUR, HOUR]];
    if (fresh) wins.push([`${k}hn:${user!.id}`, reply ? NEW_REPLIES_PER_HOUR : NEW_POSTS_PER_HOUR, HOUR], [`${k}cn:${cid}`, reply ? COMMUNITY_NEW_REPLIES_PER_HOUR : COMMUNITY_NEW_POSTS_PER_HOUR, HOUR]);
    if (!officer) wins.push([`${k}c:${cid}`, reply ? COMMUNITY_REPLIES_PER_HOUR : COMMUNITY_POSTS_PER_HOUR, HOUR]);
    const full = limitedAll(wins);
    if (full) return full.i === 0 || (full.i === 1 && fresh) ? no(429, 'community.slow') : no(429, 'community.postBusy');
    let id = 0;
    try {
      atomic(sql, () => {
        if (parent && !sql.run('UPDATE community_posts SET replies = replies + 1 WHERE id = ? AND replies < ?', parent.id, REPLIES_MAX).changes) throw new Error('full');
        id = sql.run(
          'INSERT INTO community_posts (id, community_id, user_id, parent_id, body, card, news, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          nextId(sql, 'community_posts'), cid, user!.id, parent?.id ?? 0, text, card ? JSON.stringify(card) : '', news ? 1 : 0, now,
        ).lastId;
      });
    } catch (e) {
      if ((e as Error)?.message === 'full') return no(400, 'community.repliesFull', { max: REPLIES_MAX });
      throw e;
    }
    repeated(sql, user!.id, text, now, true);
    /* (the words are the officer's own: target is the author, so their account's deletion takes the text out of the log) */
    if (news) officerLog(sql, cid, user!.id, 'post news', { target: user!.id, ref: id, detail: text }, now);
    return json(200, { ok: true, id });
  }

  /* ---------- acting on one post ---------- */
  const post = postOf(p.post!);
  const gone = () => no(404, 'community.postGone');

  if (p.act === 'react') {
    if (!me) return no(403, 'community.postMembers');
    if (!post || !seen(post)) return gone();
    if (post.parent_id) return no(400, 'community.bad');
    const want = b.react === '' || b.react === undefined || b.react === null ? null : isReact(b.react) ? b.react : undefined;
    if (want === undefined) return no(400, 'community.bad');
    if (limited(`creact:${user!.id}`, REACTS_PER_MIN, limit('communityPosts.creact.ms'))) return no(429, 'community.slow');
    const had = sql.get<{ react: string }>('SELECT react FROM community_post_reacts WHERE post_id = ? AND user_id = ?', post.id, user!.id)?.react;
    const next: React | null = want === null || want === had ? null : want;
    atomic(sql, () => {
      if (isReact(had)) sql.run(`UPDATE community_posts SET r_${had} = MAX(0, r_${had} - 1) WHERE id = ?`, post.id);
      if (next) {
        sql.run('INSERT INTO community_post_reacts (post_id, user_id, community_id, react) VALUES (?, ?, ?, ?) ON CONFLICT(post_id, user_id) DO UPDATE SET react = excluded.react', post.id, user!.id, cid, next);
        sql.run(`UPDATE community_posts SET r_${next} = r_${next} + 1 WHERE id = ?`, post.id);
      } else sql.run('DELETE FROM community_post_reacts WHERE post_id = ? AND user_id = ?', post.id, user!.id);
    });
    return json(200, { ok: true, reacts: reactsOf(postOf(post.id)!), ...(next ? { mine: next } : {}) });
  }

  if (p.act === 'pin') {
    if (!officer) return no(403, 'community.role');
    if (limited(`cact:${user!.id}`, limit('communityPosts.cact.count'), limit('communityPosts.cact.ms'))) return no(429, 'community.slow');
    if (!post || !seen(post)) return gone();
    if (post.parent_id) return no(400, 'community.bad');
    atomic(sql, () => {
      sql.run('UPDATE community_posts SET pinned = 0 WHERE community_id = ? AND pinned > 0', cid);
      if (b.on !== false) sql.run('UPDATE community_posts SET pinned = ? WHERE id = ?', now, post.id);
    });
    officerLog(sql, cid, user!.id, b.on !== false ? 'post pin' : 'post unpin', { target: post.user_id, ref: post.id, detail: post.body }, now);
    return json(200, { ok: true });
  }

  if (p.act === 'delete') {
    if (limited(`cact:${user!.id}`, limit('communityPosts.cact.count.2'), limit('communityPosts.cact.ms.2'))) return no(429, 'community.slow');
    /* its author always finds their own; whoever moderates here finds every post (a hidden author's too, to take it
       down); anyone else only a post they are shown */
    if (!post || (post.user_id !== user!.id && !mod() && (!readable || kidOut || !seen(post)))) return gone();
    const own = post.user_id === user!.id;
    const authorRole = own ? me?.role : sql.get<{ role: CommunityRole }>('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?', cid, post.user_id)?.role;
    const asMember = mayDelete(me, authorRole, own);
    if (!asMember && !staff()) return no(403, 'community.role');
    atomic(sql, () => {
      if (post.parent_id) {
        sql.run('DELETE FROM community_posts WHERE id = ?', post.id);
        sql.run('UPDATE community_posts SET replies = MAX(0, replies - 1) WHERE id = ?', post.parent_id);
      } else dropPost(sql, cid, post.id);
    });
    if (asMember && !own) officerLog(sql, cid, user!.id, post.parent_id ? 'reply delete' : 'post delete', { target: post.user_id, ref: post.id, detail: post.body }, now);
    if (!asMember) {
      const author = sql.get<{ name: string }>('SELECT name FROM users WHERE id = ?', post.user_id)?.name ?? '';
      /* the staff log is append-only: its line names the post by number; the author and the words are kept beside it
         (communityPostKept.ts), where the author's account deletion can reach them */
      keepPost(sql, { post: post.id, community: cid, user: post.user_id, author, body: post.body }, now);
      logStaff(sql, user!, STAFF_POST_DELETE, { kind: 'community', name: `${c.name} [${c.tag}]`, ref: cid }, { detail: keptRef(post.id) }, 'mod');
    }
    return json(200, { ok: true });
  }

  /* report: a post or reply this account can read, not its own */
  if (!post || !readable || kidOut || !seen(post)) return gone();
  const author = sql.get<UserRow>('SELECT * FROM users WHERE id = ?', post.user_id);
  if (!author || profileHidden(author)) return no(404, 'community.postGone');
  if (post.user_id === user!.id) return no(400, 'community.reportMine');
  if (limited(`report:${user!.id}`, limit('communityPosts.report.count'), HOUR)) return no(429, 'community.slow');
  sql.run(
    "INSERT OR IGNORE INTO message_reports (message_id, reporter_id, reporter, sender_id, sender, body, sent, reason, at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'cpost')",
    cpostReportId(post.id), user!.id, user!.name, post.user_id, author.name, post.body, post.at, cleanPost(b.reason, 200).slice(0, 200), now,
  );
  return json(200, { ok: true });
}
