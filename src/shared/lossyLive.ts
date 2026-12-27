const g = globalThis as { __TB_INPUT_RED?: boolean; __TB_WIRE_ACKED?: boolean; __TB_ACKED_ANY?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = (k: string) => g.process?.env?.[k];
const pick = (live: boolean, over: boolean | undefined, e: string | undefined) => (over !== undefined ? over : e === '1' ? true : e === '0' ? false : live);

const INPUT_REDUNDANT_LIVE = true;
const WIRE_ACKED_LIVE = true;

export const INPUT_REDUNDANT = pick(INPUT_REDUNDANT_LIVE, g.__TB_INPUT_RED, env('TB_INPUT_RED'));
export const WIRE_ACKED = pick(WIRE_ACKED_LIVE, g.__TB_WIRE_ACKED, env('TB_WIRE_ACKED'));
export const ACKED_ANY = g.__TB_ACKED_ANY === true || env('TB_ACKED_ANY') === '1';
/* key changes a bundle carries besides the newest input (each survives this many lost packets in a row) */
export const BUNDLE_CHANGES = 3;
/* bodies the room keeps per acked socket (about a second; an older acknowledgement gets a key frame) */
export const ACKED_RING = 64;
