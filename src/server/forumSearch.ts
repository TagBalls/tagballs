/* Search across the forums (forums-2): SQLite FTS5 in the forum object's own database (a Durable Object's SQLite has
   it, as World's map search shows: mapFts.ts). One row per post (rowid = the post's id): its words, and for a thread's
   opening post the thread's title too, so a title match lands on the thread. Kept with every write (indexPost,
   dropPost), and filled in steps for posts made before it (backfillStep: a few thousand a request until done).

   A query: its words, each a prefix ("harb" finds harbor), all of them (AND), at most 8; one-letter words skipped.
   Results: shown posts in shown threads the asker may see (no one they blocked), best first (bm25, the title counting
   more), 20 a page, with a few words around the match marked by \u0001 and \u0002 (post text never holds control
   characters: shared/postText.ts strips them), which the page turns into highlights. Filters: a section (with its
   subforums) and an author (account name). */
import { limit } from './limits';
import { FORUM_POST_MAX } from '../shared/forums';
import { mdPlain } from '../shared/forumMarkdown';
import type { Sql } from './db';
import { IN_JSON, jsonList } from './sqlChunks';

/* words as FTS5's unicode61 tokenizer with remove_diacritics sees them (the same as mapFts.ts; kept here so the forum
   Worker doesn't bundle the map search) */
const ftsTokens = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export const SEARCH_PER = 20;
/* searches a person may run a minute */
export const SEARCH_PER_MINUTE = limit('forumSearch.SEARCH_PER_MINUTE');
const MAX_TERMS = 8;

export function searchSchema(sql: Sql) {
  /* (prefix 2 and 3: "map*" reads one kept list instead of merging every word that starts so; a longer start merges
     fewer words) */
  sql.exec("CREATE VIRTUAL TABLE IF NOT EXISTS forum_fts USING fts5(title, body, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3')");
}

/* the post's words in the index (again: an edit): its plain text, so formatting marks and link addresses aren't
   words, and a spoiler's words can't be found (searching for them would tell what they hide) */
export function indexPost(sql: Sql, id: number, body: string, title = '') {
  sql.run('DELETE FROM forum_fts WHERE rowid = ?', id);
  sql.run('INSERT INTO forum_fts (rowid, title, body) VALUES (?, ?, ?)', id, title, mdPlain(body, FORUM_POST_MAX));
}
export function dropPost(sql: Sql, id: number) {
  sql.run('DELETE FROM forum_fts WHERE rowid = ?', id);
}

/* posts made before the index: the next `max` of them, oldest first; true when none are left */
export function backfillStep(sql: Sql, max = 2000): boolean {
  if (sql.get("SELECT 1 FROM forum_meta WHERE key = 'fts-done'")) return true;
  const from = Number(sql.get<{ value: string }>("SELECT value FROM forum_meta WHERE key = 'fts-from'")?.value ?? 0);
  const rows = sql.all<{ id: number; body: string; title: string | null }>(
    `SELECT p.id, p.body, CASE WHEN p.id = (SELECT MIN(id) FROM forum_posts WHERE thread_id = p.thread_id) THEN t.title END title
     FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id WHERE p.id > ? AND p.state IN ('', 'hidden') ORDER BY p.id LIMIT ?`,
    from, max,
  );
  for (const r of rows) indexPost(sql, r.id, r.body, r.title ?? '');
  if (rows.length < max) {
    sql.run("INSERT OR REPLACE INTO forum_meta (key, value) VALUES ('fts-done', '1')");
    return true;
  }
  sql.run("INSERT OR REPLACE INTO forum_meta (key, value) VALUES ('fts-from', ?)", String(rows[rows.length - 1].id));
  return false;
}

/* the words as an FTS5 query: each a quoted prefix, all of them; null when nothing is left to look for */
const queryTerms = (q: string) => [...new Set(ftsTokens(q.slice(0, 200)).filter((t) => t.length > 1))].slice(0, MAX_TERMS);
function ftsQuery(q: string): string | null {
  const terms = queryTerms(q);
  return terms.length ? terms.map((t) => `"${t.replace(/"/g, '""')}"*`).join(' ') : null;
}

const SNIP_WORDS = 16;
/* about 16 words of the text from a little before its first match, each word that starts with a looked-for one marked
   \u0001 to \u0002; the text's start when the match was the title */
function snippetOf(text: string, terms: string[]): string {
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)];
  const hit = (w: string) => { const f = ftsTokens(w)[0] ?? ''; return terms.some((t) => f.startsWith(t)); };
  const first = words.findIndex((m) => hit(m[0]));
  const from = Math.max(0, first - 4);
  const to = Math.min(words.length, from + SNIP_WORDS);
  if (!words.length) return '';
  const a = words[from].index!, b = to < words.length ? words[to - 1].index! + words[to - 1][0].length : text.length;
  let out = '';
  let at = a;
  for (let i = from; i < to; i++) {
    const m = words[i];
    out += text.slice(at, m.index!) + (hit(m[0]) ? `\u0001${m[0]}\u0002` : m[0]);
    at = m.index! + m[0].length;
  }
  out += text.slice(at, b);
  return `${from > 0 ? '…' : ''}${out.replace(/\s+/g, ' ').trim()}${to < words.length ? '…' : ''}`;
}

interface SearchRow { post: number; thread: number; title: string; section: string; user_id: number; at: number; snippet: string; first: number; body: string }

/* The newest WINDOW matches the asker may see are ranked, and the best of those shown: a common word in a forum of a
   million posts matches most of them, and ranking every one (bm25 for each) would hold the forum object for a second.
   FTS5 hands its matches newest first (rowid descending) and stops at the window, so the work is the same for any
   word. A rare word's matches all fit, whatever their age. Total: up to the window (a pager, not a census). */
const SEARCH_WINDOW = 2000;

export function searchPosts(sql: Sql, o: { q: string; sections: string[]; author: number | null; hide: number[]; staff: boolean; page: number }): { rows: SearchRow[]; total: number } {
  const match = ftsQuery(o.q);
  if (!match || !o.sections.length) return { rows: [], total: 0 };
  const hide = JSON.stringify(o.hide);
  const where = [
    'forum_fts MATCH ?',
    o.staff ? "p.state IN ('', 'hidden')" : "p.state = ''",
    o.staff ? "t.state IN ('', 'hidden')" : "t.state = ''",
    'p.user_id NOT IN (SELECT value FROM json_each(?))',
    't.user_id NOT IN (SELECT value FROM json_each(?))',
    `t.section IN ${IN_JSON}`,
    ...(o.author !== null ? ['p.user_id = ?'] : []),
  ].join(' AND ');
  const args: unknown[] = [match, hide, hide, jsonList(o.sections), ...(o.author !== null ? [o.author] : [])];
  const hits = sql.all<{ id: number; score: number }>(
    `SELECT f.rowid id, bm25(forum_fts, 4.0, 1.0) score FROM forum_fts f JOIN forum_posts p ON p.id = f.rowid JOIN forum_threads t ON t.id = p.thread_id
     WHERE ${where} ORDER BY f.rowid DESC LIMIT ${SEARCH_WINDOW}`,
    ...args,
  );
  /* best first (bm25 is lower for better), the newer of equals first */
  hits.sort((a, b) => a.score - b.score || b.id - a.id);
  const off = (Math.max(1, o.page) - 1) * SEARCH_PER;
  const ids = hits.slice(off, off + SEARCH_PER).map((h) => h.id);
  if (!ids.length) return { rows: [], total: hits.length };
  const got = sql.all<SearchRow>(
    `SELECT p.id post, t.id thread, t.title, t.section, p.user_id, p.at, p.id = (SELECT MIN(id) FROM forum_posts WHERE thread_id = t.id) first, p.body, '' snippet
     FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id WHERE p.id IN ${IN_JSON}`,
    jsonList(ids),
  );
  /* the few words around each match, made here from the post's plain text (FTS5's snippet() read the words' lists again
     for every post: 38 ms for a page of a common word in 100,000 posts; and it would show a spoiler's words) */
  const terms = queryTerms(o.q);
  for (const r of got) r.snippet = snippetOf(mdPlain(r.body, FORUM_POST_MAX), terms);
  const at = new Map(ids.map((id, i) => [id, i]));
  return { rows: got.sort((a, b) => at.get(a.post)! - at.get(b.post)!), total: hits.length };
}
