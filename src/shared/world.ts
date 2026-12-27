import type { MapDef } from './map';

export type DoorOut = 'n' | 's' | 'e' | 'w';
/* where a door leads: another hangout map (arriving at its door), a home (World checks its door rule), Homes street,
   or wherever my group's leader is */
type DoorTo = { map: string; door: string } | { home: 'mine' | string } | { street: true } | { group: true };
export interface Door { id: string; at: [number, number]; out: DoorOut; to: DoorTo; label?: string }

/* a door id: lowercase letters, digits and dashes, 1 to 24 (server-rs door.rs door_id_ok) */
export const DOOR_ID = /^[a-z0-9-]{1,24}$/;
const DOOR_DWELL_MS = 1000;
export interface Dwell { door: string; since: number }
export function dwellStep(prev: Dwell | null, on: string | null, now: number, refused: string, movedAt: number): { dwell: Dwell | null; go: boolean; p: number } {
  if (!on || on === refused) return { dwell: null, go: false, p: 0 };
  if (!(prev && prev.door === on) && !(now - movedAt <= DOOR_DWELL_MS)) return { dwell: null, go: false, p: 0 };
  const dwell = prev && prev.door === on ? prev : { door: on, since: now };
  const p = Math.min(1, Math.max(0, (now - dwell.since) / DOOR_DWELL_MS));
  return { dwell, go: p >= 1, p };
}

const HOME_MAP_PREFIX = 'place-';
export const isHomeMap = (id: string | null | undefined): boolean => typeof id === 'string' && id.startsWith(HOME_MAP_PREFIX) && id.length <= 40;

/* the fade out before the move and in after it (ms) */
export const DOOR_FADE_MS = 150;
/* a door id kept for the join to the room it leads to, this long (ms): World's join and the first dial */
export const DOOR_KEEP_MS = 20_000;
const HANG_SIDE = 16;
const HANG_SIDE_MAX = 24;
/* a small map keeps this much open floor a person (tiles) before it gets more than 12 a side: the Plaza (242 open tiles)
   and the Garden (148) stay at 24 people, every other Hangout map takes HANG_SIDE */
const HANG_TILES_PER = 10;
/* the open tiles of a map: every tile but walls and the void outside them */
const openTiles = (def: Pick<MapDef, 'tiles'> | null | undefined): number => {
  let n = 0;
  for (const row of def?.tiles ?? []) for (const ch of row) if (ch !== '#' && ch !== ' ') n++;
  return n;
};
/* the seats a side to ask for a Hangout room on this map: HANG_SIDE, or fewer on a small map (never under 12, today's) */
export function hangSideFor(def: Pick<MapDef, 'tiles'> | null | undefined): number {
  return Math.min(HANG_SIDE, HANG_SIDE_MAX, Math.max(12, Math.floor(openTiles(def) / (2 * HANG_TILES_PER))));
}
/* the people in one copy of a world map or Hangouts place: both sides' seats at World's ask (HANG_SIDE) */
export const WORLD_COPY_CAP = HANG_SIDE * 2;
/* a copy whose room seats 8 a side or that has not reported yet: filled to this */
export const WORLD_COPY_CAP_OLD = 16;
/* the people World puts in a copy whose room reports `teamSize` a side: both sides' seats, never past WORLD_COPY_CAP;
   nothing reported yet: WORLD_COPY_CAP_OLD (World never sends more people than an older room seats) */
export function copyCap(teamSize: number | undefined): number {
  const n = Math.floor(Number(teamSize) || 0) * 2;
  return n > 0 ? Math.min(WORLD_COPY_CAP, n) : WORLD_COPY_CAP_OLD;
}

const doorsOf = (def: Pick<MapDef, 'doors'> | null | undefined): readonly Door[] => def?.doors ?? [];
export const doorById = (def: Pick<MapDef, 'doors'> | null | undefined, id: string) => doorsOf(def).find((d) => d.id === id) ?? null;
/* the door on tile (x, y) in tiles (a ball's centre), or null */
export function doorAt(def: Pick<MapDef, 'doors'> | null | undefined, x: number, y: number): Door | null {
  const tx = Math.floor(x), ty = Math.floor(y);
  return doorsOf(def).find((d) => d.at[0] === tx && d.at[1] === ty) ?? null;
}
/* a door in the open: the tile behind it (away from its out side) is not a wall */
export function doorOpen(def: Pick<MapDef, 'tiles'> | null | undefined, d: Door): boolean {
  const [dx, dy] = d.out === 'n' ? [0, -1] : d.out === 'e' ? [1, 0] : d.out === 'w' ? [-1, 0] : [0, 1];
  const c = def?.tiles[d.at[1] - dy]?.[d.at[0] - dx];
  return c !== undefined && c !== '#';
}

/* a copy of a world map that a door may send a person into */
/* (cap: the people its room seats, copyCap; none: not reported yet, WORLD_COPY_CAP_OLD) */
export interface WorldCopy { code: string; humans: number; region?: string; users: readonly string[]; cap?: number }
/* the people a copy takes under a caller's cap: the smaller of that and its room's seats */
const roomIn = (c: WorldCopy, cap: number) => c.humans < Math.min(cap, c.cap ?? WORLD_COPY_CAP_OLD);
/* The copies with space in the order pickCopy tries them, each once (`with`, then those holding a friend, then the
   fullest, my region first): pickCopy's answer is the first of these without a blocked name, so the server reads blocks
   only for the copies it tries (server/world.ts; scripts/world-doors-cost-test.ts checks the two agree). */
export function pickOrder(copies: readonly WorldCopy[], o: { with?: string; friends?: ReadonlySet<string>; region?: string; cap?: number }): WorldCopy[] {
  const cap = o.cap ?? WORLD_COPY_CAP;
  const room = copies.filter((c) => roomIn(c, cap));
  const seen = new Set<WorldCopy>();
  const out: WorldCopy[] = [];
  const add = (c: WorldCopy | undefined) => c && !seen.has(c) && (seen.add(c), out.push(c));
  if (o.with) for (const c of room) if (c.code === o.with) add(c);
  if (o.friends?.size) for (const c of room) if (c.users.some((u) => o.friends!.has(u))) add(c);
  for (const c of [...room].sort((a, b) => Number(b.region === o.region) - Number(a.region === o.region) || b.humans - a.humans)) add(c);
  return out;
}
