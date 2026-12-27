/* Find a game (server/findGame.ts, client/find): Home's Play puts you in your region's pool instead of straight into a
   room. The pool starts a humans-only game once enough are ready (3 v 3, or 4 v 4), and until then offers bots now, a
   game in progress, watching, a mini-game or the Sandbox. Off: Play joins a room directly as before (bots in
   the empty seats), the pool's routes answer "off" and rooms never ask it for players at game end. */
const FIND_GAME_LIVE = true;

/* Tests and local runs switch it for themselves: globalThis.__TB_FIND = true (or false) before the first import (the
   browser: an init script), or TB_FIND=1 (or 0) for a Node server. Never set in production. */
const g = globalThis as { __TB_FIND?: boolean; process?: { env?: Record<string, string | undefined> } };
const off = g.__TB_FIND === false || g.process?.env?.TB_FIND === '0';
export const FIND_ON = !off && (FIND_GAME_LIVE || g.__TB_FIND === true || g.process?.env?.TB_FIND === '1');

export const FIND_MERGE_MIN = 3;
export const FIND_BOT_GAME_MAX = 2;
export const FIND_MOVE_SECS = 3;

const PUBLIC_NO_BOTS = true;
/* Tests switch it for themselves: globalThis.__TB_NOBOTS = false, or TB_NOBOTS=0 for a Node process. */
export const NO_BOTS_ON = PUBLIC_NO_BOTS && (globalThis as { __TB_NOBOTS?: boolean }).__TB_NOBOTS !== false && g.process?.env?.TB_NOBOTS !== '0';

export const CROSS_REGION_LIVE = true;
