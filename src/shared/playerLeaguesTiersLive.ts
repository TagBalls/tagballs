/* The player league tiers switch (LEAGUES-L2: shared/playerLeagueDraft.ts, server/playerLeague/draft.ts): a region's
   league in up to three tiers (Major, Minor, Novice), captains a League manager approves, a live snake draft per tier
   and free agents. The switch decides only whether a NEW season uses tiers: a season opened while it is on keeps its
   tiers until it ends (settings.tiered), even if the switch is turned off meanwhile, so a rollback never strands a
   draft or a tiered schedule; a season opened while it is off runs as L1 (one tier, teams by hand or Balance, its
   draft routes answer 404, no tier switcher, no draft page, no novice tick on the sign-up form) even after it is
   turned on. Pages follow the season (its view carries `tiers` only when it has them). The new tables stay; nothing
   to migrate either way. Needs PLAYER_LEAGUES_ON. Turning it on is this one line and a site deploy. Tests switch it for themselves:
   globalThis.__TB_PL_TIERS = true or false before the first import (a page: an init script; an e2e on the Rust base:
   `// e2e-env: TB_PL_TIERS=1`), or TB_PL_TIERS=1 or 0 for a Node server. */
import { PLAYER_LEAGUES_ON } from './playerLeaguesLive';

const PLAYER_LEAGUES_TIERS_LIVE = true;
const g = globalThis as { __TB_PL_TIERS?: boolean | string; process?: { env?: Record<string, string | undefined> } };
const flag = (v: unknown) => (v === true || v === '1' || v === 'true' ? true : v === false || v === '0' || v === 'false' ? false : undefined);
export const PL_TIERS_ON: boolean = PLAYER_LEAGUES_ON && (flag(g.__TB_PL_TIERS) ?? flag(g.process?.env?.TB_PL_TIERS) ?? PLAYER_LEAGUES_TIERS_LIVE);
