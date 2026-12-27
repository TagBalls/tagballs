/* How often a game room reports to World. Rooms used to report every 2 s
   whatever happened, and at a few hundred rooms those reports were most of World's calls. Now a room still looks every
   REPORT_CHECK_MS, but sends only when its report changed (a join or leave, a score, the phase, bots coming or going)
   or its beat passed since the last one: ROOM_BEAT_MS when World's answer names it, else REPORT_BEAT_MS. World drops
   a room it hasn't heard from in ROOM_STALE_MS (liveRooms, presenceRooms), so the beat keeps two missed beats of
   margin. World's answer carries the next site update notice, so rooms learn of one within a beat (notices come
   minutes ahead). */
export const REPORT_BEAT_MS = 8_000;
export const ROOM_BEAT_MS = 20_000;
export const ROOM_STALE_MS = 60_000;

