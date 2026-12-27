import type { MapDef } from './map';
import { TICK_RATE } from './constants';
import { GOAL_ON } from './goalLive';

export type ClearKind = 'coins' | 'walls' | 'nopu' | 'under';
export const CLEAR_KINDS: ClearKind[] = ['coins', 'walls', 'nopu', 'under'];

/* MapDef.goal: present means the map is won by reaching the goal */
export interface MapGoal {
  /* missing: everyone on their own */
  style?: 'first';
  /* seconds to finish (TIME_CHOICES), missing: no limit */
  time?: number;
  clear?: ClearKind;
  /* 'under': the seconds to beat */
  under?: number;
}

/* the editor's Time to finish picks (seconds) */
export const TIME_CHOICES = [10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600] as const;
export const UNDER_MAX = 600;
/* a goal box's size limits (tiles) */
export const GOAL_SIZE = { lo: 0.5, hi: 60 } as const;
/* the clock turns big under this */
export const BIG_CLOCK_TICKS = 10 * TICK_RATE;

/* ---------- the state on the wire (GameState.mode) ---------- */

/* A player's attempt. at: the tick it started (w: waiting at the start for their first move); c: coins taken (their
   indexes among the map's coins); bad: the clear condition this attempt broke; best: their best finish (ticks);
   n: finishes; fin: the tick of their last finish; last: its time */
export interface GoalRun {
  id: number; at: number; w?: 1; c?: number[]; bad?: ClearKind; best?: number; n?: number; fin?: number; last?: number;
  /* a race (style 2): the place (live, kept once home), the ticks behind the one ahead, came in after the gun */
  p?: number; g?: number; late?: 1;
}
export interface GoalState {
  k: 'goal';
  /* 0 everyone on their own, 1 first to finish wins, 2 a race (shared/gravRace.ts) */
  style: 0 | 1 | 2;
  /* the tick play began (0: not yet) */
  go: number;
  /* ticks to finish an attempt (0: no limit) */
  lim: number;
  clear?: ClearKind;
  /* 'under': the ticks to beat */
  under?: number;
  /* how many coins the map has */
  coins: number;
  runs: GoalRun[];
  /* first to finish: who won */
  won?: number;
  /* a race: the tick it ends at, once someone is home (the grace) */
  re?: number;
}

/* the end screen's extras (ModeResult) */
export interface GoalResult { k: 'goal'; style: 0 | 1 | 2; rows: { id: number; place?: number; best?: number; n?: number; userId?: number }[] }

/* ---------- the map ---------- */

export interface GoalBox { x0: number; y0: number; x1: number; y1: number }

/* is this map won by reaching the goal (and is the feature on) */
export const goalOn = (def: Pick<MapDef, 'goal' | 'mode'> | null | undefined): boolean => GOAL_ON && !!def?.goal && (def.mode === 'ctf' || def.mode === 'nf');

/* the goal boxes: each Goal piece's box round its middle */
export function goalBoxes(def: Pick<MapDef, 'marks'> | null | undefined): GoalBox[] {
  const out: GoalBox[] = [];
  for (const m of def?.marks ?? []) {
    if (m.k !== 'goal') continue;
    const w = m.w ?? 1, h = m.h ?? 1;
    out.push({ x0: m.x - w / 2, y0: m.y - h / 2, x1: m.x + w / 2, y1: m.y + h / 2 });
  }
  return out;
}

/* the ground cells (y * w + x) the goal boxes cover */
export function goalCellsOf(def: Pick<MapDef, 'marks'>, w: number, h: number): number[] {
  const out: number[] = [];
  for (const b of goalBoxes(def))
    for (let y = Math.max(0, Math.floor(b.y0)); y < Math.min(h, Math.ceil(b.y1)); y++)
      for (let x = Math.max(0, Math.floor(b.x0)); x < Math.min(w, Math.ceil(b.x1)); x++) out.push(y * w + x);
  return out;
}

/* the map's coins (Mode piece 'coin'), in order */
export const goalCoins = (def: Pick<MapDef, 'marks'> | null | undefined) => (def?.marks ?? []).filter((m) => m.k === 'coin');

/* ---------- saving ---------- */

/* the setting as saved: only what it can be */
export function cleanGoal(v: unknown): MapGoal | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const out: MapGoal = {};
  if (o.style === 'first') out.style = 'first';
  if (typeof o.time === 'number' && (TIME_CHOICES as readonly number[]).includes(o.time)) out.time = o.time;
  if (CLEAR_KINDS.includes(o.clear as ClearKind)) out.clear = o.clear as ClearKind;
  if (out.clear === 'under') out.under = typeof o.under === 'number' && Number.isFinite(o.under) ? Math.max(1, Math.min(UNDER_MAX, Math.round(o.under))) : 30;
  return out;
}

/* what's wrong with the setting itself (validateMap's field checks) */
export function goalFieldErrors(def: Pick<MapDef, 'goal'>): string[] {
  const g = def.goal as unknown;
  if (g === undefined) return [];
  if (!g || typeof g !== 'object' || Array.isArray(g)) return ['Reach the goal settings must be an object.'];
  const o = g as Record<string, unknown>;
  const errs: string[] = [];
  if (o.style !== undefined && o.style !== 'first') errs.push('Finish must be everyone on their own or first to finish.');
  if (o.time !== undefined && !(TIME_CHOICES as readonly unknown[]).includes(o.time)) errs.push('Time to finish must be 10 s to 10 min.');
  if (o.clear !== undefined && !CLEAR_KINDS.includes(o.clear as ClearKind)) errs.push('Unknown clear condition.');
  if (o.clear === 'under' && !(typeof o.under === 'number' && o.under >= 1 && o.under <= UNDER_MAX)) errs.push('Finish under needs 1 to 600 seconds.');
  return errs;
}

/* what a Reach the goal map needs (validateMap's mode rules, after the map parses) */
export function goalNeeds(def: MapDef): string[] {
  const errs: string[] = [];
  if (!goalBoxes(def).length) errs.push('Reach the goal needs a goal. Place one from Mode pieces.');
  const g = def.goal ?? {};
  if (g.clear === 'coins' && !goalCoins(def).length) errs.push('Collect every coin needs a coin. Place some from Mode pieces.');
  if (g.clear === 'walls' && def.gravity) errs.push('Don’t touch walls is for top-down maps: on a gravity map the floor is a wall.');
  return errs;
}

/* ---------- words ---------- */

export const CLEAR_NAMES: Record<ClearKind, string> = { coins: 'Collect every coin', walls: 'Don’t touch walls', nopu: 'No powerups', under: 'Finish under a time' };

/* 754 ticks: "12.57"; past a minute "1:02.35" */
export function goalClock(ticks: number) {
  const cs = Math.max(0, Math.round((ticks * 100) / TICK_RATE));
  const m = Math.floor(cs / 6000), s = Math.floor((cs % 6000) / 100), c = cs % 100;
  return m ? `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}` : `${s}.${String(c).padStart(2, '0')}`;
}
/* seconds as a setting: "45 s", "1 min 30 s", "10 min" */
export function secsLabel(s: number) {
  const m = Math.floor(s / 60), r = s % 60;
  return m ? (r ? `${m} min ${r} s` : `${m} min`) : `${r} s`;
}

/* the clear condition in a few words, for the HUD and the start card */
export function clearLine(st: Pick<GoalState, 'clear' | 'under' | 'coins'>): string | null {
  switch (st.clear) {
    case 'coins': return `Collect all ${st.coins} ${st.coins === 1 ? 'coin' : 'coins'}`;
    case 'walls': return 'Don’t touch walls';
    case 'nopu': return 'No powerups';
    case 'under': return `Finish under ${secsLabel(Math.round((st.under ?? 0) / TICK_RATE))}`;
    default: return null;
  }
}
/* why an attempt can't count any more */
export const BROKE: Record<ClearKind, string> = { coins: 'Coins missing', walls: 'You touched a wall', nopu: 'You took a powerup', under: 'Too slow' };
