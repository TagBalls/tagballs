
/* how much a clip keeps, seconds */
export const CLIP_SECONDS = 15;
/* the longest clip the server takes, ticks (a little over CLIP_SECONDS, for the buffer's slack) */
export const CLIP_TICKS_MAX = 20 * 60;
/* biggest clip file, bytes (gzip). 15 s of 12 v 12 is about 40 KB; the map rides along in the file, and a big map
   with art can be a few hundred KB */
export const CLIP_MAX_BYTES = 1_500_000;

/* saved clips per account (more for TagBalls Plus, like shared replays), and in a signed-out browser */
export const CLIPS_MAX = 50;
export const CLIPS_MAX_PLUS = 200;
export const CLIP_THUMB_MAX = 60_000;

