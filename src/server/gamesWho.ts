import type { Db, UserRow } from './db';
import { IN_JSON, jsonList } from './sqlChunks';
import { choice } from './privacyChoices';
import { viewOf, type WhoPerson, type WhoView } from '../shared/gamesWho';

/* what a room reports for each player: name, team, account id, flair, bot, bot level */
export interface WhoIn {
  n: string;
  t: number;
  u?: number;
  f?: string;
  b?: 1;
  l?: string;
}
const WHO_MAX = 40;

type PlayerIn = { name: string; team: number; userId: number | null; flair: string | null; bot?: unknown; spare?: boolean };
export function whoOf<P extends PlayerIn>(room: { players: Map<number, P>; shownBotLevel(p: P): string | undefined }): WhoIn[] {
  const out: WhoIn[] = [];
  for (const p of room.players.values()) {
    if (p.spare) continue;
    const l = p.bot ? room.shownBotLevel(p) : undefined;
    out.push({ n: p.name, t: p.team, ...(p.userId !== null && !p.bot ? { u: p.userId } : {}), ...(p.flair ? { f: p.flair } : {}), ...(p.bot ? { b: 1 as const, ...(l ? { l } : {}) } : {}) });
    if (out.length >= WHO_MAX) break;
  }
  return out;
}

export function cleanWho(raw: unknown): WhoIn[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WhoIn[] = [];
  for (const x of raw.slice(0, WHO_MAX)) {
    if (!x || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>;
    if (typeof r.n !== 'string' || !Number.isInteger(r.t)) continue;
    out.push({
      n: r.n.slice(0, 40), t: Math.max(0, Math.min(8, r.t as number)),
      ...(Number.isInteger(r.u) ? { u: r.u as number } : {}),
      ...(typeof r.f === 'string' && r.f.length <= 40 ? { f: r.f } : {}),
      ...(r.b === 1 ? { b: 1 as const, ...(typeof r.l === 'string' && r.l.length <= 20 ? { l: r.l } : {}) } : {}),
    });
  }
  return out;
}

/* Who can see when I'm online (privacyChoices.ts; Nobody under 13): Everyone, or Friends and the viewer is one */
const showsTo = (u: UserRow, friend: boolean) => {
  const who = choice(u, 'onlineWho');
  return who === 'everyone' || (who === 'friends' && friend);
};

/* the game's people as this viewer may see them (staff: every name) */
export function whoView(db: Db, viewer: UserRow | null, staff: boolean, who: readonly WhoIn[]): WhoView {
  const sql = db.sql;
  const ids = [...new Set(who.filter((w) => w.u !== undefined).map((w) => w.u!))];
  const users = new Map<number, UserRow>();
  if (ids.length) for (const u of sql.all<UserRow>(`SELECT * FROM users WHERE id IN ${IN_JSON}`, jsonList(ids))) users.set(u.id, u);
  let friends = new Set<number>(), blockedMe = new Set<number>();
  if (viewer && ids.length) {
    friends = new Set(sql.all<{ id: number }>(`SELECT friend_id id FROM friends WHERE user_id = ? AND friend_id IN ${IN_JSON}`, viewer.id, jsonList(ids)).map((r) => r.id));
    blockedMe = new Set(sql.all<{ id: number }>(`SELECT user_id id FROM blocks WHERE blocked_id = ? AND user_id IN ${IN_JSON}`, viewer.id, jsonList(ids)).map((r) => r.id));
  }
  const people: WhoPerson[] = who.map((w) => {
    if (w.b) return { name: w.n, team: w.t, bot: true, ...(w.l ? { level: w.l } : {}) };
    const u = w.u !== undefined ? users.get(w.u) : undefined;
    if (w.u === undefined || !u) return { name: w.n, team: w.t, flair: w.f ?? null, guest: true };
    if (viewer && u.id === viewer.id) return { name: w.n, team: w.t, flair: w.f ?? null, user: u.name, you: true };
    const hidden = !staff && (!showsTo(u, friends.has(u.id)) || blockedMe.has(u.id));
    if (hidden) return { name: 'Player', team: w.t, anon: true };
    return { name: w.n, team: w.t, flair: w.f ?? null, user: u.name, ...(friends.has(u.id) ? { friend: true as const } : {}) };
  });
  return viewOf(people);
}
