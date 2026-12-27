import type { MapDef, MapMode } from './map';
import { ruleValue, type Rules } from './rules';
import { TICK_RATE, TEAM_BLUE, TEAM_RED, type Team } from './constants';
import type { MiniState } from './minis/types';
import { cleanMarks } from './minis/marks';
import { cleanTilt } from './minis/tilt';
import { cleanMapAbilities } from './abilitySets';
import { livesOut, type LivesState } from './lives';
import { cleanTerrain } from './terrain';
import type { KnockState } from './knock';
import { cleanGoal, type GoalResult, type GoalState } from './goal';
import { cleanMapScript } from './mapScript';
export type { KnockState } from './knock';

/* ---------- Race ---------- */

/* A runner's progress. lap: the lap they're on (1 = first); cp: the next checkpoint line they need (1..n, then 0 the
   finish line); at: the tick the lap began; best: their best lap in ticks; done: the tick they finished (race), place:
   1 = first */
export interface RaceRun { id: number; lap: number; cp: number; at: number; best?: number; last?: number; done?: number; place?: number; t?: number }
/* (t: the tick of their last line, for places between runners on the same line) */
export interface RaceState {
  k: 'race';
  /* laps to finish (0: time trial, laps until the clock) */
  laps: number;
  /* 0 race, 1 race with powerups, 2 time trial */
  style: number;
  /* the tick the race started (the gun) */
  go: number;
  runs: RaceRun[];
  /* the first finish ends the race this tick (the others get a little longer) */
  endsAt?: number;
}

/* ---------- Infection ---------- */

/* Zombies are the red team, survivors the blue one; teams change as people turn. first: patient zero; at: the tick
   each zombie turned (a fresh zombie can't tag for INFECT.freshTicks); slow: zombies run a little slower */
/* hold: hold to turn's length in ticks (the rule infectHold, server-rs infect.rs), only when it is on */
interface InfectState { k: 'infect'; first: number; at: Record<number, number>; slow?: boolean; hold?: number }
export const INFECT = {
  zombie: TEAM_RED as Team,
  human: TEAM_BLUE as Team,
  /* a zombie just turned can't tag anyone for this long */
  freshTicks: Math.round(1.5 * TICK_RATE),
  /* "Zombies slower": their top speed */
  slowScale: 0.85,
  /* zombies are drawn this green */
  green: '#5fd35a',
} as const;

/* ---------- Light trails ---------- */

/* phase 'go': the round is on (trails grow from `start`; before it everyone holds still on their spot); 'gap': the
   round is over, a short pause before the next. out: balls out this round, in the order they went. wins: rounds won,
   by player. won: the last round's winning team (0: nobody). fix: the no-camping rules are on (shared/trailsFix.ts:
   always moving, closing walls, the still pop); warn: balls nearly still, by id, and the tick they pop */
export interface TrailsState { k: 'trails'; round: number; phase: 'go' | 'gap'; start: number; until: number; life: number; out: number[]; wins: Record<number, number>; won?: number; last?: boolean; fix?: 1; warn?: Record<number, number> }

/* ---------- the state on the wire ---------- */

/* (Reach the goal's, shared/goal.ts: a win condition on a flag map that runs as its mode rules) */
export type ModeState = RaceState | InfectState | TrailsState | MiniState | KnockState | GoalState;

/* the end screen's extras (EndResult.mode) */
export type ModeResult =
  /* (recOk: the times count for the map's records: standard rules; userId on rows of signed-in players) */
  | { k: 'race'; style: number; laps: number; recOk?: boolean; rows: { id: number; place?: number; time?: number; best?: number; laps: number; userId?: number }[] }
  | { k: 'infect'; first: number; left: number[]; order: number[] }
  | { k: 'trails'; rounds: number; wins: Record<number, number> }
  /* Knockout (shared/knock.ts): rounds won by player; teams: played red against blue */
  | { k: 'knock'; rounds: number; wins: Record<number, number>; teams: boolean }
  /* a mini-game (shared/minis): places, best first, and points where it keeps them */
  /* (rooms: a co-op game's rooms cleared, for its XP: shared/modeXp.ts) */
  | { k: 'mini'; id: string; teams: boolean; rows: { id: number; place?: number; pts?: number }[]; rooms?: number }
  /* Reach the goal (shared/goal.ts): best finishes */
  | GoalResult;

/* ---------- map fields ---------- */

/* Race: the course. lines[0] is the start and finish line, lines[1..] the checkpoints in order; each a segment across
   the track, [x0, y0, x1, y1] in tiles. A lap is every checkpoint in order, then the finish line. */
export interface RaceCourse { lines: [number, number, number, number][] }
export const RACE_LINES_MAX = 40;

/* the mode fields of a map as saved: cleaned, only what's valid */
export function cleanModeFields(d: Partial<MapDef>): Pick<MapDef, 'race' | 'tilt' | 'mini' | 'marks' | 'abilities' | 'jump' | 'terrain' | 'boost' | 'goal' | 'sumo' | 'script'> {
  /* (Jumping, shared/air.ts HOP: kept below) */
  /* (Tilt maze's floor, shared/minis/tilt.ts) */
  const tilt = cleanTilt(d.tilt);
  /* (a mini-game map's game, and its Mode pieces: shared/minis/marks.ts) */
  const mini = typeof d.mini === 'string' && /^[a-z0-9-]{2,24}$/.test(d.mini) ? d.mini : undefined;
  const marks = cleanMarks(d.marks);
  /* (abilities on this map: shared/abilities.ts) */
  const abilities = cleanMapAbilities(d.abilities);
  /* (smooth terrain, shared/terrain.ts: top-down maps with one layer only) */
  const terrain = d.gravity || d.layers?.length ? undefined : cleanTerrain(d.terrain, d.tiles);
  /* (Reach the goal, shared/goal.ts: flag maps only) */
  const goal = d.mode === 'ctf' || d.mode === 'nf' ? cleanGoal(d.goal) : undefined;
  return { ...cleanRace(d), ...(goal ? { goal } : {}), ...(tilt ? { tilt } : {}), ...(mini ? { mini } : {}), ...(marks ? { marks } : {}), ...(abilities ? { abilities } : {}), ...(d.jump === true ? { jump: true } : {}), ...(d.boost === true ? { boost: true } : {}), ...(terrain ? { terrain } : {}), ...(d.sumo === true && d.mode === 'knock' ? { sumo: true } : {}), /* (map scripts: shared/mapScript.ts) */ ...cleanMapScript(d) };
}
function cleanRace(d: Partial<MapDef>): Pick<MapDef, 'race'> {
  const r = d.race as unknown as { lines?: unknown } | undefined;
  if (!r || !Array.isArray(r.lines)) return {};
  const lines = r.lines
    .filter((l): l is [number, number, number, number] => Array.isArray(l) && l.length === 4 && l.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000))
    .slice(0, RACE_LINES_MAX)
    .map((l) => l.map((v) => Math.round(v * 100) / 100) as [number, number, number, number]);
  return lines.length ? { race: { lines } } : {};
}

/* ---------- out of the round ---------- */

/* An elimination game (the mini-games' outs, Light trails' crashed balls): this player is out for the rest of the
   round. The browser then watches like a spectator (camera on a live player, the usual spectator keys) until the next
   round brings them back; the room keeps their ball off the field meanwhile. Out of lives (shared/lives.ts, pass
   GameState.lives) counts the same. */
export function outOfRound(mode: ModeState | undefined, id: number, lives?: LivesState): boolean {
  if (livesOut(lives, id)) return true;
  if (!mode || !id) return false;
  if (mode.k === 'mini') return !!mode.out?.includes(id);
  if (mode.k === 'trails' || mode.k === 'knock') return mode.phase === 'go' && mode.out.includes(id);
  return false;
}

/* ---------- labels ---------- */

/* a team's name in this mode (Infection: Zombies and Survivors), or null for the usual Red and Blue */
export function modeTeamName(mode: MapMode | undefined, team: number): string | null {
  if (mode === 'infect') return team === INFECT.zombie ? 'Zombies' : team === INFECT.human ? 'Survivors' : null;
  return null;
}

/* ticks as a race clock: 1:02.35 or 31.20 */
export function raceClock(ticks: number) {
  const ms = Math.max(0, Math.round((ticks / TICK_RATE) * 1000));
  const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000), cs = Math.floor((ms % 1000) / 10);
  return m ? `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}` : `${s}.${String(cs).padStart(2, '0')}`;
}

/* ---------- mode settings (rules.ts 'Mode' group) ---------- */

export { RACE_STYLE_NAMES } from './rules';
/* a team race (places score for the team); off, the default, everyone races for themselves */
export const raceTeams = (r: Rules | undefined) => ruleValue(r, 'raceTeams') !== 0;
export const infectSlow = (r: Rules | undefined) => ruleValue(r, 'infectSlow') !== 0;
export const trailWins = (r: Rules | undefined) => ruleValue(r, 'trailWins');
export const discStallTicks = (r: Rules | undefined) => Math.round(ruleValue(r, 'discStall') * TICK_RATE);
