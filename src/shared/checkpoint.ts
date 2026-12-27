/* A hosted game's checkpoint as data (client/game/hostCore.ts, server/roomCheckpoint.ts, the relay): its shape, its
   versions and the wire check, with no part of a room in it, so the page's hosted game (on the Rust room only) reads
   and writes checkpoints without importing the TypeScript room's checkpoint code. */
import type { MapDef } from './map';
import type { Phase, PlayerStats, RoomSettings } from './protocol';
import type { PowerupKind, Team } from './constants';

const CHECKPOINT_V = 1;
/* A hosted game on the Rust room in the browser (W6, server/rsRoom.ts) writes its checkpoint in this shape with v 2 and
   eng 'rs' (room-wasm room_save). A page that only has the TypeScript room reads v 1 only (parseCheckpoint), so a game
   never moves from one room to the other: the relay hands an 'rs' checkpoint only to a page that can run it (eng=rs in
   its join), and a v 1 checkpoint always plays on the TypeScript room. */
export const CHECKPOINT_V_RS = 2;
/* the largest checkpoint (bytes of JSON) the relay keeps; a map too big to fit goes by its id */
export const CHECKPOINT_MAX = 400_000;

interface CpBall {
  /* 'u:<account>' or 'g:<browser id>'; bots have none */
  key: string | null;
  name: string;
  team: Team;
  bot: boolean;
  alive: boolean;
  respawnAt: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  carrying: number;
  pu: Record<PowerupKind, number>;
  puAt: Partial<Record<PowerupKind, number>>;
  stats: PlayerStats;
  otPops?: number;
  helped?: boolean;
  helpSpent?: boolean;
}

export interface RoomCheckpoint {
  v: number;
  /* the Rust room's (v 2): only the Rust room restores it */
  eng?: 'rs';
  /* Date.now() when it was taken */
  at: number;
  /* the map: a built-in by id, anything else with its whole definition when it fits */
  map: { id: string; def?: MapDef };
  name: string;
  settings: RoomSettings;
  password: string;
  bannedUsers: number[];
  bannedIps: string[];
  phase: Phase;
  tick: number;
  phaseEnds: number;
  gameStartTick: number;
  otStart: number;
  score: [number, number];
  flagLock: number;
  feat: { s: number; u: number }[];
  puck: { x: number; y: number; vx: number; vy: number } | null;
  /* mars balls (constants.ts MARS_ID0), in the room's order; missing when the map has none */
  mars?: { x: number; y: number; vx: number; vy: number }[];
  balls: CpBall[];
}

/* a checkpoint from the wire: the shape checked, or null. `rs` (a hosted game's page): a Rust room's checkpoint too */
export function parseCheckpoint(text: string, rs = false): RoomCheckpoint | null {
  try {
    const cp = JSON.parse(text) as RoomCheckpoint;
    const v = cp?.v === CHECKPOINT_V ? cp.eng === undefined : rs && cp?.v === CHECKPOINT_V_RS && cp.eng === 'rs';
    if (!cp || !v || typeof cp.map?.id !== 'string' || !Array.isArray(cp.balls) || !Array.isArray(cp.feat) || typeof cp.tick !== 'number') return null;
    return cp;
  } catch {
    return null;
  }
}
