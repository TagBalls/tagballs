const g = globalThis as { __TB_CONN?: boolean; process?: { env?: Record<string, string | undefined> } };
const CONN_CHOICE_LIVE = true;
const e = g.process?.env?.TB_CONN;
export const CONN_DEFAULT: 'ws' | 'wt' = 'ws';
export const CONN_CHOICE = g.__TB_CONN !== undefined ? g.__TB_CONN : e === '1' ? true : e === '0' ? false : CONN_CHOICE_LIVE;
/* The page's own pace for moves by hand: one every HAND_GAP_MS. The room holds the real limit, a seat (server-rs
   ticket.rs MoveLimit: MOVE_GAP_MS 10 s, MOVE_KEYS_A_GAME 6; a rated game 3, none in its last 60 s or in overtime). */
export const HAND_GAP_MS = 10_000;
/* A move by hand inside the room's gap since the page's last key ask (an automatic move's too: the room counts every key)
   waits for the gap's end, plus this for the ask's way to the room, then goes (client.ts moveTo) */
export const HAND_SLACK_MS = 300;
