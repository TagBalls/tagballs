/* Teammates, rivals and head-to-head records (NEXT-SLICES S5; server/pairStats.ts, client/ui/profilePairs.tsx,
   client/pages/Compare.tsx). Off: the profile's Stats place shows "Played with" as before, /compare is not a page and
   GET /api/history/<name>/mates answers exactly as before. On: Stats shows "You and <name>" (someone else's profile,
   signed in) and Teammates and rivals one click deeper; /compare/<a>/<b> is the full view; /mates also leaves out
   hidden players and blocked rows. Forced either way with globalThis.__TB_PAIR_STATS before the first import (tests);
   nothing in a production bundle sets it. */
export const PAIR_STATS_LIVE: boolean = (globalThis as { __TB_PAIR_STATS?: boolean }).__TB_PAIR_STATS ?? true;
