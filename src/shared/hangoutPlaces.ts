
import { WORLD_COPY_CAP } from './world';

interface HangoutPlace {
  /* the address part (/api/hangouts/<id>/join) */
  id: string;
  /* its world map (shared/worldMaps.ts) */
  map: string;
  name: string;
  heightTop?: boolean;
}

export const HANGOUT_PLACES: readonly HangoutPlace[] = [
  { id: 'plaza', map: 'world-hangout-plaza', name: 'Plaza' },
  { id: 'playground', map: 'world-playground', name: 'Playground' },
  { id: 'rink', map: 'world-rink', name: 'Skate rink' },
  { id: 'treetop', map: 'world-treetop', name: 'Treetop' },
  { id: 'grapple-cave', map: 'world-grapple-cave', name: 'Grapple cave' },
  { id: 'thruster-sky', map: 'world-thruster-sky', name: 'Thruster sky' },
];
export const PLACE_BY_ID: Readonly<Record<string, HangoutPlace>> = Object.fromEntries(HANGOUT_PLACES.map((p) => [p.id, p]));
export const PLACE_BY_MAP: Readonly<Record<string, HangoutPlace>> = Object.fromEntries(HANGOUT_PLACES.map((p) => [p.map, p]));

/* strangers fill a copy to this; friends (and `with`: a group, a follow) to WORLD_COPY_CAP, so two
   spots stay for people joining a friend. A copy whose room seats fewer (a small map's 24, an older server's 24 or 16,
   shared/world.ts copyCap): strangers to two under its seats, placeStrangerCap */
const PLACE_FRIEND_SPOTS = 2;
export const PLACE_STRANGER_CAP = WORLD_COPY_CAP - PLACE_FRIEND_SPOTS;
export const placeStrangerCap = (cap: number) => Math.max(0, Math.min(PLACE_STRANGER_CAP, cap - PLACE_FRIEND_SPOTS));
/* at most this many people from one network in one copy (alts, a school): the next goes to another copy */
export const PLACE_NET_CAP = 10; /* example value */
export const PLACE_DEDICATED_MAX = 6;
/* the seat Go holds for the person it answered until they reach the room (ms): never shown in a count, and it lapses
   if they never come */
export const PLACE_HOLD_MS = 15_000;
/* someone World let into a copy, counted toward its caps until the room's report holds them or this passes (ms) */
export const PLACE_ARRIVE_MS = 20_000;
/* friends shown on a card */
export const PLACE_FACES = 5;
export const HANGOUTS_KEEP_MS = 5_000;

/* "Skate rink", "Skate rink 2": a copy's room title */
export const copyName = (name: string, n: number) => (n <= 1 ? name : `${name} ${n}`);
export function copyNumber(name: string, title: string | undefined): number {
  if (!title) return 0;
  if (title === name) return 1;
  const m = title.startsWith(`${name} `) ? /^\d{1,3}$/.exec(title.slice(name.length + 1)) : null;
  return m ? Number(m[0]) : 0;
}
/* the smallest copy number not taken */
export function freeCopyNumber(taken: Iterable<number>): number {
  const s = new Set(taken);
  let n = 1;
  while (s.has(n)) n++;
  return n;
}

/* one place as GET /api/hangouts answers it: people in each region's copies (copies with nobody are left out), the
   regions where it is full right now, and up to PLACE_FACES friends there (signed in; never an account under 13, one
   hidden from presence, or one blocked either way) */
export interface PlaceFace { name: string; displayName: string | null; flair: string | null; av?: string }
export interface PlaceCount { id: string; by: Record<string, number>; full: string[]; friends?: PlaceFace[] }
export interface HangoutsAnswer { places: PlaceCount[] }

