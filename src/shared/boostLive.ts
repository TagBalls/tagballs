/* Boost and Boostball (shared/boost.ts, shared/minis/groupH.ts) are live (protocol 20). Setting globalThis.__TB_BOOST = false hides
   the Boost rule, the editor's Boost setting and pads, and Boostball everywhere players pick or see games, and Boost
   never runs (boostOn). (Protocol 20 came with it: older clients don't predict boost.) */
export const BOOST_LIVE = (globalThis as { __TB_BOOST?: boolean }).__TB_BOOST !== false;
/* (tests switch Boost on for themselves: boostOn reads this) */
export const BOOST_RUN = { on: BOOST_LIVE };
