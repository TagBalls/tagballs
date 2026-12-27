/* World's seats, one game per account: which of two seats is the
   older join, a room's seat kind, Ranked alone, and telling a room to drop an account. Plain functions over the World
   state they name (SeatHost); World keeps that state. */
import { TWO_SEATS_LIVE } from '../shared/twoSeatsLive';
import { specsOf } from './casualLeft';
import { isPlaceRoom, rankedArrivals, type SeatKind, type Seats } from './seatKinds';
import type { PresenceRoom } from './social';
import type { World } from './worker';

type SeatHost = Pick<World, 'api' | 'dir' | 'joinTickets' | 'lastSeat' | 'roomCall' | 'seats' | 'sql'>;
/* a seat in `room` (stamped `at` by its server) is an older join than the account's last seat. Both tickets on
   record: rooms on one process go by that process's stamps (one clock, and the process already kept the join it
   handled last, net.rs evict), rooms on two processes by World's ticket order. Else, both rooms on one server, that
   server's stamps; else the order World heard them */
export function seatOlder(w: SeatHost, user: number, room: string, at: number, last: { room: string; at: number }) {
  const tk = w.joinTickets.get(user);
  const mine = tk?.get(room), theirs = tk?.get(last.room);
  if (mine && theirs) return mine.base && mine.base === theirs.base ? last.at > at : mine.seq < theirs.seq;
  const h = w.dir.get(room)?.host;
  return !!h && h !== 'new' && h === w.dir.get(last.room)?.host && last.at > at;
}
/* a room's seat kind (seatKinds.ts), World's own word: its report (a Hangout room, someone's place) or its setup
   (room_configs.hangout: Hangout rooms, homes, places). TWO_SEATS_LIVE off: every room is a game (one seat). */
export function seatKindOf(w: SeatHost, room: string): SeatKind {
  if (!TWO_SEATS_LIVE) return 'game';
  const d = w.dir.get(room);
  if (d && isPlaceRoom(d)) return 'place';
  if (/^pub-/.test(room)) return 'game';
  return w.sql.get('SELECT 1 FROM room_configs WHERE code = ? AND hangout IS NOT NULL', room) ? 'place' : 'game';
}
/* Ranked is alone (seatKinds.ts rankedArrivals): a game's report, ranked now and not over, newly lists players (it
   turned rated after they joined, they just joined, or World has just started). Each one's place goes: World's place
   seat, and any place room whose report lists them (after a restart). Never the game. TWO_SEATS_LIVE off: nothing (no
   place is kept beside a game). */
export function rankedAlone(w: SeatHost, id: string, was: PresenceRoom | undefined, st: PresenceRoom) {
  if (!TWO_SEATS_LIVE) return;
  const fresh = rankedArrivals(was, st, specsOf(st.people));
  if (!fresh.length) return;
  const who = new Set(fresh);
  /* (room, account) pairs told to drop, once each */
  const out = new Map<string, Set<number>>();
  const drop = (room: string, u: number) => (out.get(room) ?? out.set(room, new Set()).get(room)!).add(u);
  for (const u of fresh) {
    const s = w.lastSeat.get(u);
    if (!s) continue;
    const next: Seats = { ...s };
    if (next.game?.room === id && !next.game.ranked) next.game = { ...next.game, ranked: true };
    if (next.place && next.place.room !== id) {
      drop(next.place.room, u);
      delete next.place;
    }
    w.lastSeat.set(u, next);
  }
  for (const [rid, e] of w.seats) {
    if (rid === id || !e.users.some((u) => who.has(u)) || !(isPlaceRoom(e) || seatKindOf(w, rid) === 'place')) continue;
    for (const u of e.users) if (who.has(u)) drop(rid, u);
    e.users = e.users.filter((u) => !who.has(u));
  }
  for (const [room, us] of out) for (const u of us) void evictFrom(w, room, u);
}
/* a ranked seat (alone, seatKinds.ts): a ranked line match's room or a public rated game */
export function seatRanked(w: SeatHost, room: string) {
  return !!w.dir.get(room)?.rankedLock || !!w.seats.get(room)?.ranked || w.api.ranked.holds(room);
}

/* tells a room's Durable Object to drop an account: it joined another game, or an admin kicked or banned it */
export function evictFrom(w: SeatHost, room: string, user: number, why: 'elsewhere' | 'kick' | 'ban' | 'block' = 'elsewhere') {
  return w.roomCall(room, `evict?user=${user}&why=${why}`)
    .then((r) => r.ok)
    .catch(() => false);
}
