
export type SeatKind = 'game' | 'place';
interface HeldSeat {
  room: string;
  /* the room's stamp (its server's clock) and when World heard it */
  at: number;
  got: number;
  ranked?: true;
}
export interface Seats {
  game?: HeldSeat;
  place?: HeldSeat;
}
/* a seat is forgotten for presence and members this long after World heard it (worker.ts roomsOf, membersOf) */
const SEAT_KEEP_MS = 864e5;

interface SeatAsk {
  kind: SeatKind;
  room: string;
  at: number;
  now: number;
  ranked: boolean;
  /* a ranked game is under way for the account (rankedUnderWay): a place seat loses to it */
  rankedLive?: boolean;
}
/* after a seat: the account's seats, the rooms that drop it, and whether this seat lost (an older join than the one
   held of its kind: its own room drops it and nothing else changes) */
interface SeatStep {
  seats: Seats;
  drop: string[];
  lost: boolean;
}

const other = (k: SeatKind): SeatKind => (k === 'game' ? 'place' : 'game');

/* `older(held)`: this seat is an older join than `held`, a seat of the same kind in another room (worker.ts seatOlder) */
export function takeSeat(had: Seats | undefined, s: SeatAsk, older: (held: HeldSeat) => boolean): SeatStep {
  const seats: Seats = { ...had };
  const cur = seats[s.kind];
  if (cur && cur.room !== s.room && older(cur)) return { seats, drop: [s.room], lost: true };
  if (s.kind === 'place' && s.rankedLive) return { seats, drop: [s.room], lost: true };
  const drop: string[] = [];
  if (cur && cur.room !== s.room) drop.push(cur.room);
  const o = seats[other(s.kind)];
  /* (the same room held as the other kind: World's word on it changed, one seat there) */
  if (o && o.room === s.room) delete seats[other(s.kind)];
  /* (ranked is alone: a ranked game takes out the place; a place never takes out a game, ranked or over: its page
     leaves it, and a ranked one under way made the place lose above) */
  else if (o && s.ranked) {
    drop.push(o.room);
    delete seats[other(s.kind)];
  }
  seats[s.kind] = { room: s.room, at: s.at, got: s.now, ...(s.ranked ? { ranked: true as const } : {}) };
  return { seats, drop, lost: false };
}

/* A room's last report still lists the account (World lost its seats in a restart, or the report came first): it drops
   the account when the new seat takes it out by the same rules (its kind; a ranked game seat takes out a place too). A
   place seat never drops a game here (strayGames is the one exception) */
export const reportDrops = (kind: SeatKind, ranked: boolean, roomKind: SeatKind): boolean => roomKind === kind || (kind === 'game' && ranked);

/* a place seat after a World restart (World holds no game seat for them) while two or more games that are not ranked
   list them: one game an account, and World cannot tell which is the newer join, so every one goes, as before two
   seats. One game listed, or a game seat held: nothing (the next game seat sorts it) */
export const strayGames = (heldGame: string | undefined, listed: string[]): string[] => (!heldGame && listed.length > 1 ? listed : []);

/* A ranked game under way for an account, so a place seat loses (judged now, never from a flag kept since the join):
   - a ranked room's report heard within staleMs lists them as a player and its game is not over (phase 'ended'), or
   - World seated them in a ranked game under RANKED_GUESS_MS ago and has heard no report from that room since (a report
     since the seat says where they are: listed, the rule above; not listed, they left).
   `listed`: the other rooms whose last report lists them. */
const RANKED_GUESS_MS = 60_000;
interface ListedRoom {
  at: number;
  phase?: string;
  ranked: boolean;
  player: boolean;
}
export function rankedUnderWay(listed: ListedRoom[], game: HeldSeat | undefined, gameHeard: number | undefined, now: number, staleMs: number): boolean {
  if (listed.some((r) => r.ranked && r.player && r.phase !== 'ended' && now - r.at < staleMs)) return true;
  return !!game?.ranked && now - game.got < RANKED_GUESS_MS && (gameHeard === undefined || gameHeard <= game.got);
}

/* A game room's report (worker.ts report): the accounts it newly lists as players while ranked and not over (the game
   just turned rated, they just joined it, or it is the first report World has heard from it). Their place goes. */
export function rankedArrivals(was: { ranked?: boolean; users: number[] } | undefined, now: { ranked?: boolean; phase?: string; users: number[]; hang?: boolean; place?: number }, specs: number[]): number[] {
  if (!now.ranked || now.phase === 'ended' || isPlaceRoom(now)) return [];
  return now.users.filter((u) => !specs.includes(u) && (!was?.ranked || !was.users.includes(u)));
}

/* every room an account holds, heard within SEAT_KEEP_MS */
export function seatRooms(s: Seats | undefined, now: number): string[] {
  const out: string[] = [];
  for (const k of ['game', 'place'] as const) {
    const x = s?.[k];
    if (x && now - x.got < SEAT_KEEP_MS) out.push(x.room);
  }
  return out;
}

/* nothing held within SEAT_KEEP_MS: the account's entry can go */
export const seatsStale = (s: Seats, now: number): boolean => seatRooms(s, now).length === 0;

/* Presence (social.ts roomsByUser): an account listed in two rooms' reports shows the game, else the place. A place is a
   room reported as a Hangout room or someone's place. `had`: the room shown so far, `next`: another room listing them. */
export const isPlaceRoom = (r: { hang?: boolean; place?: number }): boolean => !!r.hang || typeof r.place === 'number';
export const showsOver = (had: { hang?: boolean; place?: number } | undefined, next: { hang?: boolean; place?: number }): boolean => !had || !isPlaceRoom(next) || isPlaceRoom(had);
