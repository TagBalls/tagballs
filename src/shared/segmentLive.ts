/* A correction's drawn segment (client.ts reconcile). After a snapshot the client replays your inputs and rebuilds the
   path your ball is drawn along for the tick it's in. It ran that segment back from the ball's new position along its
   speed after the step; a push that landed at the end of that step (a bomb, a boost, a bounce) was then on the
   segment a whole tick early, so a right bomb guess still drew the ball 13 px ahead for a frame and a correction
   easing out over the next 100 ms (the feel audit's "early bomb snap": 60 a minute in bomb play at 0 and 15 ms). With
   this, the segment starts where the replay's last step really started. Measured with scripts/feel-audit.ts --focus bomb. */
const SEGMENT_LIVE = true;

/* Tests switch it for themselves: globalThis.__TB_SEGMENT = true or false before the first import, or TB_SEGMENT=1 or 0
   for a Node process (a client's `segmentReal` can be set too). */
const g = globalThis as { __TB_SEGMENT?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_SEGMENT;
export const SEGMENT_ON = g.__TB_SEGMENT ?? (env === '1' ? true : env === '0' ? false : SEGMENT_LIVE);

const envB = g.process?.env?.TB_SEGMENT_BOUNCE;
export const SEGMENT_BOUNCE = (g as { __TB_SEGMENT_BOUNCE?: boolean }).__TB_SEGMENT_BOUNCE ?? (envB === '1' ? true : envB === '0' ? false : true);
