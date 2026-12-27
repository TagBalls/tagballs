/* Other balls drawn smoother (client.ts othersSmooth, game/othersSmooth.ts), measured with scripts/others-smooth-test.ts
. Past the newest snapshot, other balls' keys turn from what it
   said toward their recent average push (bots change keys every 2 or 3 ticks), and away from your ball their
   corrections blend in softer; near your ball they're as before, a little quicker. 30 to 60 ms with the live server
   timing: their wobble 4 to 5 times rarer, corrections over 4 px 6 to 9 times rarer, the same or smaller error p99;
   your own ball and the gap when you're tagged unchanged or better. */
const OTHERS_SMOOTH_LIVE = true;

/* Tests switch it for themselves: globalThis.__TB_OTHERS_SMOOTH = true or false before the first import, or
   TB_OTHERS_SMOOTH=1 or 0 for a Node process. */
const g = globalThis as { __TB_OTHERS_SMOOTH?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_OTHERS_SMOOTH;
export const OTHERS_SMOOTH_ON = g.__TB_OTHERS_SMOOTH ?? (env === '1' ? true : env === '0' ? false : OTHERS_SMOOTH_LIVE);
