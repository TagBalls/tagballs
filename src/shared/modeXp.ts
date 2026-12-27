import type { ModeResult } from './modes';
import { MINI_BY_ID } from './minis';

const MODE_XP = {
  /* 1st, 2nd, 3rd */
  place: [25, 12, 6],
  /* a race finished */
  finish: 10,
  /* each round won (Knockout, Light trails) */
  round: 6,
  /* Infection: still a survivor at the end */
  survived: 15,
  /* co-op: the dungeon or boss beaten, and each room cleared on the way */
  cleared: 25,
  room: 5,
  /* Endless: each map cleared */
  endlessMap: 8,
} as const;

/* a game that counts for your rating (records.ts: rated for you, shared/rated.ts): this share of the base XP on top */
export const RANKED_XP = 0.25;

/* the least a player must play of a mode game (mini-games, races, rounds) for it to count: their rounds are short */
export const MODE_MIN_SECS = 15;

export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/* 1st, 2nd or 3rd of everyone in the result (rows with a place): none for last, or when everyone tied for first */
function placeLine(rows: readonly { id: number; place?: number }[], id: number): [string, number] | null {
  const p = rows.find((r) => r.id === id)?.place;
  if (!p || rows.length < 2) return null;
  if (p === 1 && rows.every((r) => r.place === 1)) return null;
  if (p > 1 && !rows.some((r) => (r.place ?? Infinity) > p)) return null;
  const xp = MODE_XP.place[p - 1];
  return xp ? [`${ordinal(p)} place`, xp] : null;
}

/* The mode's lines for player `id`, and whether the team Win line stays (false in free-for-all and co-op games).
   `ffa`: the room says the race was everyone for themselves (raceTeams off). */
export function modeXp(mode: ModeResult | undefined, id: number, o: { ffa?: boolean } = {}): { parts: [string, number][]; teamWin: boolean } {
  const parts: [string, number][] = [];
  if (!mode) return { parts, teamWin: true };
  const push = (l: [string, number] | null) => {
    if (l && l[1]) parts.push(l);
  };
  if (mode.k === 'mini') {
    if (MINI_BY_ID[mode.id]?.coop) {
      const mine = mode.rows.find((r) => r.id === id);
      if (mine?.place === 1) push(['Cleared it', MODE_XP.cleared]);
      if (mine && mode.rooms) push([`Rooms cleared × ${mode.rooms}`, mode.rooms * MODE_XP.room]);
      return { parts, teamWin: false };
    }
    if (mode.teams) return { parts, teamWin: true };
    push(placeLine(mode.rows, id));
    return { parts, teamWin: false };
  }
  if (mode.k === 'race') {
    const mine = mode.rows.find((r) => r.id === id);
    if (mine && (mine.place !== undefined || mine.time !== undefined)) push(['Finished the race', MODE_XP.finish]);
    if (o.ffa) {
      push(placeLine(mode.rows, id));
      return { parts, teamWin: false };
    }
    return { parts, teamWin: true };
  }
  /* Reach the goal (shared/goal.ts): everyone on their own, like a solo race */
  if (mode.k === 'goal') {
    const mine = mode.rows.find((r) => r.id === id);
    if (mine && (mine.place !== undefined || mine.best !== undefined)) push(['Reached the goal', MODE_XP.finish]);
    push(placeLine(mode.rows, id));
    return { parts, teamWin: false };
  }
  if (mode.k === 'knock' || mode.k === 'trails') {
    const n = Math.max(0, Math.floor(mode.wins[id] ?? 0));
    if (n) push([`Rounds won × ${n}`, n * MODE_XP.round]);
    return { parts, teamWin: mode.k === 'trails' || mode.teams };
  }
  if (mode.k === 'infect') {
    if (mode.left.includes(id)) push(['Survived', MODE_XP.survived]);
    return { parts, teamWin: true };
  }
  return { parts, teamWin: true };
}

