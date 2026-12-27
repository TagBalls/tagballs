const g = globalThis as { __TB_BB2?: boolean; __TB_BB2_OFF?: string[] };
const on = (k: string) => g.__TB_BB2 !== false && !g.__TB_BB2_OFF?.includes(k);
export const BB_DIVE_LIVE: boolean = on('dive') && true;
export const BB_RAM_LIVE: boolean = on('ram') && true;
export const BB_ROUND_GOALS_LIVE: boolean = on('round') && true;
const BB_KEEPER_LIVE: boolean = on('keeper') && true;
const BOOSTBALL_GOAL_BLAST: boolean = on('blast') && true;
const BB_BOOST_LONG: boolean = on('boostlong') && true;
