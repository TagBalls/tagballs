import { limit } from './limits';
/* Images in forum posts (forums-2; off: shared/forumImagesLive.ts). What each image is, whose, and on which post; the
   bytes live behind forumImageStore.ts (the forum object's SQLite until R2).

   POST /api/forum/images            the file itself as the body (not JSON) → { id, w, h }
   GET  /api/forum/img/<id>          the file: to its uploader, or to anyone who may see the post it's on
   POST /api/forum/img/<id>/report   { reason } → { ok }  (a report on its post, to the staff reports page)
   POST /api/forum/img/<id>/remove   staff: { reason } → { ok }

   Rules:
   - only accounts a day old or more that may post at all; FORUM_IMG_PER_DAY uploads a day each; a 1.5 s gap
   - the bytes are rebuilt from the parts that draw the picture (shared/forumImages.ts cleanImage): WebP or JPEG,
     at most 1600 px a side and 300 KB, no metadata, nothing after the end
   - every image kept together at most FORUM_IMAGES_TOTAL_MAX bytes; past it, uploads wait
   - a post names at most 4, each the poster's own upload, not on another post; an upload not on a post within a day
     goes (sweep)
   - served from our own origin with its image type, nosniff and a Content-Security-Policy of default-src 'none' and
     sandbox, so the bytes can never run as a page or script; kept a year by the browser (private: never by a shared
     cache), since an id never names other bytes
   - a staff removal keeps the row (the post says "Image removed") and loses the bytes; the same file can't be uploaded
     again (its hash is kept, nothing else)
   - a deleted post, a staff-deleted post or thread, and an erased account take their images, rows and bytes; the data
     export lists an account's images with their addresses */
import { FORUM_IMG_MAX_BYTES, FORUM_IMG_MIME, FORUM_IMG_PER_DAY, FORUM_IMG_PER_POST, cleanImage, forumImgUrl, isForumImgId, type ForumImgType } from '../shared/forumImages';
import { FORUM_IMAGES_LIVE } from '../shared/forumImagesLive';
import { mdImageIds } from '../shared/forumMarkdown';
import type { Sql } from './db';
import { IN_JSON, jsonList } from './sqlChunks';
import type { ForumImageStore } from './forumImageStore';

/* every image kept, bytes (about 2,500 at 200 KB) */
const FORUM_IMAGES_TOTAL_MAX = limit('forumImages.FORUM_IMAGES_TOTAL_MAX');
const DAY = 86_400_000;
/* an upload not on a post by then goes */
const LOOSE_MS = DAY;

type Fail = { status: number; error: string };
interface ImageRow { id: string; user_id: number; post_id: number | null; hash: string; type: ForumImgType; size: number; w: number; h: number; at: number; state: string }
interface PostImage { id: string; w: number; h: number; removed?: true }

export const IMAGES_OFF = 'Images are off for now.';

function imagesSchema(sql: Sql) {
  /* state: '' kept, 'removed' by staff (bytes gone, row kept for the post and the log) */
  sql.exec(
    "CREATE TABLE IF NOT EXISTS forum_images (id TEXT PRIMARY KEY NOT NULL, user_id INTEGER NOT NULL, post_id INTEGER, hash TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT '', removed_at INTEGER, removed_by INTEGER, reason TEXT)",
  );
  sql.exec('CREATE INDEX IF NOT EXISTS forum_images_user ON forum_images(user_id, at)');
  sql.exec('CREATE INDEX IF NOT EXISTS forum_images_post ON forum_images(post_id) WHERE post_id IS NOT NULL');
  sql.exec('CREATE INDEX IF NOT EXISTS forum_images_loose ON forum_images(at) WHERE post_id IS NULL');
  /* each upload's time, for the daily cap (deleting an image doesn't give the upload back) */
  sql.exec('CREATE TABLE IF NOT EXISTS forum_image_uses (user_id INTEGER NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS forum_image_uses_user ON forum_image_uses(user_id, at)');
  /* files staff removed: their SHA-256 only, so the same file can't come back */
  sql.exec('CREATE TABLE IF NOT EXISTS forum_image_blocked (hash TEXT PRIMARY KEY NOT NULL, at INTEGER NOT NULL)');
  /* bytes still to delete from the store (drain): a delete that fails is tried again */
  sql.exec('CREATE TABLE IF NOT EXISTS forum_image_gone (id TEXT PRIMARY KEY NOT NULL)');
}

async function sha256Hex(b: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>));
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join('');

export class ForumImages {
  private draining: Promise<void> | null = null;
  private nextSweep = 0;

  constructor(private sql: Sql, private store: ForumImageStore) {
    imagesSchema(sql);
  }

  row = (id: string) => (isForumImgId(id) ? this.sql.get<ImageRow>('SELECT * FROM forum_images WHERE id = ?', id) : undefined);

  /* bytes kept now (staff-removed images hold none) */
  total = () => this.sql.get<{ n: number }>("SELECT COALESCE(SUM(size), 0) n FROM forum_images WHERE state = ''")?.n ?? 0;
  usesToday = (uid: number, now: number) => this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM forum_image_uses WHERE user_id = ? AND at > ?', uid, now - DAY)?.n ?? 0;

  /* Room held for uploads still arriving: each takes the most an image can be the moment it starts, before anything
     is awaited (reading a slow body, hashing, storing), and gives it back when it ends. Checked with the kept bytes,
     so uploads held open together can't pass the total between them. */
  private inFlight = 0;
  /* the daily use and the room for one upload, taken together and at once (no await between the checks and these
     writes), or why not */
  start(uid: number, now: number): Fail | null {
    if (this.usesToday(uid, now) >= FORUM_IMG_PER_DAY) return { status: 429, error: `Up to ${FORUM_IMG_PER_DAY} images a day. Try again tomorrow.` };
    if (this.total() + this.inFlight + FORUM_IMG_MAX_BYTES > FORUM_IMAGES_TOTAL_MAX) return { status: 503, error: 'Image storage is full right now. Try again later.' };
    /* (the use counts even if the upload then fails or is deleted) */
    this.sql.run('INSERT INTO forum_image_uses (user_id, at) VALUES (?, ?)', uid, now);
    this.inFlight += FORUM_IMG_MAX_BYTES;
    return null;
  }
  done() {
    this.inFlight = Math.max(0, this.inFlight - FORUM_IMG_MAX_BYTES);
  }

  /* an upload, already started (start: the daily use and its room are taken; forum.ts uploadImage gives the room back) */
  async save(uid: number, file: Uint8Array, now: number): Promise<{ id: string; w: number; h: number } | Fail> {
    if (!FORUM_IMAGES_LIVE) return { status: 403, error: IMAGES_OFF };
    const c = cleanImage(file);
    if ('error' in c) return { status: 400, error: c.error };
    const hash = await sha256Hex(c.bytes);
    if (this.sql.get('SELECT 1 FROM forum_image_blocked WHERE hash = ?', hash)) return { status: 403, error: 'That image was removed by staff and can’t be posted.' };
    const id = newId();
    await this.store.put(id, c.bytes);
    this.sql.run('INSERT INTO forum_images (id, user_id, hash, type, size, w, h, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, uid, hash, c.type, c.bytes.length, c.w, c.h, now);
    return { id, w: c.w, h: c.h };
  }

  /* may this post's text (by uid, the person writing it) name these images: null, or why not. postId: the post being
     edited (its own images, even ones staff removed, may stay), or null for a new one. */
  check(uid: number, text: string, postId: number | null): Fail | null {
    const ids = mdImageIds(text);
    if (!ids.length) return null;
    if (!FORUM_IMAGES_LIVE) return { status: 403, error: IMAGES_OFF };
    if (ids.length > FORUM_IMG_PER_POST) return { status: 400, error: `Up to ${FORUM_IMG_PER_POST} images a post.` };
    for (const id of ids) {
      const r = this.row(id);
      const ok = !!r && ((postId !== null && r.post_id === postId) || (r.user_id === uid && r.post_id === null && r.state === ''));
      if (!ok) return { status: 400, error: 'One of the images can’t be used. Upload it again.' };
    }
    return null;
  }

  /* after the post is written: its images tied to it, and ones an edit took out gone */
  attach(postId: number, text: string) {
    const ids = mdImageIds(text);
    if (ids.length) this.sql.run('UPDATE forum_images SET post_id = ? WHERE post_id IS NULL AND id IN (SELECT value FROM json_each(?))', postId, JSON.stringify(ids));
    const out = this.sql.all<{ id: string }>('SELECT id FROM forum_images WHERE post_id = ? AND id NOT IN (SELECT value FROM json_each(?))', postId, JSON.stringify(ids)).map((r) => r.id);
    this.forget(out);
  }

  /* a page of posts' images (one read) */
  ofPosts(postIds: number[]): Map<number, PostImage[]> {
    const out = new Map<number, PostImage[]>();
    if (!postIds.length) return out;
    for (const r of this.sql.all<{ id: string; post_id: number; w: number; h: number; state: string }>(
      `SELECT id, post_id, w, h, state FROM forum_images WHERE post_id IN ${IN_JSON}`, jsonList(postIds),
    )) {
      const l = out.get(r.post_id) ?? [];
      l.push({ id: r.id, w: r.w, h: r.h, ...(r.state === 'removed' ? { removed: true } : {}) });
      out.set(r.post_id, l);
    }
    return out;
  }

  /* rows and bytes go (the bytes through the queue) */
  private forget(ids: string[]) {
    if (!ids.length) return;
    const list = JSON.stringify(ids);
    this.sql.run('INSERT OR IGNORE INTO forum_image_gone (id) SELECT value FROM json_each(?)', list);
    this.sql.run('DELETE FROM forum_images WHERE id IN (SELECT value FROM json_each(?))', list);
    void this.drain();
  }
  dropPosts(postIds: number[]) {
    if (!postIds.length) return;
    this.forget(this.sql.all<{ id: string }>('SELECT id FROM forum_images WHERE post_id IN (SELECT value FROM json_each(?))', JSON.stringify(postIds)).map((r) => r.id));
  }
  dropThread(threadId: number) {
    this.forget(this.sql.all<{ id: string }>('SELECT i.id FROM forum_images i JOIN forum_posts p ON p.id = i.post_id WHERE p.thread_id = ?', threadId).map((r) => r.id));
  }
  /* an account deleted: everything it uploaded (what it posted as TagBalls stays the site's: forum.ts erase moves those
     first), and its upload times */
  eraseUser(uid: number) {
    this.forget(this.sql.all<{ id: string }>('SELECT id FROM forum_images WHERE user_id = ?', uid).map((r) => r.id));
    this.sql.run('DELETE FROM forum_image_uses WHERE user_id = ?', uid);
    /* staff who removed images: the removals stay, not who made them (the staff log in World keeps that) */
    this.sql.run('UPDATE forum_images SET removed_by = NULL WHERE removed_by = ?', uid);
  }
  exportOf(uid: number) {
    return this.sql.all<ImageRow>('SELECT id, post_id, type, size, w, h, at, state FROM forum_images WHERE user_id = ? ORDER BY at', uid)
      .map((r) => ({ id: r.id, post: r.post_id, type: r.type, bytes: r.size, width: r.w, height: r.h, at: r.at, ...(r.state === 'removed' ? { removed: true } : { address: forumImgUrl(r.id) }) }));
  }

  /* staff: the image off its post, its bytes gone, its file never again */
  removeByStaff(id: string, by: number, reason: string, now: number): boolean {
    const r = this.row(id);
    if (!r || r.state !== '') return false;
    const n = this.sql.run("UPDATE forum_images SET state = 'removed', removed_at = ?, removed_by = ?, reason = ? WHERE id = ? AND state = ''", now, by, reason.slice(0, 300), id).changes;
    if (!n) return false;
    this.sql.run('INSERT OR IGNORE INTO forum_image_blocked (hash, at) VALUES (?, ?)', r.hash, now);
    this.sql.run('INSERT OR IGNORE INTO forum_image_gone (id) VALUES (?)', id);
    void this.drain();
    return true;
  }

  /* uploads never put on a post, a day on: gone (at most once a minute, a few hundred at a time) */
  sweep(now: number) {
    if (now < this.nextSweep) return;
    this.nextSweep = now + 60_000;
    this.forget(this.sql.all<{ id: string }>('SELECT id FROM forum_images WHERE post_id IS NULL AND at < ? ORDER BY at LIMIT 300', now - LOOSE_MS).map((r) => r.id));
    this.sql.run('DELETE FROM forum_image_uses WHERE at < ?', now - DAY);
    void this.drain();
  }

  /* the bytes waiting to be deleted, deleted (tests await it) */
  drain(): Promise<void> {
    if (this.draining) return this.draining;
    const run = (async () => {
      try {
        for (;;) {
          const ids = this.sql.all<{ id: string }>('SELECT id FROM forum_image_gone LIMIT 100').map((r) => r.id);
          if (!ids.length) break;
          for (const id of ids) {
            await this.store.delete(id);
            /* (a row that won't go stops the loop rather than spinning on it) */
            if (!this.sql.run('DELETE FROM forum_image_gone WHERE id = ?', id).changes) return;
          }
        }
      } catch (e) {
        console.error('forum image drain', e);
      }
    })();
    /* (cleared once it ends, never before it is kept: an empty queue ends at once) */
    const p = run.finally(() => {
      if (this.draining === p) this.draining = null;
    });
    this.draining = p;
    return p;
  }

  /* the file, to someone allowed (forum.ts decides who) */
  async response(r: ImageRow, head: boolean): Promise<Response> {
    const bytes = r.state === '' ? await this.store.get(r.id) : null;
    if (!bytes) return notHere();
    return new Response(head ? null : (bytes as Uint8Array<ArrayBuffer>), {
      status: 200,
      headers: {
        'content-type': FORUM_IMG_MIME[r.type] ?? 'application/octet-stream',
        'content-length': String(bytes.length),
        'cache-control': 'private, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
        'content-disposition': `inline; filename="image.${r.type === 'jpeg' ? 'jpg' : 'webp'}"`,
        'cross-origin-resource-policy': 'same-origin',
        'referrer-policy': 'no-referrer',
      },
    });
  }
}

export const notHere = () =>
  new Response(JSON.stringify({ error: 'That image isn’t here.' }), { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

