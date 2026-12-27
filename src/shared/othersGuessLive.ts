/* Other balls' keys past the newest snapshot (client.ts guessTune, game/othersSmooth.ts plan). TRACK: each axis is
   steered the way a bot drives (server/botDrive.ts keysToward), toward the speed its recent snapshots averaged, held
   on while its recent keys were always on and off while never, with the physics' push, top speed and damping carried
   from the snapshot's speed. TB_OTHERS_TRACK = 1 or 0.
   Off: measured with scripts/others-smooth-test.ts (cf and cf-mend, 35 / 80 / 150 ms) it halves other balls' error
   p50 at 150 ms (2.0 to 1.1 px) but raises their wobble 5 to 46%; the recent average push the client guesses with now is
   the least wobbly rule tried (holding the snapshot's keys, a likelihood-weighted mix, this). Keys guessed exactly right
   (scripts/others-guess-test.ts, 80 ms): the average push 53%, holding the snapshot's keys 77%, inferred from the
   speed change 50%; position after 12 ticks of free motion within 0.3 px of each other for all of them. */
/* th: how far off the speed it holds (tiles/s) before an axis is pressed */
export const TRACK = { th: 0.15 } as const;

const g = globalThis as { __TB_OTHERS_TRACK?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_OTHERS_TRACK;
