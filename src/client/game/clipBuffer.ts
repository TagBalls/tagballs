/* The clip buffer: the last few seconds of the game on screen, kept in memory so the Clip button (and /clip, its key,
 /homeclip) can save them as a clip at any moment.

 Why here and not on the server: the browser already gets every snapshot and message, in Practice and Sandbox too,
 and spectators get the same as players. The match recorder (recorder.ts) can't be cut from (it streams into gzip as
 it goes, and it's off for spectators, practice and anyone who turned recording off), so this keeps its own short
 ring: frames at 30 a second plus the messages the recorder keeps, about 16 s of them. A clip is written in the
 recorder's own .tbreplay format (replay.ts), so the viewer, sharing and the server's checks take it as is, and no
 message goes to the server (no protocol change). Chat isn't kept: clips can go on the home page.

 Cost: one shallow copy of each ball every other tick and a push; trimming is amortized. Nothing is compressed until
 a clip is made.

 Longer clips (CLIPS_LIVE, `long`): the last 60 s (CLIP_LENGTHS) and Start clip / End clip (a mark, up to
 CLIP_REC_MAX_S). Each frame is packed as it comes instead of copied (packBalls: 10 int32 a ball and each ball's
 extras after them, the numbers writeFrame writes, already rounded the way it rounds them, so a clip comes out byte for byte the same as from the
 balls themselves), so 61 s packed holds less than the 16 s of ball copies kept today. Messages stay as they are (a
 few a second). Measured in scripts/clips-long-test.ts (12 v 12, heap plus typed arrays). */
import type { MapDef } from '../../shared/map';

import { type ReplayHeader } from './replay';

export interface MadeClip {
  file: Uint8Array;
  header: ReplayHeader;
  map: MapDef;
  room?: string | null;
  test?: boolean;
}

