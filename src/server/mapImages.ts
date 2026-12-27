import { limit } from './limits';
import { IMG_MIME, IMG_PER_USER, imageProblem, imgIdOf, isImgId, sniffImage, type ImgType } from '../shared/mapImages';
import { MAP_PHOTOS_LIVE } from '../shared/mapPhotosLive';
import { limited } from './auth';
import type { Db, Sql, UserRow } from './db';
import { networkOf } from './maptests';
import { blobStore } from './replayShares';
import { can } from './staff';

/* every photo kept, bytes; past it, uploads wait */
const IMAGES_TOTAL_MAX = limit('mapImages.IMAGES_TOTAL_MAX');
const BODY_MAX = 420_000;
const blobId = (id: string) => `img-${id}`;

const json = (status: number, body: unknown, cache = 'no-store') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': cache } });

export function mapImagesSchema(sql: Sql) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS map_images (id TEXT PRIMARY KEY, user_id INTEGER, type TEXT NOT NULL, size INTEGER NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, created INTEGER NOT NULL, removed INTEGER NOT NULL DEFAULT 0, removed_at INTEGER, removed_by INTEGER)",
  );
  sql.exec('CREATE INDEX IF NOT EXISTS map_images_user ON map_images(user_id, created)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_images_created ON map_images(created)');
  /* who: 'u:<account id>' or 'n:<network>' for guests. map_id: where it was seen */
  sql.exec(
    "CREATE TABLE IF NOT EXISTS map_image_reports (id INTEGER PRIMARY KEY, image_id TEXT NOT NULL, who TEXT NOT NULL, map_id TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open')",
  );
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS map_image_reports_one ON map_image_reports(image_id, who) WHERE status = 'open'");
  sql.exec('CREATE INDEX IF NOT EXISTS map_image_reports_open ON map_image_reports(status, image_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS map_image_bans (user_id INTEGER PRIMARY KEY, at INTEGER NOT NULL, by INTEGER)');
}

/* account deleted: its photos stay on the maps that use them, no longer tied to it */
export function deleteImagesOf(sql: Sql, userId: number) {
  sql.run('UPDATE map_images SET user_id = NULL WHERE user_id = ?', userId);
  sql.run('DELETE FROM map_image_bans WHERE user_id = ?', userId);
}

class ImageError extends Error {
  constructor(msg: string, readonly status = 400) {
    super(msg);
  }
}

async function sha256Hex(b: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>));
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function fromBase64(s: unknown): Uint8Array | null {
  if (typeof s !== 'string' || !s || s.length > BODY_MAX) return null;
  try {
    const bin = atob(s.replace(/^data:image\/[a-z]+;base64,/, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

const imageBanned = (sql: Sql, userId: number) => !!sql.get('SELECT 1 FROM map_image_bans WHERE user_id = ?', userId);

/* Keeps an uploaded photo. The same file again is the same photo. */
async function saveImage(sql: Sql, user: UserRow, file: Uint8Array, now = Date.now()) {
  if (imageBanned(sql, user.id)) throw new ImageError('You can’t upload photos.', 403);
  const bad = imageProblem(file);
  if (bad) throw new ImageError(bad);
  const s = sniffImage(file)!;
  const id = imgIdOf(await sha256Hex(file), file.length);
  const had = sql.get<{ removed: number; w: number; h: number }>('SELECT removed, w, h FROM map_images WHERE id = ?', id);
  if (had?.removed) throw new ImageError('That image was removed and can’t be used.', 403);
  if (had) return { id, size: file.length, w: had.w, h: had.h, existed: true };
  if (limited(`img-gap:${user.id}`, limit('mapImages.img-gap.count'), limit('mapImages.img-gap.ms')) || limited(`img:${user.id}`, limit('mapImages.img.count'), limit('mapImages.img.ms'))) throw new ImageError('Slow down a little.', 429);
  const n = sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_images WHERE user_id = ?', user.id)?.n ?? 0;
  if (n >= IMG_PER_USER) throw new ImageError(`Your account holds ${IMG_PER_USER} photos.`, 409);
  const total = sql.get<{ n: number }>('SELECT COALESCE(SUM(size), 0) n FROM map_images WHERE removed = 0')?.n ?? 0;
  if (total + file.length > IMAGES_TOTAL_MAX) throw new ImageError('Photo storage is full right now. Try again later.', 503);
  blobStore.put(sql, blobId(id), file);
  sql.run('INSERT INTO map_images (id, user_id, type, size, w, h, created) VALUES (?, ?, ?, ?, ?, ?, ?)', id, user.id, s.type, file.length, s.w, s.h, now);
  return { id, size: file.length, w: s.w, h: s.h, existed: false };
}

export function liveImages(sql: Sql, ids: string[]): string[] {
  const list = [...new Set(ids.filter(isImgId))].slice(0, 80);
  if (!list.length) return [];
  return sql.all<{ id: string }>('SELECT id FROM map_images WHERE removed = 0 AND id IN (SELECT value FROM json_each(?))', JSON.stringify(list)).map((r) => r.id);
}

/* anyone can report a photo; one open report per account (or network, for guests) */
function reportImage(sql: Sql, id: string, who: string, mapId: string, now = Date.now()): string | null {
  const row = sql.get<{ removed: number }>('SELECT removed FROM map_images WHERE id = ?', id);
  if (!row) return 'No such photo.';
  if (row.removed) return null;
  const m = /^[A-Za-z0-9_-]{1,60}$/.test(mapId) ? mapId : '';
  const had = sql.run("UPDATE map_image_reports SET at = ?, map_id = CASE WHEN ? = '' THEN map_id ELSE ? END WHERE image_id = ? AND who = ? AND status = 'open'", now, m, m, id, who).changes;
  if (!had) sql.run('INSERT INTO map_image_reports (image_id, who, map_id, at) VALUES (?, ?, ?, ?)', id, who, m, now);
  return null;
}

interface ImagesCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
  mapName: (id: string) => string | null;
}

export async function mapImagesRoute(ctx: ImagesCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  if (path !== '/api/map-images' && !path.startsWith('/api/map-images/')) return null;
  try {
    return await route(ctx, req, path, url);
  } catch (e) {
    if (e instanceof ImageError) return json(e.status, { error: e.message });
    throw e;
  }
}

async function readBody(req: Request, max: number): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > max) throw new ImageError('That image is too big.', 413);
  try {
    const v = JSON.parse(text || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

async function route({ db, user, ip, mapName }: ImagesCtx, req: Request, path: string, url: URL): Promise<Response> {
  const sql = db.sql;
  const method = req.method;
  /* photos are off for now (shared/mapPhotosLive.ts): no new uploads; serving, reports and the admin list still work */
  if (!MAP_PHOTOS_LIVE && method === 'POST' && path === '/api/map-images') return json(403, { error: 'Photos are off for now.' });
  const staff = !!user && (can(sql, user, 'maps') || can(sql, user, 'moderate'));

  

  if (path === '/api/map-images') {
    if (method === 'GET') {
      const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean).slice(0, 80);
      return json(200, { live: liveImages(sql, ids) });
    }
    if (method !== 'POST') return json(405, { error: 'Not allowed.' });
    if (!user) return json(401, { error: 'Sign in to add photos.' });
    const b = await readBody(req, BODY_MAX + 200);
    const file = fromBase64(b.file);
    if (!file) return json(400, { error: 'No image.' });
    return json(200, await saveImage(sql, user, file));
  }

  const m = /^\/api\/map-images\/([^/]+)(\/report)?$/.exec(path);
  if (!m || !isImgId(m[1])) return json(404, { error: 'Not found.' });
  const id = m[1];
  if (m[2]) {
    if (method !== 'POST') return json(405, { error: 'Not allowed.' });
    const who = user ? `u:${user.id}` : `n:${networkOf(ip || '0')}`;
    if (limited(`imgreport:${who}`, limit('mapImages.imgreport.count'), limit('mapImages.imgreport.ms'))) return json(429, { error: 'Too many reports. Wait a few minutes.' });
    const b = await readBody(req, 2000);
    const err = reportImage(sql, id, who, typeof b.mapId === 'string' ? b.mapId : '');
    return err ? json(404, { error: err }) : json(200, { ok: true });
  }
  if (method !== 'GET' && method !== 'HEAD') return json(405, { error: 'Not allowed.' });
  const row = sql.get<{ type: ImgType; removed: number }>('SELECT type, removed FROM map_images WHERE id = ?', id);
  const bytes = row && !row.removed ? blobStore.get(sql, blobId(id)) : null;
  if (!row || !bytes) return json(404, { error: 'That photo isn’t here.' }, 'public, max-age=300');
  return new Response(method === 'HEAD' ? null : (bytes as Uint8Array<ArrayBuffer>), {
    status: 200,
    headers: {
      'content-type': IMG_MIME[row.type] ?? 'application/octet-stream',
      'content-length': String(bytes.length),
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'",
    },
  });
}
