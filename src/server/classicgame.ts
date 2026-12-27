import { limit } from './limits';
import { limited } from './auth';
import type { Db, Sql, UserRow } from './db';
import { saveTpSnapshot, tpLegacySchema } from './tpLegacySnap';
import { communityNameChanged } from './communities';
import { clanNameChanged } from './clans';

const STEP_MS = 5 * 60_000;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function classicgameSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS classicgame_links (user_id INTEGER PRIMARY KEY, profile_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, verified INTEGER NOT NULL)');
  /* added later: the name it had when verified (name is the latest one we've seen), and when we last looked */
  for (const col of ['verified_name TEXT', 'checked INTEGER NOT NULL DEFAULT 0']) {
    try {
      sql.exec(`ALTER TABLE classicgame_links ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  sql.exec('UPDATE classicgame_links SET verified_name = name WHERE verified_name IS NULL');
  tpLegacySchema(sql);
}

interface ClassicgameLink { id: string; name: string; verifiedName: string; verified: number; checked: number }

export function classicgameOf(sql: Sql, userId: number): ClassicgameLink | null {
  const r = sql.get<{ profile_id: string; name: string; verified_name: string | null; verified: number; checked: number }>('SELECT profile_id, name, verified_name, verified, checked FROM classicgame_links WHERE user_id = ?', userId);
  return r ? { id: r.profile_id, name: r.name, verifiedName: r.verified_name ?? r.name, verified: r.verified, checked: r.checked || r.verified } : null;
}

async function refreshName(sql: Sql, userId: number): Promise<{ link: ClassicgameLink | null; note?: string }> {
  const link = classicgameOf(sql, userId);
  if (!link) return { link: null };
  const prof = await fetchProfile(link.id);
  if (!prof) return { link, note: `Couldn’t reach ClassicGame. Your linked name stays ${link.name}.` };
  /* linked before legacy snapshots: take it now (once; never refreshed) */
  saveTpSnapshot(sql, link.id, prof.raw);
  if (prof.name !== link.name) {
    const holder = classicgameNameOwner(sql, prof.name);
    if (holder !== null && holder !== userId) {
      sql.run('UPDATE classicgame_links SET checked = ? WHERE user_id = ?', Date.now(), userId);
      return { link: classicgameOf(sql, userId), note: `Another account holds ${prof.name}. Your linked name stays ${link.name}.` };
    }
  }
  sql.run('UPDATE classicgame_links SET name = ?, checked = ? WHERE user_id = ?', prof.name, Date.now(), userId);
  return { link: classicgameOf(sql, userId), note: prof.name !== link.name ? `Updated to ${prof.name}.` : undefined };
}

/* an account is going: its link goes with it */
export function deleteClassicgameOf(sql: Sql, userId: number) {
  sql.run('DELETE FROM classicgame_links WHERE user_id = ?', userId);
}

/* names compare without case, spaces or punctuation: "F.a p" is "fap" */
const nameKey = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, '');

export function classicgameNameOwner(sql: Sql, name: string): number | null {
  const k = nameKey(name);
  if (!k) return null;
  for (const r of sql.all<{ user_id: number; name: string }>('SELECT user_id, name FROM classicgame_links')) if (nameKey(r.name) === k) return r.user_id;
  return null;
}
export const CLASSICGAME_NAME_MSG = 'That name belongs to a verified ClassicGame player.';

/* A profile link (…/profiles/<id>) or the bare 24-character id. */
function profileIdFrom(input: string) {
  const m = /([0-9a-f]{24})/i.exec(String(input ?? '').trim());
  return m ? m[1].toLowerCase() : null;
}

interface Pending {
  profileId: string;
  name: string;
  /* every flair seen so far, the one it had at the start first */
  seen: string[];
  /* 1: waiting for the first change, 2: for the second */
  step: 1 | 2;
  expires: number;
}
/* Checks in progress, by user. They last minutes, so memory is enough: if the server restarts, you start again. */
const pending = new Map<number, Pending>();

const NONE = 'none';
async function fetchProfile(id: string): Promise<{ name: string; flair: string; raw: unknown } | null> {
  try {
    /* a fresh copy every time, so a cached page can't hide the change you just made */
    const r = await fetch(`https://classicgame.example/profiles/${id}?t=${Date.now()}`, {
      headers: { accept: 'application/json', 'user-agent': 'TagBalls account linking' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const data = (await r.json()) as unknown;
    const p = (Array.isArray(data) ? data[0] : data) as { _id?: string; reservedName?: string; name?: string; selectedFlair?: string | null } | undefined;
    if (!p || typeof p !== 'object' || (p._id && p._id !== id)) return null;
    const name = String(p.reservedName || p.name || '').slice(0, 40);
    if (!name) return null;
    return { name, flair: p.selectedFlair ? String(p.selectedFlair) : NONE, raw: data };
  } catch {
    return null;
  }
}

/* "special.fossil" → "Fossil" */
const flairLabel = (f: string) => (f === NONE ? 'no flair' : (f.split('.').pop() ?? f).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase()));

const pendingOut = (p: Pending | undefined) =>
  p && p.expires > Date.now()
    ? { profileId: p.profileId, name: p.name, step: p.step, current: flairLabel(p.seen[p.seen.length - 1]), used: p.seen.map(flairLabel), expires: p.expires }
    : null;

export async function classicgameRoute(ctx: { db: Db; user: UserRow | null }, req: Request, path: string): Promise<Response | null> {
  if (path !== '/api/classicgame' && !path.startsWith('/api/classicgame/')) return null;
  const { db, user } = ctx;
  const sql = db.sql;
  if (!user) return json(401, { error: 'Sign in to link a ClassicGame account.' });
  const method = req.method;

  if (path === '/api/classicgame' && method === 'GET') {
    let link = classicgameOf(sql, user.id);
    if (link && Date.now() - link.checked > 86_400_000) link = (await refreshName(sql, user.id)).link;
    return json(200, { link, pending: pendingOut(pending.get(user.id)) });
  }

  if (path === '/api/classicgame/refresh' && method === 'POST') {
    if (limited(`classicgame-refresh:${user.id}`, limit('classicgame.classicgame-refresh.count'), limit('classicgame.classicgame-refresh.ms'))) return json(429, { error: 'Refreshed a lot just now. Try later.' });
    const r = await refreshName(sql, user.id);
    if (!r.link) return json(400, { error: 'No ClassicGame account linked.' });
    return json(200, r);
  }

  if (path === '/api/classicgame' && method === 'DELETE') {
    deleteClassicgameOf(sql, user.id);
    pending.delete(user.id);
    return json(200, { link: null });
  }

  if (path === '/api/classicgame/start' && method === 'POST') {
    if (limited(`classicgame-start:${user.id}`, limit('classicgame.classicgame-start.count'), limit('classicgame.classicgame-start.ms'))) return json(429, { error: 'Too many tries. Wait a while and start again.' });
    let b: { profile?: unknown } = {};
    try { b = await req.json(); } catch { /* empty */ }
    const id = profileIdFrom(String(b.profile ?? ''));
    if (!id) return json(400, { error: 'Paste your ClassicGame profile link (classicgame.example/profile/…).' });
    const holder = sql.get<{ user_id: number }>('SELECT user_id FROM classicgame_links WHERE profile_id = ?', id);
    if (holder && holder.user_id !== user.id) return json(409, { error: 'That ClassicGame account is already verified on another TagBalls account.' });
    const prof = await fetchProfile(id);
    if (!prof) return json(502, { error: 'Couldn’t read that ClassicGame profile. Check the link and try again.' });
    const p: Pending = { profileId: id, name: prof.name, seen: [prof.flair], step: 1, expires: Date.now() + STEP_MS };
    pending.set(user.id, p);
    return json(200, { pending: pendingOut(p) });
  }

  if (path === '/api/classicgame/check' && method === 'POST') {
    if (limited(`classicgame-check:${user.id}`, limit('classicgame.classicgame-check.count'), limit('classicgame.classicgame-check.ms'))) return json(429, { error: 'Checking too often. Wait a minute.' });
    const p = pending.get(user.id);
    if (!p) return json(400, { error: 'Start by pasting your profile link.' });
    if (p.expires <= Date.now()) {
      pending.delete(user.id);
      return json(410, { error: 'Time’s up. Start again.' });
    }
    const prof = await fetchProfile(p.profileId);
    if (!prof) return json(502, { error: 'Couldn’t reach ClassicGame. Try Check again.' });
    /* only a flair it hasn't had yet counts: switching back to an earlier one proves nothing */
    if (p.seen.includes(prof.flair)) return json(200, { pending: pendingOut(p), same: true });
    p.seen.push(prof.flair);
    if (p.step === 1) {
      p.step = 2;
      p.expires = Date.now() + STEP_MS;
      return json(200, { pending: pendingOut(p) });
    }
    /* proven: the profile is yours */
    pending.delete(user.id);
    const holder = sql.get<{ user_id: number }>('SELECT user_id FROM classicgame_links WHERE profile_id = ?', p.profileId);
    if (holder && holder.user_id !== user.id) return json(409, { error: 'That ClassicGame account is already verified on another TagBalls account.' });
    const nameHolder = classicgameNameOwner(sql, prof.name);
    if (nameHolder !== null && nameHolder !== user.id) return json(409, { error: 'Another account already verified a ClassicGame player by that name.' });
    sql.run('DELETE FROM classicgame_links WHERE user_id = ?', user.id);
    sql.run('INSERT INTO classicgame_links (user_id, profile_id, name, verified, verified_name, checked) VALUES (?, ?, ?, ?, ?, ?)', user.id, p.profileId, prof.name, Date.now(), prof.name, Date.now());
    saveTpSnapshot(sql, p.profileId, prof.raw);
    /* the name is theirs now: nobody else shows it as a display name */
    const k = nameKey(prof.name);
    for (const o of sql.all<{ id: number; display_name: string }>('SELECT id, display_name FROM users WHERE display_name IS NOT NULL AND id != ?', user.id)) {
      if (nameKey(o.display_name) === k) {
        sql.run('UPDATE users SET display_name = NULL WHERE id = ?', o.id);
        communityNameChanged(sql, o.id);
        clanNameChanged(sql, o.id);
      }
    }
    return json(200, { link: classicgameOf(sql, user.id) });
  }

  return json(404, { error: 'Not found.' });
}
