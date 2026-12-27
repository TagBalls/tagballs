export type LeaveTo = { place: string } | { game: true };

/* a note older than this is not this leave's (the door's navigation never got as far as the old page's leave) */
const LEAVE_TO_MS = 15_000;
let pending: { to: LeaveTo; at: number } | null = null;

/* this account may say where it went: signed in, 13 or over, shows online to everyone */
export function mayShowWhere(me: { kid?: boolean } | null | undefined, s: { showOnline?: boolean; onlineWho?: 'everyone' | 'friends' }): boolean {
  return !!me && !me.kid && s.showOnline !== false && (s.onlineWho ?? 'everyone') === 'everyone';
}
/* the door's note: going to `place` (a Hangouts place id), into a copy World called private or not */
export function noteGoingTo(place: string | undefined, priv: boolean, may: boolean, now = Date.now()) {
  pending = place && !priv && may ? { to: { place }, at: now } : null;
}
/* the leave's `to`, once: the door's note while fresh, else `game` when another game page replaces this one and the
   account may say so, else none */
export function takeLeaveTo(o: { toGame: boolean; may: boolean }, now = Date.now()): LeaveTo | undefined {
  const p = pending;
  pending = null;
  if (p && now - p.at <= LEAVE_TO_MS) return p.to;
  return o.toGame && o.may ? { game: true } : undefined;
}
