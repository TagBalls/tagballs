/* The replay skip's reach rule (client.ts reconcile, game/replaySkip.ts otherKeysDiffer). The skip compares the keys a
   replay would now step every other ball with against the keys it was stepped with; a bot changes keys every two or
   three ticks and the guess for a tick past the snapshot is made afresh from each new snapshot, so in an online game
   with bots almost every snapshot replayed in full (harbor online: 581 full, 55 skipped; at 10x CPU the page spent
   600 ms a second in reconcile). A fresh guess for a ball that can't touch your ball before the drawn moment can't
   change your ball's replay; its own path is put right by the next snapshot either way (a position or speed that
   differs there is a full reconcile). So a differing guess counts only for a ball within reach: the two balls closing
   at their speeds plus the most one can gain in the window (a boost tile's speed), two radii and `margin` tiles to
   spare. Measured with scripts/replay-skip-test.ts (harbor with bots). */
const SKIP_REACH_LIVE = true;
export const SKIP_REACH = { margin: 0.3 } as const;

/* Tests switch it for themselves: globalThis.__TB_SKIP_REACH = true or false before the first import, or
   TB_SKIP_REACH=1 or 0 for a Node process (a client's `skipReach` can be set too). */
const g = globalThis as { __TB_SKIP_REACH?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_SKIP_REACH;
export const SKIP_REACH_ON = g.__TB_SKIP_REACH ?? (env === '1' ? true : env === '0' ? false : SKIP_REACH_LIVE);
