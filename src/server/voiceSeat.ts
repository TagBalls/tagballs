/* Who is seated for voice relay credentials (api.ts voiceSeatRefusal, World's voiceSeated in worker.ts): an account or a
   guest browser id that a fresh room report lists (a game, a Hangout room or someone's place: every room reports), or
   an account World seated in the last VOICE_SEAT_GRACE_MS, a game seat or a place seat (seatKinds.ts: one of each), the
   newer of the two, so a page just sent to a room gets the relay before that room's next report. Pure: the tables are in
   scripts/voice-relay-budget-test.ts section 9. */
import { limit } from './limits';
import type { Seats } from './seatKinds';

const VOICE_SEAT_GRACE_MS = limit('voiceSeat.VOICE_SEAT_GRACE_MS');

export function voiceSeatedNow(
  who: { user: number } | { gid: string },
  reports: Iterable<{ at: number; users: number[]; gids?: string[] }>,
  held: Seats | undefined,
  now: number,
  staleMs: number,
): boolean {
  for (const e of reports) if (now - e.at <= staleMs && ('user' in who ? e.users.includes(who.user) : !!e.gids?.includes(who.gid))) return true;
  if (!('user' in who) || !held) return false;
  const got = Math.max(held.game?.got ?? -Infinity, held.place?.got ?? -Infinity);
  return now - got < VOICE_SEAT_GRACE_MS;
}
