/* What the replay viewer works out from a recording (REPLAY_PLUS_LIVE), all from what's already in the file, so old
 replays get it too:
 - the game's highlights: the same detection as the end screen's top plays (server/highlights.ts), run over the
   recorded events, more of them, each with its kind, title, who and a clip range around it (Clip this);
 - respawn outlines and Back in: where each popped ball comes back (its spawnAt events) and when (its next spawn
   event), so they show at any speed, paused and after a seek;
 - looks for the viewer's own switches (Skins, Trails; Celebrations and Pops are the renderer's fxOff): applied to the
   drawing, never the file. */
import { TICK_RATE } from '../../shared/constants';
import type { GameEvent, PlayerInfo } from '../../shared/protocol';
import { CUT_DEFAULT, CUT_MIN, type CutRange } from './replayCut';

/* ---------- highlights ---------- */

export interface ReplayPlay {
  /* the tick it happened */
  at: number;
  /* where its clip would start (a few seconds before) */
  from: number;
  title: string;
  kind: string;
  star: number;
  score: number;
  /* the best one: the play of the game */
  potg: boolean;
}

/* a clip after the moment runs this long (as the end screen's) */
const TAIL = Math.round(1.4 * TICK_RATE);

/* Clip this: from a little before the play to just after it, inside the replay, 1 to 15 s */
export function playRange(p: Pick<ReplayPlay, 'at' | 'from'>, start: number, last: number): CutRange {
  const to = Math.min(last, p.at + TAIL);
  let from = Math.max(start, Math.min(p.from, p.at - 2 * TICK_RATE), to - CUT_DEFAULT);
  if (to - from < CUT_MIN) from = Math.max(start, to - CUT_MIN);
  return { from, to: Math.max(to, Math.min(last, from + CUT_MIN)) };
}

/* ---------- respawn outlines ---------- */

interface RespawnSpan {
  id: number;
  x: number;
  y: number;
  l?: number;
  /* shown from (tick) until (tick, exclusive) */
  from: number;
  to: number;
  /* the tick the ball is back (null: not in the recording) */
  back: number | null;
}

/* Every outline a recording shows: a spawnAt opens one (a later spawnAt for the same ball moves it), the ball's
   spawn closes it and says when it was back. */
export function respawnSpans(events: readonly { tick: number; ev: GameEvent }[], last: number): RespawnSpan[] {
  const out: RespawnSpan[] = [];
  const open = new Map<number, RespawnSpan[]>();
  for (const { tick, ev } of events) {
    if (ev.k === 'spawnAt') {
      const list = open.get(ev.id) ?? [];
      const prev = list[list.length - 1];
      if (prev && prev.to > tick) prev.to = tick;
      const s: RespawnSpan = { id: ev.id, x: ev.x, y: ev.y, ...(ev.l ? { l: ev.l } : {}), from: tick, to: Infinity, back: null };
      list.push(s);
      open.set(ev.id, list);
      out.push(s);
    } else if (ev.k === 'spawn') {
      const list = open.get(ev.id);
      if (!list) continue;
      for (const s of list) {
        if (s.to > tick) s.to = tick;
        s.back = tick;
      }
      open.delete(ev.id);
    }
  }
  for (const s of out) if (s.to === Infinity) s.to = last + 1;
  return out;
}

/* the outlines showing at tick t */
export const ghostsAt = (spans: readonly RespawnSpan[], t: number) => spans.filter((s) => s.from <= t && t < s.to);

/* ---------- looks ---------- */

interface LookSwitches {
  skins: boolean;
  trails: boolean;
  pets?: boolean;
  you?: number;
}

/* the players as the viewer's Skins and Trails switches draw them (the same Map back when both are on). Celebrations
   and Pops go through the renderer's fxOff instead (nothing drawn at all). */
const lookCache = new WeakMap<ReadonlyMap<number, PlayerInfo>, { key: string; out: Map<number, PlayerInfo> }>();
export function lookPlayers(players: Map<number, PlayerInfo>, s: LookSwitches): Map<number, PlayerInfo> {
  const pets = s.pets !== false;
  if (s.skins && s.trails && pets) return players;
  const key = `${+s.skins}${+s.trails}${+pets}${s.you ?? 0}`;
  const c = lookCache.get(players);
  if (c && c.key === key) return c.out;
  const out = new Map<number, PlayerInfo>();
  for (const [id, p] of players) out.set(id, { ...p, ...(s.skins ? {} : { skin: 'classic', golden: undefined, color: undefined }), ...(s.trails ? {} : { trail: 'none' }), ...(pets || id === s.you ? {} : { pet: undefined }) });
  lookCache.set(players, { key, out });
  return out;
}
