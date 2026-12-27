/* The sandbox: free play with tools, offline in a tab (client/game/sandbox.ts) or on a server with friends (a private
 game in sandbox mode, server/sandboxRoom.ts). The panel (ui/SandboxPanel.tsx) is the same for both. Online, every
 tool is a {t: 'sandbox'} message the room checks: the host (the group's leader, or the game's host) has them all;
 everyone else has team and respawn, plus teleport, powerups and their own "can't pop" while the host lets everyone
 use tools (on by default). */
import { OPT_IN_POWERUPS, type PowerupKind, type Team } from './constants';
import type { BotLevel } from './protocol';
import { DEFAULT_OFF_PU, type Rules } from './rules';

export const SANDBOX_LEVELS: BotLevel[] = ['rookie', 'regular', 'elite', 'expert'];
export const SANDBOX_SPEEDS = [1, 0.5, 0.25] as const;
export const SANDBOX_MAX_BOTS = 5;
export const speedLabel = (k: number) => (k === 0.5 ? '½×' : k === 0.25 ? '¼×' : '1×');

/* what the bots do: play the game, stand still (targets for pops, bumpers and bombs), or follow you (tethers, escort) */
export type SandboxBotMode = 'play' | 'still' | 'follow';
export const SANDBOX_BOT_MODES: SandboxBotMode[] = ['play', 'still', 'follow'];
export const BOT_MODE_LABEL: Record<SandboxBotMode, string> = { play: 'Play', still: 'Stand still', follow: 'Follow me' };

export interface SandboxBots {
  on: boolean;
  red: number;
  blue: number;
  level: BotLevel;
  mode?: SandboxBotMode;
}
/* first time in: 2 Expert bots a side, playing */
export const SANDBOX_DEFAULT_BOTS: SandboxBots = { on: true, red: 2, blue: 2, level: 'expert', mode: 'play' };

/* Every powerup can spawn (and be given) with either physics set, the opt-in ones (Swap) and the ones off by default
   in games (rules.ts DEFAULT_OFF_PU) too; powerups come quickly, and you're back in a second. Classic physics is the
   default (rules.ts). */
export const sandboxRules = (physics: number): Rules => ({
  physics: physics ? 1 : 0, extraPu: 1, puFirst: 0, puRespawn: 10, respawn: 1,
  ...Object.fromEntries([...OPT_IN_POWERUPS, ...DEFAULT_OFF_PU].map((k) => [`pu_${k}`, 1])),
});
export const SANDBOX_PHYSICS = 0;

/* the room's sandbox, in RoomInfo.sandbox: everyone sees it, the panel shows it */
export interface SandboxView {
  speed: number;
  /* 0 Classic, 1 TagBalls (rules.ts PHYSICS_NAMES) */
  physics: number;
  /* everyone can use tools (teleport, powerups, their own can't pop), not only the host */
  tools: boolean;
  bots: SandboxBots;
  /* nobody pops (bots still do) */
  safeAll: boolean;
  /* players who can't pop, by id */
  safe: number[];
}

/* {t: 'sandbox', ...} from a player (ClientMsg). host: the host only. */
export type SandboxAction =
  /* anyone */
  | { a: 'team'; team: Team }
  | { a: 'respawn' }
  /* anyone while tools are on (else the host) */
  | { a: 'teleport'; x: number; y: number }
  /* beside player id's ball (go-to, RoomInfo.gt) */
  | { a: 'goTo'; id: number }
  | { a: 'give'; kind: PowerupKind }
  /* can't pop: yourself; the host may name someone else (`id`) */
  | { a: 'safe'; on: boolean; id?: number }
  /* host */
  | { a: 'safeAll'; on: boolean }
  | { a: 'bots'; on?: boolean; red?: number; blue?: number; level?: BotLevel; mode?: SandboxBotMode }
  | { a: 'reset' }
  | { a: 'physics'; set: number }
  | { a: 'speed'; k: number }
  | { a: 'tools'; on: boolean }
  /* a built-in map, the showcase ('sandbox'), a published map ('u-…') or one of the host's drafts ('d-…') */
  | { a: 'map'; mapId: string };

