/* Where forum images' bytes live (server/forumImages.ts keeps what they are and who may see them). The one module to
   change for R2: a bucket's put/get/delete fit this interface as they are (every call is already awaited, and a
   delete that fails is tried again from the forum's queue, forum_image_gone). Until then: the forum object's own
   SQLite, one row an image (Cloudflare's SQLite holds up to 8 MB in one value; an image is at most 300 KB). */
import type { Sql } from './db';

export interface ForumImageStore {
  put(id: string, bytes: Uint8Array): Promise<void>;
  get(id: string): Promise<Uint8Array | null>;
  delete(id: string): Promise<void>;
}

export function sqlImageStore(sql: Sql): ForumImageStore {
  sql.exec('CREATE TABLE IF NOT EXISTS forum_image_bytes (id TEXT PRIMARY KEY NOT NULL, bytes BLOB NOT NULL)');
  return {
    async put(id, bytes) {
      sql.run('INSERT OR REPLACE INTO forum_image_bytes (id, bytes) VALUES (?, ?)', id, bytes);
    },
    /* node:sqlite gives Uint8Arrays, Durable Objects ArrayBuffers */
    async get(id) {
      const r = sql.get<{ bytes: ArrayBuffer | Uint8Array }>('SELECT bytes FROM forum_image_bytes WHERE id = ?', id);
      return r ? (r.bytes instanceof Uint8Array ? r.bytes : new Uint8Array(r.bytes)) : null;
    },
    async delete(id) {
      sql.run('DELETE FROM forum_image_bytes WHERE id = ?', id);
    },
  };
}
