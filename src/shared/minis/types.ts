import type { MapDef } from '../map';
import type { MarkKind } from './marks';


export interface MiniDef {
  id: string;
  name: string;
  /* the rule card at the round's start: one line, a few words */
  rule: string;
  /* a longer line for the Learn page (optional; else the rule) */
  learn?: string;
  /* played as teams (red against blue); false: everyone for themselves (teams only pick spawns and colors) */
  teams: boolean;
  /* a round's length in seconds: in Party mode, in public games (a For fun pick) and in a custom game left at the
     default time (server/minis/base.ts start); a host's own time limit wins */
  secs: number;
  /* its built-in map */
  map: string;
  /* all its built-in maps when it has several (map first): Party and the Mini-games card pick one at random */
  maps?: string[];
  /* needs gravity (a side-view map) */
  gravity?: boolean;
  /* plays with the room's Eggball in a variant ('hoop': Basketball, shared/eggball.ts HOOP) */
  egg?: 'hoop';
  /* the Mode pieces (shared/minis/marks.ts) the editor offers for this game */
  marks?: MarkKind[];
  /* what a map for this game still needs (the editor's Check tab; empty: ready). The built-in arena needs nothing. */
  needs?: (def: MapDef) => string[];
  /* not finished: left out of the lobby, Try new stuff, the Party rotation and Learn (MINI_SHOWN) until it is */
  hidden?: boolean;
  /* how many it suits, when not the usual (modeGrid.tsx miniPlayers) */
  players?: string;
  /* left out of Party mode (a long co-op run) */
  noParty?: boolean;
  experimental?: boolean;
  exp?: string;
  /* everyone on one side against the game (tagged Co-op) */
  coop?: boolean;
  /* bots in the game while only one person plays it (default MINI_ALONE_BOTS, shared/minis/index.ts); with two or more
     people the usual fill (every empty seat) */
  alone?: number;
  /* (its default size and whether bots may fill it: its line in shared/minis/sizes.ts MINI_SIZES) */
  /* the best bots play it at (default MINI_BOT_MAX): a room set to Expert plays it at this */
  botMax?: 'trainee' | 'rookie' | 'regular' | 'elite';
}

/* the state on the wire (GameState.mode). hud: the line under the clock, the same for everyone; mine: a line for one
   player instead; pts: points by player; out: who is out, in order; data: the game's own (its browser part reads it) */
export interface MiniState {
  k: 'mini';
  id: string;
  hud?: string;
  mine?: Record<number, string>;
  pts?: Record<number, number>;
  out?: number[];
  data?: unknown;
}

/* Party mode (server/party.ts): the round, the rounds in all, points so far by player key, this round's game, the games
   played and their winners. On the end screen between rounds and at the end (final). */
export interface PartyView {
  round: number;
  rounds: number;
  game: string;
  next?: string;
  table: { key: string; id: number; name: string; team: number; pts: number; last: number; bot?: boolean }[];
  played: { game: string; won: string[] }[];
  final?: boolean;
}
