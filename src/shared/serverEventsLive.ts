const SERVER_EVENTS_LIVE = true;

/* Tests switch it for themselves: globalThis.__TB_SERVER_EVENTS = true or false before the first import, or
   TB_SERVER_EVENTS=1 or 0 for a Node process (a client's `serverEvents` can be set too). */
const g = globalThis as { __TB_SERVER_EVENTS?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_SERVER_EVENTS;
export const SERVER_EVENTS_ON = g.__TB_SERVER_EVENTS ?? (env === '1' ? true : env === '0' ? false : SERVER_EVENTS_LIVE);

const TAG_GUESS_LIVE = true;
const tg = g as { __TB_TAG_GUESS?: boolean };
const tenv = g.process?.env?.TB_TAG_GUESS;
export const TAG_GUESS_ON = tg.__TB_TAG_GUESS ?? (tenv === '1' ? true : tenv === '0' ? false : TAG_GUESS_LIVE);

const POP_MEET_LIVE = true;
export const POP_MEET = { ms: 33, most: 50, far: 3, nearYou: 8, nearGap: 2 } as const;
const pm = g as { __TB_POP_MEET?: boolean };
const penv = g.process?.env?.TB_POP_MEET;
export const POP_MEET_ON = pm.__TB_POP_MEET ?? (penv === '1' ? true : penv === '0' ? false : POP_MEET_LIVE);

const BOMB_GUESS_LIVE = true;
export const BOMB_SURE = 1.5;
export const BOMB_EDGE = 0.1;
const BOMB_UNC = { base: 0.25, k2: 0.045 } as const;
export const BOMB_EDGE_RULE: 'unc' | 'fixed' | 'none' = 'unc';
/* where another ball's place is guessed k ticks past its last snapshot, how far off it may be (tiles) */
export const guessUnc = (k: number) => (BOMB_UNC.base + BOMB_UNC.k2 * k * k) / 40;
const bg = g as { __TB_BOMB_GUESS?: boolean; __TB_BOMB_HOLD?: boolean };
const benv = g.process?.env?.TB_BOMB_GUESS;
export const BOMB_GUESS_ON = bg.__TB_BOMB_GUESS ?? (benv === '1' ? true : benv === '0' ? false : BOMB_GUESS_LIVE);

/* Your own flag grabs and captures guessed when sure ("make the speed as fast as possible"): with server events on, a
   grab shows at your drawn touch when no other ball is within GRAB_SURE tiles of the flag (none could have taken it
   first), a capture when no enemy is that near you (none could have tagged you first); else the server's word. Undone
   like before server events if the server disagrees. TB_GRAB_GUESS = 1 or 0. */
const GRAB_GUESS_LIVE = true;
export const GRAB_SURE = 1.5;
const gg = g as { __TB_GRAB_GUESS?: boolean };
const genv = g.process?.env?.TB_GRAB_GUESS;
export const GRAB_GUESS_ON = gg.__TB_GRAB_GUESS ?? (genv === '1' ? true : genv === '0' ? false : GRAB_GUESS_LIVE);

/* Your own powerup pickups guessed when sure: with server events on, an orb you roll into that no other ball is within
   GRAB_SURE tiles of goes at your drawn touch with its pickup shown (a Mystery orb only goes; what it gave waits for the
   server); else the server's word. An orb the server doesn't give you comes back a round trip later (settleOrbs).
   TB_PU_GUESS = 1 or 0. */
const PU_GUESS_LIVE = true;
const pg = g as { __TB_PU_GUESS?: boolean };
const puenv = g.process?.env?.TB_PU_GUESS;
export const PU_GUESS_ON = pg.__TB_PU_GUESS ?? (puenv === '1' ? true : puenv === '0' ? false : PU_GUESS_LIVE);

const shg = g as { __TB_SPIKE_HOLD?: boolean };
const shenv = g.process?.env?.TB_SPIKE_HOLD;
export const SPIKE_HOLD_ON = shg.__TB_SPIKE_HOLD ?? (shenv === '1' ? true : shenv === '0' ? false : true);
