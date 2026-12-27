import type { Sql } from './db';

const POST_RECORD_KEEP_MS = 30 * 86_400_000;
const GONE_NAME = 'deleted account';
export const STAFF_POST_DELETE = 'community post delete';
const HOUR = 3_600_000;

const quiet = (f: () => void) => {
  try {
    f();
  } catch {
    /* (a table another module makes that is not there yet, or one of another shape: nothing kept, nothing shown) */
  }
};

export function postKeptSchema(sql: Sql) {
  quiet(() => {
    sql.exec('CREATE TABLE IF NOT EXISTS community_post_kept (post_id INTEGER PRIMARY KEY, community_id INTEGER NOT NULL, user_id INTEGER, author TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)');
    /* account deletion (only rows that still name an account) */
    sql.exec('CREATE INDEX IF NOT EXISTS community_post_kept_user ON community_post_kept(user_id) WHERE user_id IS NOT NULL');
    /* the step: only rows of deleted accounts, oldest first; empty on most days */
    sql.exec('CREATE INDEX IF NOT EXISTS community_post_kept_gone ON community_post_kept(at) WHERE user_id IS NULL');
  });
  quiet(() => sql.exec("CREATE INDEX IF NOT EXISTS message_reports_cpost_gone ON message_reports(at) WHERE sender_id = 0 AND source = 'cpost' AND body != ''"));
}

/* the staff log line's detail for a post staff deleted, and the post it names */
export const keptRef = (postId: number) => `post #${postId}`;

/* a post staff deleted: its author and words, beside the staff log's line */
export function keepPost(sql: Sql, o: { post: number; community: number; user: number; author: string; body: string }, now: number) {
  quiet(() => sql.run('INSERT OR REPLACE INTO community_post_kept (post_id, community_id, user_id, author, body, at) VALUES (?, ?, ?, ?, ?, ?)', o.post, o.community, o.user, o.author.slice(0, 80), o.body.slice(0, 300), now));
}

/* account deleted (communities.ts deleteCommunitiesOf, before the account row goes) */
export function erasePostRecords(sql: Sql, userId: number, now: number) {
  quiet(() => sql.run('UPDATE community_post_kept SET user_id = NULL, author = ? WHERE user_id = ?', GONE_NAME, userId));
  quiet(() => sql.run("UPDATE message_reports SET sender_id = 0, sender = ? WHERE source = 'cpost' AND sender_id = ?", GONE_NAME, userId));
  postRecordsStep(sql, now, true);
}

/* the words past their time go: at most once an hour from World's alarm and Node's timer (api.ts communitiesActive),
   and at each account deletion. Each statement reads a partial index holding only the rows still to clear. */
const stepAt = new WeakMap<Sql, number>();
export function postRecordsStep(sql: Sql, now: number, force = false): number {
  if (!force && now - (stepAt.get(sql) ?? 0) < HOUR) return 0;
  stepAt.set(sql, now);
  /* (message_reports is another module's table: its index is made here too, in case this schema ran before its own) */
  if (!force) postKeptSchema(sql);
  let n = 0;
  const old = now - POST_RECORD_KEEP_MS;
  quiet(() => void (n += sql.run("UPDATE message_reports SET body = '' WHERE sender_id = 0 AND source = 'cpost' AND body != '' AND at < ? AND resolved != 0", old).changes));
  quiet(() => void (n += sql.run('DELETE FROM community_post_kept WHERE user_id IS NULL AND at < ?', old).changes));
  return n;
}
