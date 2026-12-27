import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import { limited } from './auth';
import { blockedText } from './wordfilter';
import { isMuted, MUTED_MSG } from './moderation';
import { can, logStaff, rolesOf } from './staff';
import { notify } from './notify';
import { kidMayRead } from './kidText';
import { BIO_MAX, cleanBio } from '../shared/bio';
import { decodeParam, badParam } from './decodeParam';

export function bioSchema(sql: Sql) {
  try {
    sql.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''");
  } catch {
    /* already there */
  }
}

export const bioOf = (u: UserRow) => String((u as UserRow & { bio?: string | null }).bio ?? '');

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/* A bio as typed: the cleaned text, or why it can't be saved. */
function checkBio(v: unknown): { bio: string } | { error: string } {
  const bio = cleanBio(v);
  if (bio.length > BIO_MAX) return { error: `Bios are up to ${BIO_MAX} characters.` };
  if (bio && blockedText(bio)) return { error: 'That can’t be posted.' };
  return { bio };
}

export async function bioRoute(db: Db, user: UserRow | null, req: Request, path: string): Promise<Response | null> {
  if (path !== '/api/bio' && !path.startsWith('/api/bio/')) return null;
  const sql = db.sql;
  const body = async () => {
    const text = await req.text();
    if (text.length > 4000) return {};
    try {
      return JSON.parse(text || '{}') as Record<string, unknown>;
    } catch {
      return {};
    }
  };

  if (path === '/api/bio') {
    if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
    if (!user) return json(401, { error: 'Sign in first.' });
    const r = checkBio((await body()).bio);
    if ('error' in r) return json(400, r);
    if (r.bio && isMuted(user)) return json(403, { error: MUTED_MSG });
    if (r.bio === bioOf(user)) return json(200, { bio: r.bio });
    if (limited(`bio:${user.id}`, limit('bio.bio.count'), limit('bio.bio.ms'))) return json(429, { error: 'Wait a few minutes.' });
    sql.run('UPDATE users SET bio = ? WHERE id = ?', r.bio, user.id);
    return json(200, { bio: r.bio });
  }

  const m = /^\/api\/bio\/([^/]+)(\/clear)?$/.exec(path);
  if (!m) return json(404, { error: 'Not found.' });
  const name = decodeParam(m[1]);
  if (name === null) return badParam();
  const target = db.userByName(name);
  if (!target) return json(404, { error: 'No player by that name.' });
  /* an under-13 viewer reads no words another account typed (kidText.ts): the bio is empty to them */
  if (!m[2]) return req.method === 'GET' ? json(200, { bio: user && !kidMayRead(sql, user, target.id, 'text') ? '' : bioOf(target) }) : json(405, { error: 'Use GET.' });

  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  if (!user || !can(sql, user, 'moderate')) return json(403, { error: 'Moderators only.' });
  const admin = can(sql, user, 'admin');
  if (target.id !== user.id && !admin && (can(sql, target, 'admin') || rolesOf(sql, target.id).length)) return json(403, { error: 'Moderators can’t act on staff.' });
  const was = bioOf(target);
  if (!was) return json(200, { bio: '' });
  sql.run("UPDATE users SET bio = '' WHERE id = ?", target.id);
  logStaff(sql, user, 'clear bio', { kind: 'user', ref: target.name, name: target.name, userId: target.id }, `was “${was.replace(/\s+/g, ' ').slice(0, 120)}”`);
  if (target.id !== user.id) notify(sql, target.id, 'notice', null, { text: 'A moderator cleared your bio.' });
  return json(200, { bio: '' });
}
