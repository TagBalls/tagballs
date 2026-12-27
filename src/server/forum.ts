import { FORUM_NEW_THREADS_PER_HOUR, FORUM_PACE, FORUM_THREADS_PER_HOUR } from './pace';
import { limit } from './limits';
import type { Sql } from './db';
import { nextId } from './ids';
import { IN_JSON, jsonList } from './sqlChunks';
import { tokenFrom } from './auth';
import { OWN_ORIGINS, originRefusal } from './originCheck';
import { sessionTag } from './who';
import { cleanKey, cleanReason, isNewAccount, paceRefusal, posterRefusal, textRefusal, type Poster } from './postRules';
import { cleanPostText, postLine } from '../shared/postText';
import { mdPlain } from '../shared/forumMarkdown';
import { pageOf, parsePage } from '../shared/paging';
import { BANNED_MSG } from '../shared/social';
import { Sections, sectionIdFor, sectionOf, sectionsSchema, seedSections, type SectionRow } from './forumSections';
import { ForumImages, IMAGES_OFF, notHere } from './forumImages';
import { sqlImageStore, type ForumImageStore } from './forumImageStore';
import { FORUM_IMG_MAX_BYTES, forumImgUrl } from '../shared/forumImages';
import { FORUM_IMAGES_LIVE } from '../shared/forumImagesLive';
import { SEARCH_PER, SEARCH_PER_MINUTE, backfillStep, dropPost, indexPost, searchPosts, searchSchema } from './forumSearch';
import { FORUM_EDIT_MS, FORUM_MSG, FORUM_POSTS_PER, FORUM_POST_ACTS, FORUM_POST_LINES, FORUM_POST_MAX, FORUM_SYSTEM_ID, FORUM_THREADS_PER, FORUM_THREAD_ACTS, FORUM_TITLE_MAX, FORUM_TITLE_MIN, FORUM_VISIT_GAP_MS, SECTION_ACTS, type ForumAuthor, type ForumFeatured, type ForumSort, type ForumPost, type ForumPostAct, type ForumSectionPage, type ForumSectionRow, type ForumThreadAct, type ForumThreadPage, type SectionAct, type ForumSearchPage, type ForumThreadRow } from '../shared/forums';

/* ---------- what World tells the forum ---------- */

/* the account asking, as World knows it now (forumHome.ts forumWhoOf) */
export interface ForumWho {
  id: number;
  name: string;
  displayName: string | null;
  flair: string | null;
  staff?: 'admin' | 'mod';
  created: number;
  mutedUntil: number;
  bannedUntil: number;
  kid: boolean;
  mod: boolean;
  admin: boolean;
  /* accounts they blocked or ignore */
  hide: number[];
  /* their ball (shared/avatars.ts avatarOf), kept with their name so their posts show it; none for under-13 accounts */
  av?: string;
}
export type WhoAnswer = { who: ForumWho } | { banned: true } | { none: true };

/* a report for World's reports queue (World adds the names) */
export interface ForumReport { reporterId: number; postId: number; senderId: number; body: string; sent: number; reason: string; at: number }
/* a line for World's staff log */
export interface ForumLog { actorId: number; action: string; targetId: number | null; detail: string; reason: string }

interface ForumHome {
  /* the session in this cookie header; throws when World can't answer (the forum then shows nothing) */
  who(cookie: string): Promise<WhoAnswer>;
  report(r: ForumReport): Promise<boolean>;
  log(e: ForumLog): Promise<boolean>;
  /* bell notices for a new post (World checks each person's blocks, setting and age); best effort */
  notify?(n: ForumNotify): Promise<boolean>;
  /* the origins cookie writes may come from (originCheck.ts originsFrom); default the site's names */
  origins?: readonly string[];
  /* notices for a thread or post people can no longer open, taken back (tried again until World answers) */
  unnotify?(u: ForumUnnotify): Promise<boolean>;
}
/* a new post's notices: who wrote it, where, and who hears about it and why (World makes the bell rows: forumHome.ts) */
export interface ForumNotify {
  actorId: number;
  threadId: number;
  title: string;
  postId: number;
  snippet: string;
  to: { uid: number; why: 'mention' | 'reply' | 'follow' }[];
  /* a post in a hidden thread: only staff may hear of it (World checks each recipient again) */
  staffOnly?: true;
  /* when the post was made (World drops it for a thread or post taken back at or after this: ForumUnnotify.at) */
  at: number;
}
/* notices already sent that someone may no longer open: the thread's (or only those pointing at one post), dropped from
   bells; staffKeep: staff may still open it (hidden, not deleted), so theirs stay */
export interface ForumUnnotify {
  threadId: number;
  postId?: number;
  staffKeep: boolean;
  /* when it was taken out of sight (World keeps a short tombstone, so a notice still on its way is dropped too) */
  at: number;
}
/* most people one post notifies */
const NOTIFY_MAX = 200;
/* abuse limits on notices: @ mentions that count in one post, and bell notices one writer causes an hour (beyond: the
   post goes up, the extra notices don't); a new account (under a day) reaches only a thread's followers */
const MENTIONS_MAX = 5;
const NOTICES_PER_HOUR = limit('forum.NOTICES_PER_HOUR');

/* a deleted account's id in the forum's rows (erase): shown as "Deleted account" */
const FORUM_GONE_ID = -1;

/* ---------- storage ---------- */

function forumSchema(sql: Sql) {
  /* the authors as World last described them (refreshed on each of their requests): the forum has no users table */
  sql.exec('CREATE TABLE IF NOT EXISTS forum_people (user_id INTEGER PRIMARY KEY, name TEXT NOT NULL, display_name TEXT, flair TEXT, staff TEXT, at INTEGER NOT NULL)');
  /* each person's shown posts and the Thanks those posts got (ForumCore bump/recountPerson): kept as counters, never
     counted per page; a post counts while it and its thread are shown (not hidden, deleted or erased) */
  for (const col of ['post_count INTEGER NOT NULL DEFAULT 0', 'thanks_count INTEGER NOT NULL DEFAULT 0', 'av TEXT']) {
    try {
      sql.exec(`ALTER TABLE forum_people ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  /* state: '' shown, 'hidden' by staff, 'deleted' (staff, or its starter while nobody else had posted). pinned: when (ms). */
  sql.exec(`CREATE TABLE IF NOT EXISTS forum_threads (id INTEGER PRIMARY KEY, section TEXT NOT NULL, user_id INTEGER NOT NULL, title TEXT NOT NULL, at INTEGER NOT NULL,
    last_at INTEGER NOT NULL, last_user_id INTEGER NOT NULL, replies INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT '')`);
  /* (forum_threads_list, _new and _thanked of the first versions: replaced by covering ones below) */
  for (const old of ['forum_threads_list', 'forum_threads_new', 'forum_threads_thanked']) sql.exec(`DROP INDEX IF EXISTS ${old}`);
  sql.exec('CREATE INDEX IF NOT EXISTS forum_threads_user ON forum_threads(user_id)');
  /* thanks: the Thanks on its shown posts (Most thanked), kept with recount */
  try {
    sql.exec('ALTER TABLE forum_threads ADD COLUMN thanks INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  /* a section's list in each order (Latest, Newest, Most thanked), pinned first: covering, so a page and the threads
     before it are read from the index alone (and the blocked-author filter with them), then 25 rows by id */
  sql.exec('CREATE INDEX IF NOT EXISTS forum_threads_latest ON forum_threads(section, state, pinned, last_at, id, user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS forum_threads_newest ON forum_threads(section, state, pinned, at, id, user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS forum_threads_most ON forum_threads(section, state, pinned, thanks, last_at, id, user_id)');
  /* the forum home's counts per section, from the index alone */
  sql.exec('CREATE INDEX IF NOT EXISTS forum_threads_home ON forum_threads(state, section, last_at, replies, user_id, last_user_id)');
  /* state: '' shown, 'deleted' by its author, 'hidden' or 'removed' by staff, 'erased' with its account */
  sql.exec(`CREATE TABLE IF NOT EXISTS forum_posts (id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL,
    edited INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT '', thanks INTEGER NOT NULL DEFAULT 0, idem TEXT)`);
  sql.exec('CREATE INDEX IF NOT EXISTS forum_posts_thread ON forum_posts(thread_id, id)');
  sql.exec('CREATE INDEX IF NOT EXISTS forum_posts_user ON forum_posts(user_id, at)');
  sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS forum_posts_idem ON forum_posts(user_id, idem) WHERE idem IS NOT NULL');
  try {
    sql.exec('ALTER TABLE forum_posts ADD COLUMN real_id INTEGER');
  } catch {
    /* already there */
  }
  sql.exec('CREATE INDEX IF NOT EXISTS forum_posts_real ON forum_posts(real_id) WHERE real_id IS NOT NULL');
  /* reply_to: the post this one answers (in the same thread), shown above it as "replying to <name>" */
  try {
    sql.exec('ALTER TABLE forum_posts ADD COLUMN reply_to INTEGER');
  } catch {
    /* already there */
  }
  sql.exec('CREATE TABLE IF NOT EXISTS forum_thanks (post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (post_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS forum_thanks_user ON forum_thanks(user_id)');
  /* "new since your last visit": per section, the mark before this visit (prev) and this visit (last) */
  sql.exec('CREATE TABLE IF NOT EXISTS forum_visits (user_id INTEGER NOT NULL, section TEXT NOT NULL, prev INTEGER NOT NULL, last INTEGER NOT NULL, PRIMARY KEY (user_id, section))');
  sql.exec('CREATE TABLE IF NOT EXISTS forum_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  searchSchema(sql);
  /* following a thread: its new posts ring your bell (on: 1); you follow threads you start or post in, unless you
     turned it off (on: 0 stays, so posting again doesn't turn it back on) */
  sql.exec('CREATE TABLE IF NOT EXISTS forum_follows (user_id INTEGER NOT NULL, thread_id INTEGER NOT NULL, on_ INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (user_id, thread_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS forum_follows_thread ON forum_follows(thread_id, on_)');
  sectionsSchema(sql);
}

const WELCOME_TITLE = 'Welcome to the TagBalls forums';
const WELCOME_TEXT = [
  'Welcome. This is the place to talk about TagBalls, share feedback, ask for help and request maps. For quick chat and voice, Discord is still the place: https://discord.gg/Dhgz5UpYzz',
  '',
  'The site’s rules apply here too (Terms: https://tagballs.example/terms):',
  '- No harassment, hate, threats, sexual content, spam, or sharing someone’s personal information.',
  '- No cheating, bots you control in public games, or exploiting bugs on purpose.',
  '- Nothing illegal.',
  '',
  'Use Report on a post that breaks them. Moderators can remove content, lock threads, and mute or ban accounts that break these rules.',
  '',
  'What you post stays yours. Deleting your account deletes your posts (Privacy: https://tagballs.example/privacy).',
].join('\n');

function seedWelcome(sql: Sql, now = Date.now()) {
  if (sql.get("SELECT 1 FROM forum_meta WHERE key = 'welcome'")) return;
  const tid = sql.run(
    "INSERT INTO forum_threads (id, section, user_id, title, at, last_at, last_user_id, pinned, locked) VALUES (?, 'announcements', ?, ?, ?, ?, ?, ?, 1)",
    nextId(sql, 'forum_threads'), FORUM_SYSTEM_ID, WELCOME_TITLE, now, now, FORUM_SYSTEM_ID, now,
  ).lastId;
  sql.run('INSERT INTO forum_posts (id, thread_id, user_id, body, at) VALUES (?, ?, ?, ?, ?)', nextId(sql, 'forum_posts'), tid, FORUM_SYSTEM_ID, WELCOME_TEXT, now);
  sql.run("INSERT INTO forum_meta (key, value) VALUES ('welcome', ?)", String(tid));
}

/* ---------- rows ---------- */

interface ThreadRow { id: number; section: string; user_id: number; title: string; at: number; last_at: number; last_user_id: number; replies: number; pinned: number; locked: number; state: string; thanks?: number }
/* a section's list orders (after pinned threads) */
const SORT_SQL: Record<ForumSort, string> = { latest: 't.last_at DESC', newest: 't.at DESC', thanked: 't.thanks DESC, t.last_at DESC' };
/* the forum home's numbers, kept until a thread changes (ForumCore.dirty) */
interface HomeSnap { by: Map<string, { threads: number; posts: number; last: number; lastBy: number; hiddenThreads: number }> }
interface PostRow { id: number; thread_id: number; user_id: number; body: string; at: number; edited: number; state: string; thanks: number; real_id?: number | null; reply_to?: number | null }
type Fail = { status: number; error: string };
const isFail = (v: unknown): v is Fail => !!v && typeof v === 'object' && 'error' in v && 'status' in v;

const SYSTEM: ForumAuthor = { name: 'TagBalls', displayName: 'TagBalls', flair: null, staff: 'admin', system: true };

export class ForumCore {
  private people = new Map<number, ForumAuthor | null>();
  private whoCache = new Map<string, { a: WhoAnswer; at: number }>();
  /* the kept answers by account, so World can drop one account's at once (forget: ban, sign-out, deletion) */
  private whoKeys = new Map<number, Set<string>>();
  /* in-memory backstops on top of the table's own counts (on this core's clock, so tests can run it) */
  private hits = new Map<string, { n: number; reset: number }>();
  private limited(key: string, max: number, ms: number) {
    const now = this.clock();
    if (this.hits.size > 5000) for (const [k, h] of this.hits) if (h.reset < now) this.hits.delete(k);
    const h = this.hits.get(key);
    if (!h || h.reset < now) {
      this.hits.set(key, { n: 1, reset: now + ms });
      return false;
    }
    return ++h.n > max;
  }

  readonly sections: Sections;
  /* images in posts (forumImages.ts; off: shared/forumImagesLive.ts) */
  readonly images: ForumImages;
  private moveLogDue = true;
  private ftsDone = false;
  /* the forum home's numbers per section, built once and kept until a thread changes (dirty): the home and the lists'
     page counts read it instead of counting every thread (speed work: 50,000 threads cost 55 ms a home, now one read) */
  private snap: HomeSnap | null = null;
  /* bell notices each writer caused this hour (NOTICES_PER_HOUR) */
  private noticeUse = new Map<number, { n: number; reset: number }>();
  dirty() {
    this.snap = null;
  }
  /* the common changes, a new thread or a reply in a shown thread, move the kept numbers instead of dropping them (a
     rebuild reads every thread: 55 to 90 ms at 50,000) */
  private touchSnap(section: string, threads: number, posts: number, at: number, by: number) {
    const s = this.snap;
    if (!s) return;
    const e = s.by.get(section) ?? { threads: 0, posts: 0, last: 0, lastBy: 0, hiddenThreads: 0 };
    e.threads += threads;
    e.posts += posts;
    if (at >= e.last) {
      e.last = at;
      e.lastBy = by;
    }
    s.by.set(section, e);
  }
  private homeSnap(): HomeSnap {
    if (this.snap) return this.snap;
    const rows = this.sql.all<{ section: string; threads: number; posts: number; last: number; lastBy: number; hiddenThreads: number }>(
      `SELECT section, SUM(state = '') threads, SUM(CASE WHEN state = '' THEN replies + 1 ELSE 0 END) posts, MAX(CASE WHEN state = '' THEN last_at ELSE 0 END) last,
         SUM(state = 'hidden') hiddenThreads FROM forum_threads WHERE state IN ('', 'hidden') GROUP BY section`,
    );
    const by = new Map(rows.map((r) => [r.section, { ...r, lastBy: 0 }]));
    /* who was last in each section (for "new": someone else's activity) */
    for (const r of this.sql.all<{ section: string; lastBy: number }>("SELECT section, last_user_id lastBy, MAX(last_at) FROM forum_threads WHERE state = '' GROUP BY section")) {
      const b = by.get(r.section);
      if (b) b.lastBy = r.lastBy;
    }
    return (this.snap = { by });
  }

  constructor(readonly sql: Sql, private home: ForumHome, private clock: () => number = Date.now, store?: ForumImageStore) {
    forumSchema(sql);
    /* take-backs World hasn't confirmed yet (sendUntold) */
    sql.exec('CREATE TABLE IF NOT EXISTS forum_untold (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    queueMicrotask(() => void this.sendUntold());
    this.images = new ForumImages(sql, store ?? sqlImageStore(sql));
    seedWelcome(sql, clock());
    seedSections(sql);
    this.sections = new Sections(sql);
    /* each thread's Thanks, once (forum_meta thread-thanks-v1) */
    if (!sql.get("SELECT 1 FROM forum_meta WHERE key = 'thread-thanks-v1'")) {
      sql.run("UPDATE forum_threads SET thanks = (SELECT COALESCE(SUM(p.thanks), 0) FROM forum_posts p WHERE p.thread_id = forum_threads.id AND p.state = '')");
      sql.run("INSERT OR IGNORE INTO forum_meta (key, value) VALUES ('thread-thanks-v1', '1')");
    }
    /* the counters' first fill, once (forum_meta counts-v1) */
    if (!sql.get("SELECT 1 FROM forum_meta WHERE key = 'counts-v1'")) {
      this.recountPeople();
      sql.run("INSERT OR IGNORE INTO forum_meta (key, value) VALUES ('counts-v1', '1')");
    }
  }

  /* ---------- who ---------- */

  /* reads may use World's answer from the last 30 s; writes always ask again */
  private async whoOf(token: string, cookie: string, fresh: boolean): Promise<WhoAnswer> {
    const key = await sessionTag(token);
    const now = this.clock();
    const kept = this.whoCache.get(key);
    if (!fresh && kept && now - kept.at < 30_000) return kept.a;
    const a = await this.home.who(cookie);
    if (this.whoCache.size > 5000) {
      this.whoCache.clear();
      this.whoKeys.clear();
    }
    this.whoCache.set(key, { a, at: now });
    if ('who' in a) {
      const keys = this.whoKeys.get(a.who.id) ?? new Set<string>();
      keys.add(key);
      this.whoKeys.set(a.who.id, keys);
    }
    return a;
  }

  /* World: this account was banned, signed out or is being deleted: its kept answers go (the next read asks again) */
  forget(uid: number): number {
    const keys = this.whoKeys.get(uid);
    this.whoKeys.delete(uid);
    for (const k of keys ?? []) this.whoCache.delete(k);
    return keys?.size ?? 0;
  }

  /* the author cache: what World said about them on their latest request */
  private touch(w: ForumWho) {
    const row = this.sql.get<{ name: string; display_name: string | null; flair: string | null; staff: string | null; av: string | null }>('SELECT name, display_name, flair, staff, av FROM forum_people WHERE user_id = ?', w.id);
    const staff = w.staff ?? null;
    const av = w.av ?? null;
    if (row && row.name === w.name && row.display_name === w.displayName && row.flair === w.flair && row.staff === staff && row.av === av) return;
    this.sql.run(
      'INSERT INTO forum_people (user_id, name, display_name, flair, staff, av, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, display_name = excluded.display_name, flair = excluded.flair, staff = excluded.staff, av = excluded.av, at = excluded.at',
      w.id, w.name, w.displayName, w.flair, staff, av, this.clock(),
    );
    this.people.delete(w.id);
  }

  authorOf(id: number): ForumAuthor | null {
    if (id === FORUM_SYSTEM_ID) return SYSTEM;
    if (this.people.has(id)) return this.people.get(id)!;
    /* the ball comes with the name from the same row (no read per author; the page's authors are kept here) */
    const r = this.sql.get<{ name: string; display_name: string | null; flair: string | null; staff: string | null; av: string | null }>('SELECT name, display_name, flair, staff, av FROM forum_people WHERE user_id = ?', id);
    const a: ForumAuthor | null = r ? { name: r.name, displayName: r.display_name, flair: r.flair, ...(r.staff === 'admin' || r.staff === 'mod' ? { staff: r.staff } : {}), ...(r.av ? { av: r.av } : {}) } : null;
    if (this.people.size > 5000) this.people.clear();
    this.people.set(id, a);
    return a;
  }
  /* an author staff can act on: anyone for an admin; for a moderator, not staff and not the site */
  private actsOn(w: ForumWho, authorId: number) {
    if (w.admin || authorId === w.id) return true;
    if (authorId === FORUM_SYSTEM_ID) return false;
    return !this.authorOf(authorId)?.staff;
  }

  private poster = (w: ForumWho): Poster => ({ id: w.id, created: w.created, mutedUntil: w.mutedUntil, bannedUntil: w.bannedUntil, kid: w.kid, staff: w.mod });

  /* ---------- reading ---------- */

  private thread = (id: number) => this.sql.get<ThreadRow>('SELECT * FROM forum_threads WHERE id = ?', id);
  private post = (id: number) => this.sql.get<PostRow>('SELECT * FROM forum_posts WHERE id = ?', id);
  private firstPostId = (tid: number) => this.sql.get<{ id: number }>('SELECT MIN(id) id FROM forum_posts WHERE thread_id = ?', tid)?.id ?? 0;
  /* a thread this account may open: shown, or hidden for staff */
  private visible = (t: ThreadRow | undefined, w: ForumWho): t is ThreadRow => !!t && !!this.sections.get(t.section) && (t.state === '' || (t.state === 'hidden' && w.mod));

  /* the forum home: parents in order with their subforums; counts and last activity, a parent's with its subforums' */
  homePage(w: ForumWho): { sections: ForumSectionRow[]; staff?: true } {
    const hide = JSON.stringify(w.hide);
    let by: Map<string, { threads: number; posts: number; last: number }>;
    let latestOther: Map<string, number>;
    if (!w.hide.length) {
      /* most people: the kept numbers; "new" when the section's latest activity is someone else's */
      const snap = this.homeSnap();
      by = snap.by;
      latestOther = new Map([...snap.by].map(([k, v]) => [k, v.lastBy === w.id ? 0 : v.last]));
    } else {
      /* someone with blocks: the kept numbers less the blocked people's own threads (their index), and "new" asked
         again only where the latest activity is theirs or this viewer's */
      const snap = this.homeSnap();
      const minus = new Map(this.sql.all<{ section: string; n: number; p: number }>(
        "SELECT section, COUNT(*) n, SUM(replies + 1) p FROM forum_threads WHERE user_id IN (SELECT value FROM json_each(?)) AND state = '' GROUP BY section", hide,
      ).map((r) => [r.section, r]));
      by = new Map([...snap.by].map(([k, v]) => [k, { ...v, threads: v.threads - (minus.get(k)?.n ?? 0), posts: v.posts - (minus.get(k)?.p ?? 0) }]));
      const hid = new Set(w.hide);
      latestOther = new Map([...snap.by].map(([k, v]) => {
        if (v.lastBy !== w.id && !hid.has(v.lastBy)) return [k, v.last];
        const r = this.sql.get<{ last: number | null }>(
          `SELECT MAX(last_at) last FROM forum_threads WHERE section = ? AND state = '' AND last_user_id != ? AND last_user_id NOT IN (SELECT value FROM json_each(?)) AND user_id NOT IN (SELECT value FROM json_each(?))`,
          k, w.id, hide, hide,
        );
        return [k, r?.last ?? 0];
      }));
    }
    const seen = new Map(this.sql.all<{ section: string; last: number }>('SELECT section, last FROM forum_visits WHERE user_id = ?', w.id).map((r) => [r.section, r.last]));
    const one = (id: string): ForumSectionRow => {
      const s = this.sections.get(id)!;
      const r = by.get(id);
      const fresh = (latestOther.get(id) ?? 0) > (seen.get(id) ?? 0);
      return { ...sectionOf(s), threads: r?.threads ?? 0, posts: r?.posts ?? 0, lastAt: r?.last ?? 0, ...(fresh ? { fresh } : {}) };
    };
    return {
      sections: this.sections.tree().map(({ parent, children }) => {
        const p = one(parent.id);
        const kids = children.map((c) => one(c.id));
        return {
          ...p, threads: p.threads + kids.reduce((n, k) => n + k.threads, 0), posts: p.posts + kids.reduce((n, k) => n + k.posts, 0),
          lastAt: Math.max(p.lastAt, ...kids.map((k) => k.lastAt)), ...(p.fresh || kids.some((k) => k.fresh) ? { fresh: true } : {}), children: kids,
        };
      }),
      ...(w.mod ? { staff: true as const } : {}),
    };
  }

  /* the mark "new" counts from, for a visit now (a first visit: now, so nothing is new yet) */
  private static since = (v: { prev: number; last: number } | undefined, now: number) => (!v ? now : now - v.last > FORUM_VISIT_GAP_MS ? v.last : v.prev);
  /* the visit mark: a new one when the last visit was a while ago; answers the mark "new" counts from. peek: the same
     answer with nothing written (Featured's reads), so the section's New on the index stays until it is opened */
  private visit(w: ForumWho, section: string, now: number, peek = false): number {
    const v = this.sql.get<{ prev: number; last: number }>('SELECT prev, last FROM forum_visits WHERE user_id = ? AND section = ?', w.id, section);
    if (peek) return ForumCore.since(v, now);
    if (!v) {
      this.sql.run('INSERT INTO forum_visits (user_id, section, prev, last) VALUES (?, ?, ?, ?)', w.id, section, now, now);
      /* a first visit: nothing is "new" yet (everything is) */
      return now;
    }
    const prev = ForumCore.since(v, now);
    this.sql.run('UPDATE forum_visits SET prev = ?, last = ? WHERE user_id = ? AND section = ?', prev, now, w.id, section);
    return prev;
  }

  private row(t: ThreadRow, w: ForumWho, since = Infinity): ForumThreadRow {
    const hid = (id: number) => w.hide.includes(id);
    return {
      id: t.id, section: t.section, title: t.title, author: hid(t.user_id) ? null : this.authorOf(t.user_id), ...(hid(t.user_id) ? { authorHidden: true } : {}),
      at: t.at, replies: t.replies, lastAt: t.last_at, lastBy: hid(t.last_user_id) ? null : this.authorOf(t.last_user_id), thanks: t.thanks ?? 0,
      ...(t.pinned ? { pinned: true } : {}), ...(t.locked ? { locked: true } : {}), ...(t.state === 'hidden' ? { hidden: true } : {}),
      ...(t.last_at > since && t.last_user_id !== w.id && !hid(t.last_user_id) ? { fresh: true } : {}),
    };
  }

  sectionPage(w: ForumWho, section: string, page: number, qIn: string, now = this.clock(), sortIn = 'latest', peek = false): ForumSectionPage | Fail {
    const sort: ForumSort = sortIn === 'newest' || sortIn === 'thanked' ? sortIn : 'latest';
    const row = this.sections.get(section);
    if (!row) return { status: 404, error: 'No such section.' };
    const s = sectionOf(row);
    const parent = row.parent ? this.sections.get(row.parent) : undefined;
    const q = qIn.replace(/\s+/g, ' ').trim().slice(0, 60);
    const since = this.visit(w, section, now, peek);
    const esc = q.replace(/[\\%_]/g, (c) => `\\${c}`);
    const where = `t.section = ? AND t.state ${w.mod ? "IN ('', 'hidden')" : "= ''"} AND t.user_id NOT IN (SELECT value FROM json_each(?))${q ? " AND t.title LIKE ? ESCAPE '\\'" : ''}`;
    const args: unknown[] = [section, JSON.stringify(w.hide), ...(q ? [`%${esc}%`] : [])];
    /* the page count: the kept numbers unless searching or someone has blocks (then counted for them) */
    const kept = !q && !w.hide.length ? this.homeSnap().by.get(section) : undefined;
    const total = kept ? kept.threads + (w.mod ? kept.hiddenThreads : 0) : !q && !w.hide.length ? 0 : this.sql.get<{ n: number }>(`SELECT COUNT(*) n FROM forum_threads t WHERE ${where}`, ...args)?.n ?? 0;
    const info = pageOf(total, page, FORUM_THREADS_PER);
    /* the page's ids from the order's covering index, then those rows (pinned holds 0 or when it was pinned, so
       "pinned first" is the index's own order) */
    const order = `t.pinned DESC, ${SORT_SQL[sort]}, t.id DESC`;
    const rows = this.sql.all<ThreadRow>(
      `SELECT t.* FROM forum_threads t WHERE t.id IN (SELECT t.id FROM forum_threads t WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?) ORDER BY ${order}`,
      ...args, info.per, info.from,
    );
    const who = posterRefusal(this.poster(w), now);
    const why = who?.error ?? (s.archived ? 'This section is archived.' : s.staffOnly && !w.mod ? FORUM_MSG.staffOnly : undefined);
    return {
      ...info, section: s, parentSection: parent ? { id: parent.id, name: parent.name } : null, children: this.sections.childrenOf(row.id).map((c) => ({ id: c.id, name: c.name })),
      q, sort, threads: rows.map((t) => this.row(t, w, since)), canStart: !why, ...(why ? { why } : {}), ...(w.mod ? { staff: true } : {}),
    };
  }

  /* the index's Featured in one read, never a visit: every shown section's pinned threads (FEAT_PINNED) and latest
     threads (FEAT_LATEST) from the latest index (pinned = 0, then last_at: a seek and a few rows each), then the
     FEAT_LATEST newest of those overall (exact: no thread outside is newer) and the pinned ones of staff-only sections.
     The section read's rules: shown threads only (hidden ones not even for staff), archived sections left out (the
     home's tree), blocked and ignored people's threads left out, their names off the rows. */
  static readonly FEAT_LATEST = 8;
  static readonly FEAT_PINNED = 2;
  featured(w: ForumWho, now = this.clock()): ForumFeatured {
    const hide = JSON.stringify(w.hide);
    const seen = new Map(this.sql.all<{ section: string; prev: number; last: number }>('SELECT section, prev, last FROM forum_visits WHERE user_id = ?', w.id).map((r) => [r.section, r]));
    const where = "t.section = ? AND t.state = '' AND t.user_id NOT IN (SELECT value FROM json_each(?))";
    const latest: { t: ThreadRow; s: SectionRow }[] = [], pinned: { t: ThreadRow; s: SectionRow }[] = [];
    for (const s of this.sections.tree().flatMap(({ parent, children }) => [parent, ...children])) {
      for (const t of this.sql.all<ThreadRow>(`SELECT t.* FROM forum_threads t WHERE ${where} AND t.pinned = 0 ORDER BY t.last_at DESC, t.id DESC LIMIT ?`, s.id, hide, ForumCore.FEAT_LATEST)) latest.push({ t, s });
      if (s.staff_only) for (const t of this.sql.all<ThreadRow>(`SELECT t.* FROM forum_threads t WHERE ${where} AND t.pinned > 0 ORDER BY t.pinned DESC, t.id DESC LIMIT ?`, s.id, hide, ForumCore.FEAT_PINNED)) pinned.push({ t, s });
    }
    latest.sort((a, b) => b.t.last_at - a.t.last_at || b.t.id - a.t.id);
    const rowOf = ({ t, s }: { t: ThreadRow; s: SectionRow }) => ({ ...this.row(t, w, ForumCore.since(seen.get(s.id), now)), sectionName: s.name, ...(s.staff_only ? { staffOnly: true as const } : {}) });
    return { threads: [...pinned, ...latest.slice(0, ForumCore.FEAT_LATEST)].map(rowOf) };
  }

  threadPage(w: ForumWho, id: number, page: number, now = this.clock()): ForumThreadPage | Fail {
    const t = this.thread(id);
    if (!this.visible(t, w)) return { status: 404, error: 'No such thread.' };
    const total = this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM forum_posts WHERE thread_id = ?', id)?.n ?? 0;
    const info = pageOf(total, page, FORUM_POSTS_PER);
    /* the page's ids from the (thread_id, id) index alone, then those 20 rows */
    const rows = this.sql.all<PostRow>('SELECT * FROM forum_posts WHERE id IN (SELECT id FROM forum_posts WHERE thread_id = ? ORDER BY id LIMIT ? OFFSET ?) ORDER BY id', id, info.per, info.from);
    const hide = new Set(w.hide);
    const first = this.firstPostId(id);
    const mine = new Set(rows.length ? this.sql.all<{ post_id: number }>(`SELECT post_id FROM forum_thanks WHERE user_id = ? AND post_id IN ${IN_JSON}`, w.id, jsonList(rows.map((r) => r.id))).map((r) => r.post_id) : []);
    /* each author's numbers, one read for the page (the counters, never counted here); none for TagBalls */
    const ids = [...new Set(rows.map((r) => r.user_id).filter((u) => u > 0 && !hide.has(u)))];
    const nums = new Map(ids.length ? this.sql.all<{ user_id: number; post_count: number; thanks_count: number }>(`SELECT user_id, post_count, thanks_count FROM forum_people WHERE user_id IN ${IN_JSON}`, jsonList(ids)).map((r) => [r.user_id, r]) : []);
    const withNums = (a: ForumAuthor | null, uid: number): ForumAuthor | null => {
      const n = nums.get(uid);
      return a && n && !a.system ? { ...a, posts: n.post_count, thanks: n.thanks_count } : a;
    };
    /* the posts these answer (one read for the page): who and a few words, unless gone or from someone you blocked */
    const parentIds = [...new Set(rows.map((r) => r.reply_to).filter((x): x is number => !!x))];
    const parents = new Map(parentIds.length ? this.sql.all<PostRow>(`SELECT id, user_id, body, state FROM forum_posts WHERE thread_id = ? AND id IN ${IN_JSON}`, id, jsonList(parentIds)).map((r) => [r.id, r]) : []);
    const replyOf = (pid: number | null | undefined): ForumPost['replyTo'] => {
      if (!pid) return undefined;
      const p = parents.get(pid);
      if (!p || p.state === 'deleted' || p.state === 'erased' || p.state === 'removed' || (p.state === 'hidden' && !w.mod)) return { id: pid, name: null, snippet: '', gone: true };
      if (hide.has(p.user_id)) return { id: pid, name: null, snippet: '', hidden: true };
      const a = this.authorOf(p.user_id);
      return { id: pid, name: a ? a.displayName || a.name : 'Deleted account', snippet: mdPlain(p.body, 90) };
    };
    const imgs = this.images.ofPosts(rows.map((r) => r.id));
    const posts: ForumPost[] = rows.map((r) => {
      const gone = r.state === 'deleted' || r.state === 'erased' ? 'deleted' : r.state === 'removed' || (r.state === 'hidden' && !w.mod) ? 'removed' : hide.has(r.user_id) ? 'blocked' : undefined;
      /* posted as TagBalls (asSite): its real author is "mine" (no Thanks from them); any admin may edit or delete it */
      const site = r.user_id === FORUM_SYSTEM_ID;
      const own = !gone && (r.user_id === w.id || (site && r.real_id === w.id));
      const manage = !gone && site && w.admin;
      const by = manage && r.real_id ? this.authorOf(r.real_id) : null;
      return {
        id: r.id, at: r.at, ...(r.edited ? { edited: r.edited } : {}),
        text: gone ? null : r.body, author: gone ? null : withNums(this.authorOf(r.user_id), r.user_id), ...(gone ? { gone } : {}),
        thanks: gone ? 0 : r.thanks, ...(mine.has(r.id) && !gone ? { thanked: true } : {}),
        ...(own ? { mine: true, ...(!site && now - r.at < FORUM_EDIT_MS && (!t.locked || w.mod) ? { editUntil: r.at + FORUM_EDIT_MS } : {}) } : {}),
        ...(manage ? { manage: true } : {}), ...(by ? { postedBy: by.displayName || by.name } : {}),
        ...(r.state === 'hidden' && w.mod ? { hidden: true } : {}),
        ...(r.id === first ? { first: true } : {}),
        ...(r.reply_to && !gone ? { replyTo: replyOf(r.reply_to) } : {}),
        ...(!gone && imgs.has(r.id) ? { images: imgs.get(r.id) } : {}),
      };
    });
    const who = posterRefusal(this.poster(w), now);
    const why = who?.error ?? (t.locked && !w.mod ? FORUM_MSG.locked : undefined);
    const sec = this.sections.get(t.section)!;
    const par = sec.parent ? this.sections.get(sec.parent) : undefined;
    const following = !!this.sql.get('SELECT 1 FROM forum_follows WHERE user_id = ? AND thread_id = ? AND on_ = 1', w.id, id);
    const participants = this.participants(id).filter((p) => !hide.has(p.user_id) && p.user_id !== w.id).map((p) => p.name);
    return { ...info, following, participants, thread: { ...this.row(t, w), sectionName: sec.name, ...(sec.staff_only ? { sectionStaffOnly: true } : {}), parentSection: par ? { id: par.id, name: par.name } : null }, posts, canReply: !why, ...(why ? { why } : {}), ...(w.mod ? { staff: true } : {}) };
  }

  /* search across the forums (forumSearch.ts): a section with its subforums, and an author, may narrow it */
  search(w: ForumWho, qIn: string, section: string, author: string, page: number): ForumSearchPage {
    const q = qIn.replace(/\s+/g, ' ').trim().slice(0, 100);
    const sec = section ? this.sections.get(section) : undefined;
    /* (always a list of sections that exist: a thread left in a removed one isn't shown anywhere) */
    const sections = sec ? [sec.id, ...this.sections.all().filter((c) => c.parent === sec.id).map((c) => c.id)] : this.sections.all().map((c) => c.id);
    const who = author.trim() ? this.sql.get<{ user_id: number }>('SELECT user_id FROM forum_people WHERE name = ? COLLATE NOCASE', author.trim().slice(0, 20)) : undefined;
    const base = { q, section: sec ? sec.id : '', author: author.trim().slice(0, 20) };
    if (!q || (author.trim() && !who)) return { ...pageOf(0, 1, SEARCH_PER), ...base, results: [] };
    const { rows, total } = searchPosts(this.sql, { q, sections, author: who?.user_id ?? null, hide: w.hide, staff: w.mod, page });
    const info = pageOf(total, page, SEARCH_PER);
    return {
      ...info, ...base,
      results: rows.map((r) => ({
        post: r.post, thread: r.thread, title: r.title, sectionName: this.sections.get(r.section)?.name ?? '', author: this.authorOf(r.user_id), at: r.at, snippet: r.snippet, ...(r.first ? { first: true } : {}),
      })),
    };
  }

  /* the thread and page a post is on (links from the staff reports page) */
  where(w: ForumWho, postId: number): { thread: number; page: number } | Fail {
    const p = this.post(postId);
    const t = p ? this.thread(p.thread_id) : undefined;
    if (!p || !this.visible(t, w)) return { status: 404, error: 'That post is gone.' };
    const before = this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM forum_posts WHERE thread_id = ? AND id < ?', p.thread_id, p.id)?.n ?? 0;
    return { thread: p.thread_id, page: Math.floor(before / FORUM_POSTS_PER) + 1 };
  }

  /* ---------- writing ---------- */

  /* replies and last activity, counted again from the posts */
  recount(tid: number) {
    this.dirty();
    const first = this.firstPostId(tid);
    const live = this.sql.get<{ n: number }>("SELECT COUNT(*) n FROM forum_posts WHERE thread_id = ? AND id != ? AND state = ''", tid, first)?.n ?? 0;
    const last = this.sql.get<{ at: number; user_id: number }>("SELECT at, user_id FROM forum_posts WHERE thread_id = ? AND state = '' ORDER BY id DESC LIMIT 1", tid);
    if (last) this.sql.run('UPDATE forum_threads SET replies = ?, last_at = ?, last_user_id = ? WHERE id = ?', live, last.at, last.user_id, tid);
    else this.sql.run('UPDATE forum_threads SET replies = ? WHERE id = ?', live, tid);
    this.recountThanks(tid);
  }
  /* a thread's Thanks: the sum on its shown posts */
  recountThanks(tid: number) {
    this.sql.run("UPDATE forum_threads SET thanks = (SELECT COALESCE(SUM(thanks), 0) FROM forum_posts WHERE thread_id = ? AND state = '') WHERE id = ?", tid, tid);
  }

  /* ---------- per-person counters (forum_people.post_count, thanks_count) ---------- */

  /* a change to one person's numbers, in the same write as the change itself (no row: nothing, e.g. TagBalls) */
  private bump(uid: number, posts: number, thanks: number) {
    if (uid > 0 && (posts || thanks)) this.sql.run('UPDATE forum_people SET post_count = MAX(0, post_count + ?), thanks_count = MAX(0, thanks_count + ?) WHERE user_id = ?', posts, thanks, uid);
  }
  private static COUNTED = "p.state = '' AND t.state = ''";
  /* one person's numbers counted again from the posts (the rare changes: a delete, staff hiding, a thread hidden) */
  recountPerson(uid: number) {
    if (uid <= 0) return;
    this.sql.run(
      `UPDATE forum_people SET post_count = (SELECT COUNT(*) FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id WHERE p.user_id = ? AND ${ForumCore.COUNTED}),
       thanks_count = (SELECT COALESCE(SUM(p.thanks), 0) FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id WHERE p.user_id = ? AND ${ForumCore.COUNTED}) WHERE user_id = ?`,
      uid, uid, uid,
    );
  }
  /* everyone's, for repair (POST /__internal/recount) and the first fill */
  recountPeople() {
    this.sql.run(
      `UPDATE forum_people SET post_count = (SELECT COUNT(*) FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id WHERE p.user_id = forum_people.user_id AND ${ForumCore.COUNTED}),
       thanks_count = (SELECT COALESCE(SUM(p.thanks), 0) FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id WHERE p.user_id = forum_people.user_id AND ${ForumCore.COUNTED})`,
    );
  }
  private recountThreadPeople(tid: number) {
    for (const r of this.sql.all<{ user_id: number }>('SELECT DISTINCT user_id FROM forum_posts WHERE thread_id = ? AND user_id > 0', tid)) this.recountPerson(r.user_id);
  }
  /* a person's numbers (the profile asks through World; 0 for nobody) */
  statsOf(uid: number): { posts: number; thanks: number } {
    const r = this.sql.get<{ post_count: number; thanks_count: number }>('SELECT post_count, thanks_count FROM forum_people WHERE user_id = ?', uid);
    return { posts: r?.post_count ?? 0, thanks: r?.thanks_count ?? 0 };
  }

  private pace(w: ForumWho, now: number, thread: boolean): Fail | null {
    const p = this.poster(w);
    /* (posts as TagBalls count for the admin who wrote them) */
    const last = this.sql.get<{ at: number | null }>('SELECT MAX(at) at FROM forum_posts WHERE user_id = ? OR real_id = ?', w.id, w.id)?.at ?? 0;
    const inHour = this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM forum_posts WHERE (user_id = ? OR real_id = ?) AND at > ?', w.id, w.id, now - 3_600_000)?.n ?? 0;
    const slow = paceRefusal(p, last, inHour, FORUM_PACE, now);
    if (slow) return slow;
    if (thread && !w.mod) {
      const threads = this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM forum_threads WHERE user_id = ? AND at > ?', w.id, now - 3_600_000)?.n ?? 0;
      const cap = isNewAccount(p, now) ? FORUM_NEW_THREADS_PER_HOUR : FORUM_THREADS_PER_HOUR;
      if (threads >= cap) return { status: 429, error: cap === 1 ? 'New accounts can start one thread an hour.' : `Up to ${cap} new threads an hour.` };
    }
    return null;
  }

  private keyed(w: ForumWho, key: string | null) {
    return key ? this.sql.get<{ id: number; thread_id: number }>('SELECT id, thread_id FROM forum_posts WHERE (user_id = ? OR real_id = ?) AND idem = ?', w.id, w.id, key) : undefined;
  }

  private asSite = (w: ForumWho, b: { as?: unknown }) => b.as === 'tagballs' && w.admin;
  /* the staff log line for a post as TagBalls, before it's written (no log, no post) */
  private loggedAsSite(w: ForumWho, what: string) {
    return this.logged(w, 'forum post as tagballs', null, what, '');
  }

  async startThread(w: ForumWho, section: string, b: { title?: unknown; text?: unknown; key?: unknown; as?: unknown; repliesOff?: unknown }, now = this.clock()): Promise<{ id: number } | Fail> {
    const row = this.sections.get(section);
    if (!row) return { status: 404, error: 'No such section.' };
    const s = sectionOf(row);
    if (s.archived) return { status: 403, error: 'This section is archived.' };
    const key = cleanKey(b.key);
    const had = this.keyed(w, key);
    if (had) return { id: had.thread_id };
    if (s.staffOnly && !w.mod) return { status: 403, error: FORUM_MSG.staffOnly };
    const title = cleanPostText(b.title, 1);
    const text = cleanPostText(b.text, FORUM_POST_LINES, true);
    const p = this.poster(w);
    const who = posterRefusal(p, now);
    if (who) return who;
    if (title.length < FORUM_TITLE_MIN) return { status: 400, error: 'Give it a title.' };
    if (title.length > FORUM_TITLE_MAX) return { status: 400, error: `Titles are up to ${FORUM_TITLE_MAX} characters.` };
    const bad = textRefusal(p, title, FORUM_TITLE_MAX, now) ?? textRefusal(p, text, FORUM_POST_MAX, now) ?? this.images.check(w.id, text, null);
    if (bad) return bad;
    const slow = this.pace(w, now, true);
    if (slow) return slow;
    const site = this.asSite(w, b);
    if (site) {
      const no = await this.loggedAsSite(w, `new thread in ${s.name}: “${postLine(title, 80)}”`);
      if (no) return no;
      const again = this.keyed(w, key);
      if (again) return { id: again.thread_id };
    }
    const by = site ? FORUM_SYSTEM_ID : w.id;
    /* replies: the section's default (Announcements: off); staff choose either way when posting */
    const off = w.mod && typeof b.repliesOff === 'boolean' ? b.repliesOff : !!s.repliesOff;
    const tid = this.sql.run(
      'INSERT INTO forum_threads (id, section, user_id, title, at, last_at, last_user_id, locked) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', nextId(this.sql, 'forum_threads'), section, by, title, now, now, by, off ? 1 : 0,
    ).lastId;
    const opId = this.sql.run('INSERT INTO forum_posts (id, thread_id, user_id, body, at, idem, real_id) VALUES (?, ?, ?, ?, ?, ?, ?)', nextId(this.sql, 'forum_posts'), tid, by, text, now, key, site ? w.id : null).lastId;
    indexPost(this.sql, opId, text, title);
    this.images.attach(opId, text);
    this.bump(by, 1, 0);
    this.touchSnap(section, 1, 1, now, by);
    if (!site) this.sql.run('INSERT OR IGNORE INTO forum_follows (user_id, thread_id) VALUES (?, ?)', w.id, tid);
    return { id: tid };
  }

  async reply(w: ForumWho, tid: number, b: { text?: unknown; key?: unknown; as?: unknown; replyTo?: unknown }, now = this.clock()): Promise<{ id: number; page: number } | Fail> {
    let t = this.thread(tid);
    if (!this.visible(t, w)) return { status: 404, error: 'No such thread.' };
    const key = cleanKey(b.key);
    const had = this.keyed(w, key);
    if (had) return { id: had.id, page: (this.where(w, had.id) as { page: number }).page ?? 1 };
    if (t.locked && !w.mod) return { status: 403, error: FORUM_MSG.locked };
    const text = cleanPostText(b.text, FORUM_POST_LINES, true);
    const bad = textRefusal(this.poster(w), text, FORUM_POST_MAX, now) ?? this.images.check(w.id, text, null);
    if (bad) return bad;
    /* replying to a post: one shown in this thread (a hidden one only for staff) */
    let replyTo: number | null = null;
    if (b.replyTo !== undefined && b.replyTo !== null) {
      const to = this.post(Number(b.replyTo));
      if (!to || to.thread_id !== tid || !(to.state === '' || (to.state === 'hidden' && w.mod)) || w.hide.includes(to.user_id)) return { status: 404, error: 'That post is gone.' };
      replyTo = to.id;
    }
    const slow = this.pace(w, now, false);
    if (slow) return slow;
    const site = this.asSite(w, b);
    if (site) {
      const no = await this.loggedAsSite(w, `reply in “${postLine(t.title, 60)}”: “${postLine(text)}”`);
      if (no) return no;
      /* (the thread may have gone while World logged it) */
      t = this.thread(tid);
      if (!this.visible(t, w)) return { status: 409, error: 'It changed meanwhile. Look again.' };
      const again = this.keyed(w, key);
      if (again) return { id: again.id, page: (this.where(w, again.id) as { page: number }).page ?? 1 };
    }
    const id = this.sql.run('INSERT INTO forum_posts (id, thread_id, user_id, body, at, idem, real_id, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', nextId(this.sql, 'forum_posts'), tid, site ? FORUM_SYSTEM_ID : w.id, text, now, key, site ? w.id : null, replyTo).lastId;
    indexPost(this.sql, id, text);
    this.images.attach(id, text);
    if (!site && t.state === '') this.bump(w.id, 1, 0);
    if (!site) this.sql.run('INSERT OR IGNORE INTO forum_follows (user_id, thread_id) VALUES (?, ?)', w.id, tid);
    /* one more shown reply, the latest: kept without counting the thread again (a 50,000-post thread took 19 ms) */
    this.sql.run('UPDATE forum_threads SET replies = replies + 1, last_at = ?, last_user_id = ? WHERE id = ?', now, site ? FORUM_SYSTEM_ID : w.id, tid);
    if (t.state === '') this.touchSnap(t.section, 0, 1, now, site ? FORUM_SYSTEM_ID : w.id);
    this.tellOf(w, t, id, text, replyTo, site);
    const where = this.where(w, id);
    return { id, page: isFail(where) ? 1 : where.page };
  }

  edit(w: ForumWho, id: number, b: { text?: unknown; title?: unknown }, now = this.clock()): { ok: true } | Fail {
    const p = this.post(id);
    const t = p ? this.thread(p.thread_id) : undefined;
    /* yours (10 minutes), or TagBalls' for any admin (any time: the site's own words) */
    const site = !!p && p.user_id === FORUM_SYSTEM_ID && w.admin;
    if (!p || !this.visible(t, w) || (p.user_id !== w.id && !site) || p.state !== '') return { status: 404, error: 'No such post.' };
    if (!site && now - p.at >= FORUM_EDIT_MS) return { status: 403, error: 'Posts can be edited for 10 minutes.' };
    if (t.locked && !w.mod) return { status: 403, error: FORUM_MSG.locked };
    const poster = this.poster(w);
    const text = cleanPostText(b.text, FORUM_POST_LINES, true);
    const bad = textRefusal(poster, text, FORUM_POST_MAX, now) ?? this.images.check(w.id, text, id);
    if (bad) return bad;
    let title: string | null = null;
    if (b.title !== undefined && p.id === this.firstPostId(t.id)) {
      title = cleanPostText(b.title, 1);
      if (title.length < FORUM_TITLE_MIN) return { status: 400, error: 'Give it a title.' };
      const tb = textRefusal(poster, title, FORUM_TITLE_MAX, now);
      if (tb) return tb;
    }
    this.sql.run('UPDATE forum_posts SET body = ?, edited = ? WHERE id = ?', text, now, id);
    if (title !== null) this.sql.run('UPDATE forum_threads SET title = ? WHERE id = ?', title, t.id);
    indexPost(this.sql, id, text, p.id === this.firstPostId(t.id) ? title ?? t.title : '');
    this.images.attach(id, text);
    return { ok: true };
  }

  /* its author: the words go. The opening post of a thread nobody else has posted in takes the thread with it. */
  async remove(w: ForumWho, id: number): Promise<{ ok: true; thread: 'kept' | 'gone' } | Fail> {
    let p = this.post(id);
    const site = !!p && p.user_id === FORUM_SYSTEM_ID && w.admin;
    if (!p || (p.user_id !== w.id && !site) || p.state === 'deleted' || p.state === 'removed' || p.state === 'erased') return { status: 404, error: 'No such post.' };
    /* TagBalls' words: any admin may take them down, in the staff log */
    if (site) {
      const no = await this.logged(w, 'forum delete tagballs post', null, `“${postLine(p.body)}”`, '');
      if (no) return no;
      p = this.post(id);
      if (!p || p.state !== '' && p.state !== 'hidden') return { status: 409, error: 'It changed meanwhile. Look again.' };
    }
    const t = this.thread(p.thread_id);
    if (!t) return { status: 404, error: 'No such post.' };
    this.sql.run("UPDATE forum_posts SET state = 'deleted', body = '', idem = NULL WHERE id = ?", id);
    this.untell({ threadId: t.id, postId: id, staffKeep: false });
    dropPost(this.sql, id);
    this.images.dropPosts([id]);
    this.dropThanks(id);
    const others = this.sql.get("SELECT 1 FROM forum_posts WHERE thread_id = ? AND user_id != ? AND state != 'erased' LIMIT 1", t.id, p.user_id);
    if (p.id === this.firstPostId(t.id) && !others) {
      this.sql.run("UPDATE forum_threads SET state = 'deleted', pinned = 0 WHERE id = ?", t.id);
      this.untell({ threadId: t.id, staffKeep: false });
      this.images.dropThread(t.id);
      this.dirty();
      this.recountPerson(p.user_id);
      return { ok: true, thread: 'gone' };
    }
    this.recount(t.id);
    /* (a deleted post takes its count and its Thanks off the author's numbers) */
    this.recountPerson(p.user_id);
    return { ok: true, thread: 'kept' };
  }

  /* ---------- bell notices ---------- */

  /* a new reply: the people it mentions (@name, among the thread's posters only), the author of the post it answers,
     and the thread's followers, each once (the strongest reason wins), never the writer; World does the rest */
  private tellOf(w: ForumWho, t: ThreadRow, postId: number, text: string, replyTo: number | null, site: boolean) {
    if (!this.home.notify) return;
    /* only to people who can open the post: a thread in a removed section or deleted, nobody; hidden, staff alone */
    if (!this.sections.get(t.section) || (t.state !== '' && t.state !== 'hidden')) return;
    const staffOnly = t.state === 'hidden';
    const by = site ? FORUM_SYSTEM_ID : w.id;
    const to = new Map<number, 'mention' | 'reply' | 'follow'>();
    const names = [...new Set([...text.matchAll(/(?:^|[\s(])@([A-Za-z0-9_.-]{2,16})/g)].map((m) => m[1].toLowerCase()))].slice(0, MENTIONS_MAX);
    if (names.length) {
      for (const p of this.participants(t.id)) if (names.includes(p.name.toLowerCase())) to.set(p.user_id, 'mention');
    }
    if (replyTo) {
      const parent = this.post(replyTo);
      if (parent && parent.user_id > 0 && !to.has(parent.user_id)) to.set(parent.user_id, 'reply');
    }
    for (const r of this.sql.all<{ user_id: number }>('SELECT user_id FROM forum_follows WHERE thread_id = ? AND on_ = 1 LIMIT ?', t.id, NOTIFY_MAX)) if (!to.has(r.user_id)) to.set(r.user_id, 'follow');
    to.delete(w.id);
    to.delete(by);
    if (staffOnly) for (const uid of [...to.keys()]) if (!this.authorOf(uid)?.staff) to.delete(uid);
    /* a new account: only the thread's followers (no mentions or replies to people who didn't ask) */
    if (!site && isNewAccount(this.poster(w), this.clock())) for (const [uid, why] of to) if (why !== 'follow') to.delete(uid);
    /* each writer's notices an hour (the site's own aren't capped) */
    if (!site) {
      const now = this.clock();
      const used = this.noticeUse.get(w.id);
      const n = used && used.reset > now ? used.n : 0;
      const room = Math.max(0, NOTICES_PER_HOUR - n);
      if (room < to.size) for (const uid of [...to.keys()].slice(room)) to.delete(uid);
      if (this.noticeUse.size > 5000) for (const [k, v] of this.noticeUse) if (v.reset <= now) this.noticeUse.delete(k);
      this.noticeUse.set(w.id, { n: n + to.size, reset: used && used.reset > now ? used.reset : now + 3_600_000 });
    }
    if (!to.size) return;
    const n: ForumNotify = { actorId: by, threadId: t.id, title: t.title, postId, snippet: mdPlain(text, 80), to: [...to].slice(0, NOTIFY_MAX).map(([uid, why]) => ({ uid, why })), ...(staffOnly ? { staffOnly: true as const } : {}), at: this.clock() };
    void this.home.notify(n).catch(() => false);
  }

  /* Notices for something people can no longer open, taken back. Each is written to forum_untold first and deleted once
     World answers, so a refusal survives the object restarting or a redeploy; sent in order, on each request (at most
     every 10 s while World refuses) and when the object starts. */
  private untoldMaybe = true;
  private untoldNext = 0;
  private sendingUntold: Promise<void> | null = null;
  private untell(u: Omit<ForumUnnotify, 'at'>) {
    if (!this.home.unnotify) return;
    this.sql.run('INSERT INTO forum_untold (data) VALUES (?)', JSON.stringify({ ...u, at: this.clock() }));
    this.untoldMaybe = true;
    this.untoldNext = 0;
    void this.sendUntold();
  }
  sendUntold(): Promise<void> {
    if (!this.home.unnotify || !this.untoldMaybe || this.clock() < this.untoldNext) return Promise.resolve();
    if (this.sendingUntold) return this.sendingUntold;
    const run = (async () => {
      const rows = this.sql.all<{ id: number; data: string }>('SELECT id, data FROM forum_untold ORDER BY id LIMIT 50');
      if (!rows.length) {
        this.untoldMaybe = false;
        return;
      }
      for (const r of rows) {
        let u: ForumUnnotify | null = null;
        try {
          u = JSON.parse(r.data) as ForumUnnotify;
        } catch {
          /* unreadable: dropped */
        }
        if (u && !(await this.home.unnotify!(u).catch(() => false))) {
          this.untoldNext = this.clock() + 10_000;
          return;
        }
        this.sql.run('DELETE FROM forum_untold WHERE id = ?', r.id);
      }
    })();
    const p = run.finally(() => {
      if (this.sendingUntold === p) this.sendingUntold = null;
    });
    this.sendingUntold = p;
    return p;
  }

  /* the thread's posters (account names for @ autocomplete and mentions), at most 50 */
  participants(tid: number): { user_id: number; name: string }[] {
    return this.sql.all<{ user_id: number; name: string }>(
      'SELECT p.user_id, pe.name FROM (SELECT DISTINCT user_id FROM forum_posts WHERE thread_id = ? AND user_id > 0 LIMIT 50) p JOIN forum_people pe ON pe.user_id = p.user_id', tid,
    );
  }

  /* Following on or off for a thread */
  follow(w: ForumWho, tid: number, on: boolean): { following: boolean } | Fail {
    if (!this.visible(this.thread(tid), w)) return { status: 404, error: 'No such thread.' };
    this.sql.run('INSERT INTO forum_follows (user_id, thread_id, on_) VALUES (?, ?, ?) ON CONFLICT(user_id, thread_id) DO UPDATE SET on_ = excluded.on_', w.id, tid, on ? 1 : 0);
    return { following: on };
  }

  private dropThanks(postId: number) {
    this.sql.run('DELETE FROM forum_thanks WHERE post_id = ?', postId);
    this.sql.run('UPDATE forum_posts SET thanks = 0 WHERE id = ?', postId);
  }

  thanks(w: ForumWho, id: number, on: boolean, now = this.clock()): { thanks: number; thanked: boolean } | Fail {
    const p = this.post(id);
    const t = p ? this.thread(p.thread_id) : undefined;
    if (!p || !this.visible(t, w) || p.state !== '') return { status: 404, error: 'No such post.' };
    if (p.user_id === w.id || p.real_id === w.id) return { status: 400, error: 'That’s your post.' };
    if (w.hide.includes(p.user_id)) return { status: 404, error: 'No such post.' };
    const changed = on
      ? this.sql.run('INSERT OR IGNORE INTO forum_thanks (post_id, user_id, at) VALUES (?, ?, ?)', id, w.id, now).changes
      : this.sql.run('DELETE FROM forum_thanks WHERE post_id = ? AND user_id = ?', id, w.id).changes;
    /* the author's Thanks received (only while the post counts: a hidden thread's post doesn't) */
    if (changed && t.state === '') this.bump(p.user_id, 0, on ? 1 : -1);
    if (changed) this.sql.run('UPDATE forum_threads SET thanks = MAX(0, thanks + ?) WHERE id = ?', on ? 1 : -1, t.id);
    const n = this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM forum_thanks WHERE post_id = ?', id)?.n ?? 0;
    this.sql.run('UPDATE forum_posts SET thanks = ? WHERE id = ?', n, id);
    return { thanks: n, thanked: on };
  }

  async report(w: ForumWho, id: number, reasonIn: unknown, now = this.clock()): Promise<{ ok: true } | Fail> {
    const p = this.post(id);
    const t = p ? this.thread(p.thread_id) : undefined;
    if (!p || !this.visible(t, w) || (p.state !== '' && p.state !== 'hidden')) return { status: 404, error: 'No such post.' };
    if (p.user_id === w.id) return { status: 400, error: 'That’s your post.' };
    if (p.user_id === FORUM_SYSTEM_ID) return { status: 400, error: 'That’s the site’s post.' };
    /* a thread's opening post carries its title, so staff see what the thread is */
    const body = p.id === this.firstPostId(t.id) ? `${t.title}\n${p.body}` : p.body;
    const ok = await this.home.report({ reporterId: w.id, postId: p.id, senderId: p.user_id, body, sent: p.at, reason: cleanReason(reasonIn), at: now }).catch(() => false);
    return ok ? { ok: true } : { status: 503, error: 'Couldn’t send the report. Try again.' };
  }

  /* ---------- images (forumImages.ts) ---------- */

  /* an upload: who may (a day-old account that may post), how many (FORUM_IMG_PER_DAY a day, 1.5 s apart), the
     file read only up to its cap */
  async uploadImage(w: ForumWho, req: Request, now = this.clock()): Promise<{ id: string; w: number; h: number } | Fail> {
    if (!FORUM_IMAGES_LIVE) return { status: 403, error: IMAGES_OFF };
    const p = this.poster(w);
    const who = posterRefusal(p, now);
    if (who) return who;
    if (!w.mod && isNewAccount(p, now)) return { status: 403, error: 'New accounts can add images after a day.' };
    /* (an image type only: a page elsewhere can't send one without asking first, so no form can post a file here) */
    if (!/^image\/(webp|jpeg)$/.test((req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase())) return { status: 415, error: 'Use a WebP or JPEG image.' };
    if (this.limited(`img-gap:${w.id}`, limit('forum.img-gap.count'), limit('forum.img-gap.ms'))) return { status: 429, error: 'Slow down a little.' };
    /* the day's use and room for the file, taken before the first await (a slow body can't slip past either) */
    const no = this.images.start(w.id, now);
    if (no) return no;
    try {
      const file = await readCapped(req, FORUM_IMG_MAX_BYTES);
      if (!file) return { status: 413, error: `Images are ${FORUM_IMG_MAX_BYTES / 1000} KB at most.` };
      return await this.images.save(w.id, file, now);
    } finally {
      this.images.done();
    }
  }

  /* may this person see this post (and so its images): shown, in a thread they may see, not from someone they blocked */
  private canSeePost(w: ForumWho, postId: number) {
    const p = this.post(postId);
    const t = p ? this.thread(p.thread_id) : undefined;
    return !!p && this.visible(t, w) && (p.state === '' || (p.state === 'hidden' && w.mod)) && !w.hide.includes(p.user_id);
  }

  /* the file: to its uploader, or to someone who may see its post (anyone else: as if it didn't exist) */
  async imageFile(w: ForumWho, id: string, head: boolean): Promise<Response> {
    const r = this.images.row(id);
    if (!r || (r.user_id !== w.id && !(r.post_id !== null && this.canSeePost(w, r.post_id)))) return notHere();
    return this.images.response(r, head);
  }

  /* a report on the image goes to staff as a report on its post, the image's address first */
  async reportImage(w: ForumWho, id: string, reasonIn: unknown, now = this.clock()): Promise<{ ok: true } | Fail> {
    const r = this.images.row(id);
    if (!r || r.state !== '' || r.post_id === null || !this.canSeePost(w, r.post_id)) return { status: 404, error: 'No such image.' };
    if (r.user_id === w.id) return { status: 400, error: 'That’s your image.' };
    const p = this.post(r.post_id)!;
    const t = this.thread(p.thread_id)!;
    if (p.user_id === FORUM_SYSTEM_ID) return { status: 400, error: 'That’s the site’s post.' };
    if (this.limited(`img-report:${w.id}`, limit('forum.img-report.count'), limit('forum.img-report.ms'))) return { status: 429, error: 'Too many reports. Wait a few minutes.' };
    const text = p.id === this.firstPostId(t.id) ? `${t.title}\n${p.body}` : p.body;
    const ok = await this.home.report({ reporterId: w.id, postId: p.id, senderId: p.user_id, body: `Image ${forumImgUrl(id)}\n${text}`, sent: r.at, reason: cleanReason(reasonIn), at: now }).catch(() => false);
    return ok ? { ok: true } : { status: 503, error: 'Couldn’t send the report. Try again.' };
  }

  /* staff: the image off its post (its bytes go, the same file can't come back), with a reason in the staff log */
  async removeImage(w: ForumWho, id: string, reasonIn: unknown, now = this.clock()): Promise<{ ok: true } | Fail> {
    if (!w.mod) return { status: 403, error: 'Moderators only.' };
    const reason = cleanReason(reasonIn);
    if (!reason) return { status: 400, error: 'Give a reason.' };
    const r = this.images.row(id);
    if (!r || r.state !== '') return { status: 404, error: 'No such image.' };
    if (!this.actsOn(w, r.user_id)) return { status: 403, error: 'Moderators can’t act on staff.' };
    const p = r.post_id !== null ? this.post(r.post_id) : undefined;
    const t = p ? this.thread(p.thread_id) : undefined;
    const detail = `image ${id.slice(0, 8)}${t ? ` in “${postLine(t.title, 60)}”` : ' (not on a post)'}`;
    const no = await this.logged(w, 'forum remove image', r.user_id > 0 ? r.user_id : null, detail, reason);
    if (no) return no;
    if (!this.images.removeByStaff(id, w.id, reason, now)) return this.changed(w, 'forum remove image', r.user_id, detail);
    return { ok: true };
  }

  /* ---------- staff ---------- */

  private async logged(w: ForumWho, action: string, targetId: number | null, detail: string, reason: string): Promise<Fail | null> {
    const ok = await this.home.log({ actorId: w.id, action, targetId: targetId !== null && targetId > 0 ? targetId : null, detail, reason }).catch(() => false);
    return ok ? null : { status: 503, error: 'Couldn’t write the staff log. Nothing changed.' };
  }

  async modThread(w: ForumWho, id: number, b: { act?: unknown; to?: unknown; reason?: unknown }): Promise<{ ok: true; thread?: ForumThreadRow } | Fail> {
    if (!w.mod) return { status: 403, error: 'Moderators only.' };
    const act = b.act as ForumThreadAct;
    if (!FORUM_THREAD_ACTS.includes(act)) return { status: 400, error: 'Pick an action.' };
    const reason = cleanReason(b.reason);
    const t = this.thread(id);
    if (!t || t.state === 'deleted') return { status: 404, error: 'No such thread.' };
    /* replies on or off on your own thread (or TagBalls' for an admin): the reason may be left out */
    const ownSwitch = (act === 'lock' || act === 'unlock') && (t.user_id === w.id || (t.user_id === FORUM_SYSTEM_ID && w.admin));
    if (!reason && !ownSwitch) return { status: 400, error: 'Give a reason.' };
    if (t.user_id === FORUM_SYSTEM_ID && !w.admin) return { status: 403, error: 'Only admins change the site’s threads.' };
    if (!this.actsOn(w, t.user_id) && act !== 'pin' && act !== 'unpin' && act !== 'lock' && act !== 'unlock' && act !== 'move') return { status: 403, error: 'Moderators can’t act on staff.' };
    /* in a staff-only section (Announcements), a staff thread's lock is the staff's: a moderator can't lift it */
    if (act === 'unlock' && !w.admin && this.sections.get(t.section)?.staff_only && t.user_id !== w.id && this.authorOf(t.user_id)?.staff) return { status: 403, error: 'Moderators can’t unlock staff threads here.' };
    let to = '';
    if (act === 'move') {
      to = String(b.to ?? '');
      const target = this.sections.get(to);
      if (!target || target.archived) return { status: 400, error: 'Pick a section.' };
      if (to === t.section) return { ok: true };
    }
    const detail = `“${postLine(t.title, 80)}”${act === 'move' ? ` from ${this.sections.get(t.section)?.name ?? t.section} to ${this.sections.get(to)?.name ?? to}` : ''}`;
    const no = await this.logged(w, `forum ${act}`, t.user_id, detail, reason);
    if (no) return no;
    const now = this.clock();
    const set: Record<ForumThreadAct, [string, unknown[]]> = {
      pin: ['pinned = ?', [now]], unpin: ['pinned = 0', []], lock: ['locked = 1', []], unlock: ['locked = 0', []], move: ['section = ?', [to]],
      hide: ["state = 'hidden'", []], unhide: ["state = ''", []], delete: ["state = 'deleted', pinned = 0", []],
    };
    const [q, args] = set[act];
    const done = this.sql.run(`UPDATE forum_threads SET ${q} WHERE id = ? AND state = ? AND section = ?`, ...args, id, t.state, t.section).changes;
    if (!done) return this.changed(w, `forum ${act}`, t.user_id, detail);
    this.dirty();
    /* a thread shown or not changes whether its posts count, for everyone who posted in it */
    if (act === 'hide' || act === 'unhide' || act === 'delete') this.recountThreadPeople(id);
    if (act === 'hide' || act === 'delete') this.untell({ threadId: id, staffKeep: act === 'hide' });
    if (act === 'delete') this.images.dropThread(id);
    /* the thread as it is now, so the page shows the change from this answer (not only from a refetch) */
    const now2 = this.thread(id);
    return { ok: true, ...(now2 ? { thread: this.row(now2, w) } : {}) };
  }

  async modPost(w: ForumWho, id: number, b: { act?: unknown; reason?: unknown }): Promise<{ ok: true } | Fail> {
    if (!w.mod) return { status: 403, error: 'Moderators only.' };
    const act = b.act as ForumPostAct;
    if (!FORUM_POST_ACTS.includes(act)) return { status: 400, error: 'Pick an action.' };
    const reason = cleanReason(b.reason);
    if (!reason) return { status: 400, error: 'Give a reason.' };
    const p = this.post(id);
    const t = p ? this.thread(p.thread_id) : undefined;
    if (!p || !t || p.state === 'deleted' || p.state === 'removed' || p.state === 'erased') return { status: 404, error: 'No such post.' };
    if (!this.actsOn(w, p.user_id)) return { status: 403, error: 'Moderators can’t act on staff.' };
    /* already so: nothing to do or log */
    if ((act === 'hide' && p.state === 'hidden') || (act === 'unhide' && p.state !== 'hidden')) return { ok: true };
    const detail = `in “${postLine(t.title, 60)}”: “${postLine(p.body)}”`;
    const no = await this.logged(w, `forum ${act} post`, p.user_id, detail, reason);
    if (no) return no;
    const done = this.sql.run('UPDATE forum_posts SET state = ? WHERE id = ? AND state = ?', act === 'hide' ? 'hidden' : act === 'unhide' ? '' : 'removed', id, p.state).changes;
    if (!done) return this.changed(w, `forum ${act} post`, p.user_id, detail);
    /* hidden: only staff may open it now; taken down: nobody (their notices pointing at it go) */
    if (act !== 'unhide') this.untell({ threadId: t.id, postId: id, staffKeep: act === 'hide' });
    if (act === 'delete') {
      this.dropThanks(id);
      dropPost(this.sql, id);
      this.images.dropPosts([id]);
    }
    this.recount(t.id);
    this.recountPerson(p.user_id);
    return { ok: true };
  }

  /* ---------- the Sections panel (staff): each change in the staff log, with a reason, before it's made ---------- */

  async sectionAdmin(w: ForumWho, b: Record<string, unknown>): Promise<{ ok: true; id?: string } | Fail> {
    if (!w.mod) return { status: 403, error: 'Moderators only.' };
    const act = b.act as SectionAct;
    if (!SECTION_ACTS.includes(act)) return { status: 400, error: 'Pick an action.' };
    const reason = cleanReason(b.reason);
    if (!reason) return { status: 400, error: 'Give a reason.' };
    const sql = this.sql;
    const text = (v: unknown, max: number) => cleanPostText(v, 1).slice(0, max);
    const bool = (v: unknown) => (v === true ? 1 : v === false ? 0 : null);
    const row = typeof b.id === 'string' ? this.sections.get(b.id) : undefined;
    const log = (detail: string) => this.logged(w, `forum section ${act.replace(/-/g, ' ')}`, null, detail, reason);
    let id = row?.id;
    let done: () => void;
    if (act === 'create') {
      const name = text(b.name, 40);
      if (name.length < 2) return { status: 400, error: 'Give it a name.' };
      const parent = typeof b.parent === 'string' && b.parent ? this.sections.get(b.parent) : undefined;
      if (b.parent && (!parent || parent.parent || parent.archived)) return { status: 400, error: 'Pick a parent section.' };
      id = sectionIdFor(sql, name);
      const sort = (sql.get<{ m: number | null }>('SELECT MAX(sort) m FROM forum_sections')?.m ?? 0) + 1;
      const staffOnly = bool(b.staffOnly) ?? parent?.staff_only ?? 0, repliesOff = bool(b.repliesOff) ?? parent?.replies_off ?? 0;
      done = () => sql.run('INSERT INTO forum_sections (id, parent, name, blurb, staff_only, replies_off, sort) VALUES (?, ?, ?, ?, ?, ?, ?)', id, parent?.id ?? null, name, text(b.blurb, 80), staffOnly, repliesOff, sort);
      const no = await log(`${parent ? `${parent.name} > ` : ''}${name}`);
      if (no) return no;
    } else {
      if (!row) return { status: 404, error: 'No such section.' };
      const r = row;
      if (act === 'edit') {
        const name = b.name === undefined ? r.name : text(b.name, 40);
        if (name.length < 2) return { status: 400, error: 'Give it a name.' };
        const blurb = b.blurb === undefined ? r.blurb : text(b.blurb, 80);
        const so = bool(b.staffOnly) ?? r.staff_only, ro = bool(b.repliesOff) ?? r.replies_off;
        done = () => sql.run('UPDATE forum_sections SET name = ?, blurb = ?, staff_only = ?, replies_off = ? WHERE id = ?', name, blurb, so, ro, r.id);
      } else if (act === 'move') {
        const to = typeof b.parent === 'string' && b.parent ? this.sections.get(b.parent) : undefined;
        if (b.parent && (!to || to.parent || to.id === r.id || to.archived)) return { status: 400, error: 'Pick a parent section.' };
        /* one level deep: a section with subforums stays a parent */
        if (to && this.sections.all().some((c) => c.parent === r.id)) return { status: 400, error: 'It has subforums: it stays a parent.' };
        done = () => sql.run('UPDATE forum_sections SET parent = ?, pinned = CASE WHEN ? IS NULL THEN 0 ELSE pinned END WHERE id = ?', to?.id ?? null, to?.id ?? null, r.id);
      } else if (act === 'order') {
        /* one step up or down among its siblings */
        const sibs = this.sections.all().filter((x) => (x.parent ?? null) === (r.parent ?? null));
        const i = sibs.findIndex((x) => x.id === r.id), j = b.dir === 'up' ? i - 1 : i + 1;
        if (j < 0 || j >= sibs.length) return { ok: true };
        const other = sibs[j];
        done = () => {
          sql.run('UPDATE forum_sections SET sort = ? WHERE id = ?', other.sort, r.id);
          sql.run('UPDATE forum_sections SET sort = ? WHERE id = ?', r.sort === other.sort ? other.sort + (j > i ? -1 : 1) : r.sort, other.id);
        };
      } else if (act === 'pin' || act === 'unpin') {
        if (!r.parent) return { status: 400, error: 'Only a subforum pins to the top of its parent.' };
        done = () => sql.run('UPDATE forum_sections SET pinned = ? WHERE id = ?', act === 'pin' ? 1 : 0, r.id);
      } else if (act === 'archive' || act === 'unarchive') {
        done = () => sql.run('UPDATE forum_sections SET archived = ? WHERE id = ?', act === 'archive' ? 1 : 0, r.id);
      } else {
        /* replies off for every thread here (one click; each thread can be opened again on its own) */
        done = () => sql.run("UPDATE forum_threads SET locked = 1 WHERE section = ? AND state != 'deleted'", r.id);
      }
      const no = await log(r.parent ? `${this.sections.get(r.parent)?.name ?? r.parent} > ${r.name}` : r.name);
      if (no) return no;
    }
    done();
    this.sections.reload();
    this.dirty();
    return { ok: true, ...(id ? { id } : {}) };
  }

  /* the first version's Map requests threads moved under Maps > Map requests at the seed: in the staff log once, as
     TagBalls, the first time World answers (forumSections.ts seedSections) */
  private async pendingMoveLog() {
    const n = this.sql.get<{ value: string }>("SELECT value FROM forum_meta WHERE key = 'maps-move-log'")?.value;
    if (!n) return;
    const ok = await this.home.log({ actorId: FORUM_SYSTEM_ID, action: 'forum move', targetId: null, detail: `${n} threads from Map requests to Maps > Map requests (sections set up)`, reason: 'subforums' }).catch(() => false);
    if (ok) this.sql.run("DELETE FROM forum_meta WHERE key = 'maps-move-log'");
  }

  /* the row moved on while World logged the action: nothing written, and the log says so */
  private async changed(w: ForumWho, action: string, targetId: number, detail: string): Promise<Fail> {
    await this.home.log({ actorId: w.id, action, targetId: targetId > 0 ? targetId : null, detail: `not done: it changed meanwhile. ${detail}`.slice(0, 300), reason: 'changed meanwhile' }).catch(() => false);
    return { status: 409, error: 'It changed meanwhile. Look again.' };
  }

  /* ---------- account deletion and export (World asks: forumHome.ts) ---------- */

  erase(uid: number): { posts: number; threads: number } {
    const sql = this.sql;
    if (!Number.isInteger(uid) || uid <= 0) return { posts: 0, threads: 0 };
    const threads = sql.all<{ id: number }>('SELECT DISTINCT thread_id id FROM forum_posts WHERE user_id = ? UNION SELECT id FROM forum_threads WHERE user_id = ? OR last_user_id = ?', uid, uid, uid).map((r) => r.id);
    /* what they posted as TagBalls stays, the site's words: only the link to them goes */
    sql.run('UPDATE forum_images SET user_id = ? WHERE user_id = ? AND post_id IN (SELECT id FROM forum_posts WHERE real_id = ?)', FORUM_SYSTEM_ID, uid, uid);
    sql.run('UPDATE forum_posts SET real_id = NULL WHERE real_id = ?', uid);
    /* the images they uploaded: rows and bytes */
    this.images.eraseUser(uid);
    /* the thanks they gave: gone, and the counts with them */
    const thanked = sql.all<{ post_id: number }>('SELECT post_id FROM forum_thanks WHERE user_id = ?', uid).map((r) => r.post_id);
    /* the people they thanked: their Thanks received counted again once the thanks go (below) */
    const thankedAuthors = sql.all<{ user_id: number }>('SELECT DISTINCT p.user_id FROM forum_thanks th JOIN forum_posts p ON p.id = th.post_id WHERE th.user_id = ? AND p.user_id > 0 AND p.user_id != ?', uid, uid).map((r) => r.user_id);
    const thankedThreads = sql.all<{ id: number }>('SELECT DISTINCT p.thread_id id FROM forum_thanks th JOIN forum_posts p ON p.id = th.post_id WHERE th.user_id = ?', uid).map((r) => r.id);
    sql.run('DELETE FROM forum_thanks WHERE user_id = ?', uid);
    for (const pid of thanked) sql.run('UPDATE forum_posts SET thanks = (SELECT COUNT(*) FROM forum_thanks WHERE post_id = ?) WHERE id = ?', pid, pid);
    /* their posts: erased in place, so a thread keeps its order ("Post deleted") */
    for (const r of sql.all<{ id: number }>('SELECT id FROM forum_posts WHERE user_id = ?', uid)) sql.run('DELETE FROM forum_thanks WHERE post_id = ?', r.id);
    sql.run('DELETE FROM forum_fts WHERE rowid IN (SELECT id FROM forum_posts WHERE user_id = ?)', uid);
    const posts = sql.run("UPDATE forum_posts SET user_id = ?, body = '', state = 'erased', thanks = 0, idem = NULL WHERE user_id = ?", FORUM_GONE_ID, uid).changes;
    /* a thread they started: gone when nobody else posted in it, else kept with its title, by a deleted account */
    let gone = 0;
    for (const t of sql.all<{ id: number }>('SELECT id FROM forum_threads WHERE user_id = ?', uid)) {
      const others = sql.get('SELECT 1 FROM forum_posts WHERE thread_id = ? AND user_id != ? LIMIT 1', t.id, FORUM_GONE_ID);
      if (!others) {
        sql.run('DELETE FROM forum_fts WHERE rowid IN (SELECT id FROM forum_posts WHERE thread_id = ?)', t.id);
        this.images.dropThread(t.id);
        sql.run('DELETE FROM forum_posts WHERE thread_id = ?', t.id);
        sql.run('DELETE FROM forum_threads WHERE id = ?', t.id);
        gone++;
      }
    }
    sql.run('UPDATE forum_threads SET user_id = ? WHERE user_id = ?', FORUM_GONE_ID, uid);
    sql.run('UPDATE forum_threads SET last_user_id = ? WHERE last_user_id = ?', FORUM_GONE_ID, uid);
    for (const tid of threads) if (this.thread(tid)) this.recount(tid);
    sql.run('DELETE FROM forum_visits WHERE user_id = ?', uid);
    sql.run('DELETE FROM forum_follows WHERE user_id = ?', uid);
    this.dirty();
    sql.run('DELETE FROM forum_people WHERE user_id = ?', uid);
    for (const a of thankedAuthors) this.recountPerson(a);
    for (const tid of thankedThreads) this.recountThanks(tid);
    this.people.delete(uid);
    this.forget(uid);
    return { posts, threads: gone };
  }

  exportOf(uid: number) {
    const sql = this.sql;
    return {
      threads: sql.all('SELECT id, section, title, at, state FROM forum_threads WHERE user_id = ? ORDER BY id', uid),
      posts: sql.all('SELECT id, thread_id, body, at, edited, state, thanks FROM forum_posts WHERE user_id = ? ORDER BY id', uid),
      postsAsTagBalls: sql.all('SELECT id, thread_id, body, at, edited, state, thanks FROM forum_posts WHERE real_id = ? ORDER BY id', uid),
      thanks: sql.all('SELECT post_id, at FROM forum_thanks WHERE user_id = ? ORDER BY at', uid),
      visits: sql.all('SELECT section, last FROM forum_visits WHERE user_id = ?', uid),
      follows: sql.all('SELECT thread_id, on_ following FROM forum_follows WHERE user_id = ?', uid),
      /* the images they uploaded, each with its address (the files themselves: open the address while signed in) */
      images: this.images.exportOf(uid),
    };
  }

  /* ---------- requests ---------- */

  async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      if (path.startsWith('/__internal/')) return this.internal(path, url, req);
      if (path !== '/api/forum' && !path.startsWith('/api/forum/')) return json(404, { error: 'Not found.' });
      const foreign = originRefusal(req, this.home.origins ?? OWN_ORIGINS);
      if (foreign) return json(403, { error: foreign });
      const token = tokenFrom(req.headers);
      if (!token) return json(401, { error: FORUM_MSG.signIn, signIn: true });
      const write = req.method !== 'GET' && req.method !== 'HEAD';
      let a: WhoAnswer;
      try {
        a = await this.whoOf(token, req.headers.get('cookie') ?? '', write);
      } catch (e) {
        console.error('forum who', e);
        return json(503, { error: FORUM_MSG.down, down: true });
      }
      if ('none' in a) return json(401, { error: FORUM_MSG.signIn, signIn: true });
      if ('banned' in a) return json(403, { error: BANNED_MSG });
      const w = a.who;
      if (w.kid) return json(403, { error: FORUM_MSG.kid, kid: true });
      this.touch(w);
      void this.sendUntold();
      /* posts made before search existed: indexed a few thousand a request until done */
      if (!this.ftsDone) this.ftsDone = backfillStep(this.sql);
      /* uploads never posted, a day on: gone; bytes waiting to be deleted: deleted */
      this.images.sweep(this.clock());
      if (this.moveLogDue) {
        this.moveLogDue = false;
        void this.pendingMoveLog();
      }
      return await this.route(w, req, path, url, write);
    } catch (e) {
      console.error('forum', e);
      return json(500, { error: 'Server error.' });
    }
  }

  private async route(w: ForumWho, req: Request, path: string, url: URL, write: boolean): Promise<Response> {
    const method = req.method;
    const out = <T extends object>(r: T | Fail) => (isFail(r) ? json(r.status, { error: r.error }) : json(200, r));
    if (write && this.limited(`forum:${w.id}`, limit('forum.forum.count'), limit('forum.forum.ms'))) return json(429, { error: 'Slow down a little.' });
    if (path === '/api/forum' || path === '/api/forum/') return method === 'GET' ? json(200, this.homePage(w)) : json(405, { error: 'Use GET.' });
    if (path === '/api/forum/featured') return method === 'GET' ? json(200, this.featured(w)) : json(405, { error: 'Use GET.' });
    /* (a search of a word in every post of a million costs about 50 ms of the object's time: 20 a minute each) */
    if (path === '/api/forum/search' && method === 'GET' && this.limited(`search:${w.id}`, SEARCH_PER_MINUTE, limit('forum.search.ms'))) return json(429, { error: 'Too many searches. Try again in a minute.' });
    if (path === '/api/forum/search') return method === 'GET' ? json(200, this.search(w, url.searchParams.get('q') ?? '', url.searchParams.get('section') ?? '', url.searchParams.get('author') ?? '', parsePage(url.searchParams.get('page')))) : json(405, { error: 'Use GET.' });
    /* images (forumImages.ts) */
    if (path === '/api/forum/images') return method === 'POST' ? out(await this.uploadImage(w, req)) : json(405, { error: 'Use POST.' });
    const im = /^\/api\/forum\/img\/([0-9a-f]{24})(?:\/(report|remove))?$/.exec(path);
    if (im) {
      if (!im[2]) return method === 'GET' || method === 'HEAD' ? this.imageFile(w, im[1], method === 'HEAD') : json(405, { error: 'Use GET.' });
      if (method !== 'POST') return json(405, { error: 'Use POST.' });
      const b = await body(req);
      return out(im[2] === 'report' ? await this.reportImage(w, im[1], b.reason) : await this.removeImage(w, im[1], b.reason));
    }
    if (path.startsWith('/api/forum/img/')) return notHere();
    /* the staff Sections panel */
    if (path === '/api/forum/admin/sections') {
      if (!w.mod) return json(403, { error: 'Moderators only.' });
      if (method === 'GET') return json(200, { sections: this.sections.all().map(sectionOf) });
      if (method !== 'POST') return json(405, { error: 'Use GET or POST.' });
      return out(await this.sectionAdmin(w, await body(req)));
    }
    const s = /^\/api\/forum\/s\/([a-z0-9-]+)$/.exec(path);
    if (s) {
      if (method === 'GET') return out(this.sectionPage(w, s[1], parsePage(url.searchParams.get('page')), url.searchParams.get('q') ?? '', this.clock(), url.searchParams.get('sort') ?? 'latest', url.searchParams.get('peek') === '1'));
      if (method !== 'POST') return json(405, { error: 'Use GET or POST.' });
      if (this.limited(`forum-start:${w.id}`, limit('forum.forum-start.count'), limit('forum.forum-start.ms'))) return json(429, { error: 'Slow down a little.' });
      return out(await this.startThread(w, s[1], await body(req)));
    }
    const t = /^\/api\/forum\/t\/(\d+)(\/mod|\/follow)?$/.exec(path);
    if (t) {
      const id = Number(t[1]);
      if (t[2] === '/follow') return method === 'POST' ? out(this.follow(w, id, (await body(req)).on !== false)) : json(405, { error: 'Use POST.' });
      if (t[2]) return method === 'POST' ? out(await this.modThread(w, id, await body(req))) : json(405, { error: 'Use POST.' });
      if (method === 'GET') return out(this.threadPage(w, id, parsePage(url.searchParams.get('page'))));
      if (method !== 'POST') return json(405, { error: 'Use GET or POST.' });
      if (this.limited(`forum-reply:${w.id}`, limit('forum.forum-reply.count'), limit('forum.forum-reply.ms'))) return json(429, { error: 'Slow down a little.' });
      return out(await this.reply(w, id, await body(req)));
    }
    const p = /^\/api\/forum\/posts\/(\d+)(?:\/(thanks|report|mod|where))?$/.exec(path);
    if (p) {
      const id = Number(p[1]);
      if (!p[2]) {
        if (method === 'PATCH') return out(this.edit(w, id, await body(req)));
        if (method === 'DELETE') return out(await this.remove(w, id));
        return json(405, { error: 'Use PATCH or DELETE.' });
      }
      if (p[2] === 'where') return method === 'GET' ? out(this.where(w, id)) : json(405, { error: 'Use GET.' });
      if (method !== 'POST') return json(405, { error: 'Use POST.' });
      const b = await body(req);
      if (p[2] === 'thanks') return out(this.thanks(w, id, b.on !== false));
      if (p[2] === 'report') {
        if (this.limited(`report:${w.id}`, limit('forum.report.count'), limit('forum.report.ms'))) return json(429, { error: 'Too many reports. Try again later.' });
        return out(await this.report(w, id, b.reason));
      }
      return out(await this.modPost(w, id, b));
    }
    return json(404, { error: 'Not found.' });
  }

  private async internal(path: string, url: URL, req: Request): Promise<Response> {
    const uid = Number(url.searchParams.get('uid'));
    if (path === '/__internal/erase' && req.method === 'POST') return json(200, { ok: true, ...this.erase(uid) });
    if (path === '/__internal/export' && req.method === 'GET') return json(200, this.exportOf(uid));
    if (path === '/__internal/forget' && req.method === 'POST') return json(200, { ok: true, dropped: this.forget(uid) });
    /* a person's numbers for their profile (World caches them a minute), and everyone's counted again (repair) */
    if (path === '/__internal/stats' && req.method === 'GET') return json(200, this.statsOf(uid));
    if (path === '/__internal/recount' && req.method === 'POST') return json(200, (this.recountPeople(), { ok: true }));
    return json(404, { error: 'Not found.' });
  }
}

const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    const t = await req.text();
    const v = t.length > 30_000 ? {} : JSON.parse(t || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/* a request's body, or null once it passes max bytes (read no further) */
async function readCapped(req: Request, max: number): Promise<Uint8Array | null> {
  if (Number(req.headers.get('content-length') ?? 0) > max) return null;
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
