/* The People sheet's words and ways in (ui/peoplePanel.tsx): where a group member or a friend is, in plain words, and
   the one way to get there, or in two or three words why there is none. Pure, for scripts/people-panel-test.ts.
   Every way in comes from the server (server/social.ts presenceOf and withWays, server/groups.ts paths): the page
   never makes a join path up, so a full game, a private game nobody listed, a ranked game under way or someone set
   Unavailable has none here either. */
import { MODE_LABEL, type MapMode } from '../../shared/mapModes';
import type { GroupGame, GroupMember } from '../../shared/groups';
import type { Friend, FriendGroup, Presence } from '../../shared/social';

export type PeopleWay =
  | { kind: 'path'; label: 'Join' | 'Spectate'; to: string }
  | { kind: 'place'; label: 'Join'; owner: string }
  | { kind: 'group'; label: 'Join group'; code: string };

export interface PeopleWhere {
  text: string;
  /* the dot: on the site, in a game, offline, Unavailable */
  dot: 'site' | 'game' | 'offline' | 'busy';
  way?: PeopleWay;
  /* why there's no way in, when the text doesn't already say it */
  why?: string;
}

const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

type GamePresence = Extract<Presence, { state: 'game' }>;

/* "Capture the flag on Pocket", or "In a game" when the server sends no mode */
function gameWhat(p: GamePresence): string {
  const mode = p.mode ? MODE_LABEL[p.mode as MapMode] ?? '' : '';
  return `${mode || 'In a game'}${p.map ? ` on ${p.map}` : ''}`;
}

/* The one way into someone's game, from what the server sent: Join with a free seat, else Spectate. A ranked game under
   way (a public room's rated game or a ranked-queue match) is never joined, only watched where the server sends a path.
   The server already sends no join for it; this keeps every page honest if one ever slips through. */
export const presenceJoin = (p: GamePresence): string | null => (p.join && !p.ranked && !p.busy ? p.join : null);
export const presenceWatch = (p: GamePresence): string | null => (p.watch && !p.busy ? p.watch : null);
export function presenceWay(p: GamePresence): { label: 'Join' | 'Spectate'; to: string } | null {
  const join = presenceJoin(p);
  if (join) return { label: 'Join', to: join };
  const watch = presenceWatch(p);
  return watch ? { label: 'Spectate', to: watch } : null;
}

/* a ranked game under way reads "Ranked: Capture the flag on Bulwark" on every page; null when it isn't one */
const rankedText = (p: GamePresence): string | null => (p.ranked && !p.busy && !p.place ? `Ranked: ${gameWhat(p)}` : null);

/* someone in a game, by what the server sent (never `here`: the caller checks that first) */
function inGame(p: GamePresence, name: string): PeopleWhere {
  if (p.busy) return { text: 'Unavailable', dot: 'busy' };
  if (p.place) return { text: same(p.place.owner, name) ? 'At their place' : `At ${p.place.owner}’s place`, dot: 'game', way: { kind: 'place', label: 'Join', owner: p.place.owner } };
  const way = presenceWay(p);
  /* a private game nobody listed: no path at all, and no map either (the server sends it; it's theirs to show); a
     ranked match's room from the ranked line is private too, but reads ranked */
  if (p.custom && !way && !p.ranked) return { text: 'In a private game', dot: 'game' };
  const text = rankedText(p) ?? gameWhat(p);
  if (way) return { text, dot: 'game', way: { kind: 'path', ...way } };
  return { text, dot: 'game', why: p.ranked ? 'Ranked game' : p.full ? 'Game full' : 'Can’t join' };
}

/* The three older pages word the same presence in their own short shapes, but every ranked and private-game decision
   comes from the functions above, so a ranked-queue match reads "Ranked: mode on map" (no Join, no Spectate) everywhere. */

/* the friends page's status line (ui/socialBits.tsx PresenceLine), game presence only */
export function gameStatusText(p: GamePresence): string {
  const ranked = rankedText(p);
  if (ranked) return ranked;
  const mode = p.mode ? MODE_LABEL[p.mode as MapMode] : '';
  return `${mode ? `In a game: ${mode}${p.map ? ` on ${p.map}` : ''}` : `In a game on ${p.map || 'a map'}`}${p.custom && !p.join ? ' (private)' : ''}`;
}

/* the chat panel's friend rows and a friend's card (ui/social.tsx friendWhere) */
export function chatWhereText(f: Pick<Friend, 'name' | 'presence' | 'group'>): string {
  const p = f.presence;
  if (p.state === 'game') {
    if (p.place) return same(p.place.owner, f.name) ? 'At their place' : `At ${p.place.owner}’s place`;
    return rankedText(p) ?? `${gameWhat(p)}${p.custom && !p.join ? ' (private)' : ''}`;
  }
  if (f.group) return `In ${f.group.name}`;
  return p.state === 'site' ? 'On the site' : 'Offline';
}

/* Home's friends strip (ui/homeFriends.tsx friendDoing) */
export function homeDoingText(f: Pick<Friend, 'name' | 'presence' | 'group'>): string {
  const p = f.presence;
  if (p.state !== 'offline' && p.busy) return 'Unavailable';
  if (p.state === 'game') {
    if (p.place) return same(p.place.owner, f.name) ? 'At their place' : `At ${p.place.owner}’s place`;
    return rankedText(p) ?? (p.custom && !p.join && !p.watch ? 'In a private game' : 'In a game');
  }
  if (f.group) return `In ${f.group.name}`;
  return 'Online';
}

/* a friend's own group, when they're in one and not in a game */
function inGroup(g: FriendGroup): PeopleWhere {
  return { text: `In ${g.name}`, dot: 'site', ...(g.open && g.code ? { way: { kind: 'group' as const, label: 'Join group' as const, code: g.code } } : {}) };
}

/* A member of your group. `here`: they're a player in the game you're in (by account, from the game's own list);
   `game`: the group's game, if it has one. Without `at` (hidden, a guest, or the sheet's first poll) only the coarse
   where the group page has always shown. */
export function memberWhere(m: Pick<GroupMember, 'name' | 'user' | 'where' | 'inGroupGame' | 'at'>, o: { here: boolean; game: GroupGame | null }): PeopleWhere {
  if (o.here) return { text: 'In this game', dot: 'game' };
  if (m.inGroupGame && o.game) return { text: 'In the group game', dot: 'game', way: { kind: 'path', label: 'Join', to: o.game.join } };
  if (m.at?.state === 'game') return inGame(m.at, m.user ?? m.name);
  const busy = m.at?.state === 'site' && m.at.busy;
  if (m.where === 'page') return { text: 'In the group lobby', dot: busy ? 'busy' : 'site' };
  if (busy) return { text: 'Unavailable', dot: 'busy' };
  if (m.where === 'game') return { text: 'In a game', dot: 'game' };
  return { text: 'On the site', dot: 'site' };
}

/* A friend (the friends list's presence, as /api/friends sends it) */
export function friendWhereOf(f: Pick<Friend, 'name' | 'presence' | 'group'>, o: { here: boolean }): PeopleWhere {
  const p = f.presence;
  if (p.state === 'offline') return { text: 'Offline', dot: 'offline' };
  if (o.here) return { text: 'In this game', dot: 'game' };
  if (p.state === 'game') return inGame(p, f.name);
  if (p.busy) return { text: 'Unavailable', dot: 'busy' };
  if (f.group) return inGroup(f.group);
  return { text: 'On the site', dot: 'site' };
}

/* friends on now, your group's members left out (they show above), in the server's order (in a game, then on) */
export function friendsOnline<F extends Pick<Friend, 'name' | 'presence'>>(friends: readonly F[], members: readonly Pick<GroupMember, 'user'>[]): F[] {
  const inGroup = new Set(members.flatMap((m) => (m.user ? [m.user.toLowerCase()] : [])));
  return friends.filter((f) => f.presence.state !== 'offline' && !inGroup.has(f.name.toLowerCase()));
}

/* friends shown at first, and per Show more */
export const PEOPLE_PER = 20;
