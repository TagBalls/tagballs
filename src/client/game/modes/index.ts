/* The new modes in the browser (shared/modes.ts): each mode's prediction hooks (client.ts calls them at fixed points)
 and its drawing (render.ts calls drawUnder and drawOver in tile space). Frisbee isn't here: it rides on Eggball's
 code (eggPlay.tsx, eggPredict.ts). */
import type { MapDef } from '../../../shared/map';
import type { BallSnap, PlayerInfo, ServerMsg } from '../../../shared/protocol';
import type { BallView, GameClient } from '../client';
import type { Quality } from '../render';
import { InfectClient } from './infect';
import { RaceClient } from './race';
import { TrailsClient } from './trails';
import { KnockClient } from './knock';
import { minisNow } from '../minisLoad';
import { GoalClient } from './goal';
import { goalOn } from '../../../shared/goal';

/* what the renderer hands a mode to draw with (positions in tiles; the context is already in tile space) */
export interface ModeDraw {
  balls: BallView[];
  renderTick: number;
  now: number;
  you: number;
  players: Map<number, PlayerInfo>;
  reduce: boolean;
  /* the graphics setting (fxTiers.ts: a mode's own drawing says its tier there) */
  quality?: Quality;
  /* drawing a 3D view's floor: things in the air leave only their shadow (the 3D view draws them) */
  floor?: boolean;
  /* is (x, y) on screen (tiles) */
  inView: (x: number, y: number) => boolean;
}

/* a glowing orb over the floor (ClientMode.glows): its middle, height (tiles), radius, colours, and the trail behind it
   (oldest first, each with its height) */
export interface ModeGlow {
  x: number;
  y: number;
  z: number;
  r: number;
  core: string;
  halo: string;
  alpha: number;
  trail?: { x: number; y: number; z: number }[];
}

export interface ClientMode {
  /* prediction: a ball's top speed as a share of normal (undefined: normal) */
  speedScale?(id: number, tick: number): number | undefined;
  /* the ball holds still this tick: no steering, no speed (as the room's mode.hold) */
  hold?(id: number, tick: number): boolean;
  /* after the keys, before the step: the mode may set the ball's velocity (as the room's mode.drive) */
  drive?(id: number, body: import('../../../shared/simData/bodyLike').BodyLike, keys: number, tick: number): void;
  /* drive does something this tick (the Rust predictor runs the room's own drive then: game/rustPredictModes.ts) */
  driveOn?(id: number, tick: number): boolean;
  /* the ball's keys don't steer this tick (as the room's mode.coast): where it is before the tick's input */
  coast?(id: number, x: number, y: number, tick: number): boolean;
  /* a snapshot came in, before prediction replays from it */
  onSnap?(tick: number, balls: Map<number, BallSnap>, tags?: Map<number, Uint8Array>): void;
  /* glowing things the mode floats over the floor (Wisp's spirit), for the 3D views (view3d/glow3d.ts); the 2D art is
     drawOver's (in a 3D view's floor pass only their shadows) */
  glows?(renderTick: number, now: number): ModeGlow[];
  /* something to point at from the screen's edge when it's off screen (Wisp's spirit), in tiles, and its color */
  pointer?(): { x: number; y: number; color: string } | null;
  /* prediction starts again from the snapshot at this tick */
  reconcile?(tick: number): void;
  /* one predicted tick of the whole world is done (seq: your input; tick: the server tick it runs on) */
  afterStep?(seq: number, tick: number, replay: boolean): void;
  message?(msg: Extract<ServerMsg, { t: 'mode' }>): void;
  /* a room event as it arrives (before its tick is drawn): Builder run's build events (game/minis/builder.ts) */
  roomEvent?(ev: { k: string; [key: string]: unknown }): void;
  drawUnder?(g: CanvasRenderingContext2D, d: ModeDraw): void;
  drawOver?(g: CanvasRenderingContext2D, d: ModeDraw): void;
  /* a click on the field (tiles) or the action key (your keys now): true when the mode used it (a throw) */
  click?(at: { x: number; y: number }): boolean;
  action?(keys: number): boolean;
  /* balls of the mode's own (Dungeon's foes): the renderer leaves them to drawOver */
  ownsBall?(id: number): boolean;
  /* everyone sees the whole field in the 3D views (no fair-view limit: Boostball, where nothing is hidden) */
  readonly wholeView?: boolean;
  /* a ball the 3D views point to at the screen's edge when it's off screen (Boostball's big ball) */
  readonly trackBall?: number;
  /* a count the mode draws over the field (Boostball's kickoff 3, 2, 1), 0 when none: the 3D views show it as the
     page's big number (view3d.ts) and leave it off the floor, where it lay flat and foreshortened */
  bigCount?(renderTick: number): number;
  /* a snapshot set this ball: true when the mode fitted its body itself (its size and weight; no powers) */
  syncBody?(id: number, body: import('../../../shared/simData/bodyLike').BodyLike): boolean;
  /* spikes (not holes) and saws don't pop: the mode pushes balls off them in afterStep (as the room's ownHazards) */
  readonly ownHazards?: boolean;
  destroy?(): void;
}

export function makeClientMode(c: GameClient, def: MapDef): ClientMode | null {
  /* a flag map won by reaching the goal (shared/goal.ts) */
  if (goalOn(def)) return new GoalClient(c, def);
  switch (def.mode) {
    case 'infect': return new InfectClient(c);
    case 'race': return new RaceClient(c, def);
    case 'trails': return new TrailsClient(c);
    case 'knock': return new KnockClient(c);
    /* a mini-game (shared/minis): its own part, if it has one (none until its code is in: client.ts setMap makes it then) */
    case 'mini': return (def.mini ? minisNow()?.MINI_CLIENT[def.mini]?.(c) : null) ?? null;
    default: return null;
  }
}
