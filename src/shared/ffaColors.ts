import { TEAM_SPEC } from './constants';
import type { ModeState } from './modes';
import type { MapMode } from './map';
import type { PlayerInfo } from './protocol';
import { ruleValue, type Rules } from './rules';
import { goalOn } from './goal';
import { ffaOn } from './ballRules';

/* a team race (modes.ts raceTeams, the same rule): not imported from modes.ts, which brings the map script engine,
   terrain and the mini-games' state into every page's first load (avatar.tsx draws with these colors) */
const raceTeams = (r: Rules | undefined) => ruleValue(r, 'raceTeams') !== 0;

/* stand-in team ids: FFA_OWN + a slot of FFA_PALETTE (each their own), FFA_SAME + a slot (all the same: still one id
   each, so nobody reads as a teammate); far from real teams (0 to 4) */
export const FFA_OWN = 16, FFA_SAME = 128;
export interface FfaColor { key: string; name: string; c: string; dark: string; store?: true; style?: BallStyle; group?: BallGroup }
type BallStyle = { k: 'grad'; c1: string; c2: string; radial?: boolean } | { k: 'metal' } | { k: 'neon' } | { k: 'hue'; from: number; span: number; speed: number };
type BallGroup = 'flat' | 'pastel' | 'neon' | 'grad' | 'metal' | 'hue';
export const BALL_GROUPS: readonly { id: BallGroup; name: string }[] = [
  { id: 'flat', name: 'Colors' }, { id: 'pastel', name: 'Pastel' }, { id: 'neon', name: 'Neon' }, { id: 'grad', name: 'Gradients' }, { id: 'metal', name: 'Metallic' }, { id: 'hue', name: 'Shifting' },
];
/* #rrggbb from hue (degrees), saturation and lightness (0 to 1) */
export function hsl(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))).toString(16).padStart(2, '0');
  return `#${f(0)}${f(8)}${f(4)}`;
}
export const FFA_PALETTE: readonly FfaColor[] = [
  { key: 'color-1', name: 'Color 1', c: '#d9553a', dark: '#7a2e1f' },
  { key: 'color-2', name: 'Color 2', c: '#54deb0', dark: '#1f7a5c' },
  { key: 'color-3', name: 'Color 3', c: '#d93abf', dark: '#7a1f6b' },
  { key: 'color-4', name: 'Color 4', c: '#82de54', dark: '#3d7a1f' },
  { key: 'color-5', name: 'Color 5', c: '#553ad9', dark: '#2e1f7a' },
  { key: 'color-6', name: 'Color 6', c: '#deb054', dark: '#7a5c1f' },
  { key: 'color-7', name: 'Color 7', c: '#3abfd9', dark: '#1f6b7a' },
  { key: 'color-8', name: 'Color 8', c: '#de5482', dark: '#7a1f3d' },
  { key: 'color-9', name: 'Color 9', c: '#3ad955', dark: '#1f7a2e' },
  { key: 'color-10', name: 'Color 10', c: '#b054de', dark: '#5c1f7a' },
  { key: 'color-11', name: 'Color 11', c: '#bfd93a', dark: '#6b7a1f' },
  { key: 'color-12', name: 'Color 12', c: '#5482de', dark: '#1f3d7a' },
];
/* free for everyone: every color that isn't a store Ball color (the first FFA_FREE are also the ones a ball with no
   pick gets) */
export const ffaFree = (i: number) => i >= 0 && i < FFA_PALETTE.length && !FFA_PALETTE[i].store;
export const groupOf = (c: FfaColor): BallGroup => c.group ?? 'flat';
const FFA_BY_KEY: Record<string, number> = Object.fromEntries(FFA_PALETTE.map((c, i) => [c.key, i]));
export const ffaIndex = (key: unknown) => (typeof key === 'string' && Object.prototype.hasOwnProperty.call(FFA_BY_KEY, key) ? FFA_BY_KEY[key] : -1);
/* all the same: a violet that is neither team's red or blue nor the neutral flag's yellow */
const FFA_ONE = { c: '#9b7bff', dark: '#46309e' };

/* a stand-in team's colors, or null for a real team */
export function ffaShade(t: number): { c: string; dark: string } | null {
  if (t >= FFA_SAME) return FFA_ONE;
  if (t >= FFA_OWN) return FFA_PALETTE[(t - FFA_OWN) % FFA_PALETTE.length];
  return null;
}

/* a game played everyone for themselves: Knockout without teams, a race for yourself, a mini-game for everyone for
   themselves. (Light trails is played red against blue: the round goes to the last team in, so its colors stay.)
   teamRace: shared/modes.ts raceTeams; miniTeams: the mini-game's MiniDef.teams (types only here, so the renderer can
   import this without the mini-games) */
function ffaGame(mode: ModeState | undefined, mapMode: MapMode | undefined, teamRace: boolean, miniTeams: boolean | undefined) {
  if (mode?.k === 'knock') return !mode.teams;
  if (mapMode === 'race') return !teamRace;
  if (mapMode === 'mini') return miniTeams === false;
  return false;
}

/* The players as the renderer sees them in a free-for-all game: each player (not watching) wears a stand-in team.
   The room picks each ball's color (PlayerInfo.fc, ffaAssign: picks first, in join order); a player list without it
   (an older room, a replay) falls back to slots by id (id mod 12, the next free one on a clash, lowest id first), so
   everyone sees the same colors and a ball keeps its color when others join. Cached per source map and choice: no
   allocation on a frame that changes nothing. */
const cache = new WeakMap<ReadonlyMap<number, PlayerInfo>, { same: boolean; out: Map<number, PlayerInfo> }>();
export function ffaPlayers(players: Map<number, PlayerInfo>, same: boolean): Map<number, PlayerInfo> {
  const c = cache.get(players);
  if (c && c.same === same) return c.out;
  const ids = [...players.values()].filter((p) => p.team !== TEAM_SPEC).map((p) => p.id).sort((a, b) => a - b);
  const N = 12, used = new Set<number>(), slot = new Map<number, number>();
  for (const id of ids) {
    const fc = players.get(id)!.fc;
    if (typeof fc === 'number' && fc >= 0 && fc < FFA_PALETTE.length) {
      slot.set(id, fc);
      used.add(fc);
    }
  }
  for (const id of ids) {
    if (slot.has(id)) continue;
    let k = ((id % N) + N) % N;
    for (let i = 0; i < N && used.has(k); i++) k = (k + 1) % N;
    used.add(k);
    slot.set(id, k);
  }
  const out = new Map<number, PlayerInfo>();
  for (const [id, p] of players) {
    const k = slot.get(id);
    out.set(id, k === undefined ? p : { ...p, team: (same ? FFA_SAME : FFA_OWN) + k } as PlayerInfo);
  }
  cache.set(players, { same, out });
  return out;
}

/* ---------- the one rule for games without teams ---------- */

interface NoTeamFacts {
  mode?: ModeState;
  def?: { mode?: MapMode; id?: string; goal?: unknown } | null;
  /* the room's custom rules (private games only) */
  rules?: Rules;
  isPrivate?: boolean;
  sandbox?: boolean;
  /* the mini-game's MiniDef.teams */
  miniTeams?: boolean;
}
export function noTeamGame(f: NoTeamFacts) {
  const m = f.def?.mode;
  if (f.sandbox) return true;
  if (m === 'hang') return true;
  if (f.def?.id?.startsWith('lab-')) return true;
  if (f.def?.goal && (m === 'ctf' || m === 'nf') && goalOn(f.def as Parameters<typeof goalOn>[0])) return true;
  if (f.isPrivate && (m === 'ctf' || m === 'nf') && ffaOn(f.rules)) return true;
  return ffaGame(f.mode, m, raceTeams(f.isPrivate ? f.rules : undefined), f.miniTeams);
}

/* ---------- who gets which color in a room ---------- */

