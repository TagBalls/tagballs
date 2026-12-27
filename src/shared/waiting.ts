/* The waiting room (server/waiting.ts, client/pages/Wait.tsx): a line for people who'd rather wait for real players
 than start a game with bots. */

import type { DirectGo } from './joinDirect';
export type WaitMode = 'any' | 'ctf' | 'nf' | 'duel' | 'egg6' | 'egg';
const WAIT_MODES: WaitMode[] = ['any', 'ctf', 'nf', 'duel', 'egg6', 'egg'];
export const WAIT_LABEL: Record<WaitMode, string> = { any: 'Any mode', ctf: 'Capture the flag', nf: 'Neutral flag', duel: 'Duel', egg6: 'Ranked Eggball', egg: 'Eggball' };
/* the lines a Capture wait ('any') fits: an Eggball wait never takes Capture waiters, nor the other way */
export const takesAny = (mode: WaitMode) => mode === 'ctf' || mode === 'nf';
export const isWaitMode = (m: unknown): m is WaitMode => typeof m === 'string' && (WAIT_MODES as string[]).includes(m);

/* a game starts at WAIT_MIN in one mode (2v2) and takes at most WAIT_MAX (4v4) */
export const WAIT_MIN = 4;
export const WAIT_MAX = 8;
export const WAIT_DUEL = 2;
/* the ranked Eggball line is its own too: a 6 v 6 room starts at 8 (4 v 4, enough to count) and takes up to 12 */
export const WAIT_EGG = { min: 8, max: 12 };
/* lines of their own: "any mode" never fills them, and they stay open while games are busy */
export const ownLine = (mode: WaitMode) => mode === 'duel' || mode === 'egg6';
export const WAIT_CHAT_MAX = 200;

export const WAIT_HIDE_AT = 4;
export const WAIT_SHOW_AT = 2;
export type WaitSetting = 'auto' | 'on' | 'off';
export const isWaitSetting = (s: unknown): s is WaitSetting => s === 'auto' || s === 'on' || s === 'off';

export interface WaitLine {
  id: number;
  /* 0: a note from the line itself */
  from: number;
  name: string;
  user?: string;
  text: string;
  at: number;
  sys?: boolean;
}

/* held for a game with people (JOINER_SITOUT_CAP): WaitView's you.cap */
export interface WaitCap { at?: number; by?: number }
export interface WaitView {
  /* (the Casual joiner) a sit-out credit's signed stamp, while World holds one for you (in the pool or just sent): the
     page keeps it and sends it back on a join, so a World restart keeps the credit (server/waiting.ts jCredit) */
  jc?: string;
  /* the ranked line's status, when the poll asked for it (?rk=<state>; server/rankedLine.ts) */
  rk?: import('./ranked').RankedStatus;
  rs?: Record<string, import('./ranked').RankedSummary>;
  /* (Eggball's and Duel's, by game then region, only for the ranked games that are on: rankedLine.ts summaryGames) */
  rsg?: Partial<Record<import('./ranked').RankedFamily, Record<string, import('./ranked').RankedSummary>>>;
  /* people in each line */
  counts: Record<WaitMode, number>;
  total: number;
  /* people looking for Capture by region (each in every region they could play in) and in all (each once); additive:
     older servers leave it out (server/waiting.ts lookingByRegion); egg: the same for casual Eggball (also additive) */
  looking?: { all: number; by: Record<string, number>; egg?: { all: number; by: Record<string, number> } };
  min: number;
  max: number;
  /* your spot: place 1 is first in your line; need is how many more until a game starts for you */
  /* a joiner's look (server/waiting.ts lookWith): at, the region where the most people who could play with you are; with,
     how many of them, you included ("1 of 4 · US West") */
  /* (j2, by: in the Casual joiner's pool, and the latest start under its rules now, ms: "0:12 · game by 0:30"; jt: its
     signed wait token, sent back on a re-join so a World restart keeps the wait, server/waiting.ts jToken) */
  /* (cap: held for a people game after two bot games in a row; at: when it should start, ms, only with a people game's
     end known; by: the hold's end (then a game with bots) when none is known before it; neither: soon.
     shared/joinerRules.ts capEta) */
  /* (late: past `by` and still in the pool, why: busy, the last pass found no server free for your game; start, due
     now, no pass since; wait, a pass since did not place you. later: `by` is a whole second or more later than the
     earliest this wait was shown, why: near, the 3 s game waits for others online; fewer, fewer people can play with
     you. Additive: an older World leaves both out and said `now` past the rules' time) */
  you: { id: number; mode: WaitMode; place: number; need: number; since: number; name: string; at?: string; with?: number; j2?: boolean; by?: number; late?: 'busy' | 'start' | 'wait'; later?: 'near' | 'fewer'; jt?: string; cap?: WaitCap; next?: true; placing?: true } | null;
  /* a game was made for you: go there */
  /* inProgress: a seat in a ranked game under way (someone left and didn't come back): Join takes it, never on its own */
  /* bots: a Casual joiner game short of people (its pages vote bots on) */
  /* (dg: the game server's address and ticket, JOIN_DIRECT, shared/joinDirect.ts: only to a page that asked) */
  go: { path: string; room: string; mode: WaitMode; n: number; inProgress?: boolean; bots?: boolean; dg?: DirectGo } | null;
  /* chat after ?since= (only with your browser id) */
  chat: WaitLine[];
  /* games started from the line in the last hour */
  started: number;
  /* the line takes new people; false while games already have players (or an admin turned it off) */
  open: boolean;
  duelOpen?: boolean;
  setting?: WaitSetting;
  /* the Casual joiner (JOINER2_LIVE): people seated in live games by region (bots never counted) */
  jn?: { playing: Record<string, number> };
  /* staff only: the joiner's counters (memory only), waits in seconds by region and games by rule */
  jstat?: { by: Record<string, { n: number; p50: number; p90: number; max: number }>; rules: Record<number, number> };
}
