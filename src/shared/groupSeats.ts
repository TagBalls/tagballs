
import type { GroupView } from './groups';

/* a member's sit-outs for want of a seat: how many, and the group's game (its seq) they last sat out */
interface SitOut {
  n: number;
  at: number;
}
export type SitOuts = Record<string, SitOut>;

/* the order members get seats: `last` is the seq of the group's game before this one; `side`: picked Red or Blue */
export function seatOrder<T extends { key: string; side?: boolean }>(list: readonly T[], sits: SitOuts | undefined, last: number): T[] {
  const s = sits ?? {};
  return list
    .map((m, i) => ({ m, i }))
    .sort((a, b) => {
      const sa = s[a.m.key], sb = s[b.m.key];
      return +(sb?.at === last && last > 0) - +(sa?.at === last && last > 0) || (sb?.n ?? 0) - (sa?.n ?? 0) || +!!b.m.side - +!!a.m.side || a.i - b.i;
    })
    .map((x) => x.m);
}

/* after a start: those who watched for want of a seat counted (seq: this game's), only members still here kept */
export function sitOutsAfter(sits: SitOuts | undefined, waited: readonly string[], seq: number, members: readonly string[]): SitOuts | undefined {
  const out: SitOuts = {};
  for (const k of members) if (sits?.[k]) out[k] = sits[k];
  for (const k of waited) out[k] = { n: (out[k]?.n ?? 0) + 1, at: seq };
  return Object.keys(out).length ? out : undefined;
}

/* "A, B and C" */
const names = (n: readonly string[]) => (n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`);

/* the group's line naming who watches this game for want of a seat (none: null) */
export function waitLine(who: readonly string[]): string | null {
  if (!who.length) return null;
  return who.length === 1 ? `${who[0]} watches this one: not enough seats. Next seat is theirs.` : `${names(who)} watch this one: not enough seats. Next seats are theirs.`;
}

/* the lobby's line before Start when the game can't hold everyone playing: seats in all, players on the page */
export function seatsNote(seats: number, players: number): string | null {
  if (!(seats > 0) || players <= seats) return null;
  const out = players - seats;
  return `${seats} ${seats === 1 ? 'seat' : 'seats'} for ${players}: ${out} ${out === 1 ? 'watches' : 'watch'} each game, in turns`;
}

/* the room a group game's join path names: a public game's id (/play?room=), a custom or hosted game's code (/g/, /h/) */
function groupGameRoom(join: string): string {
  const [path, q = ''] = join.split('?');
  return new URLSearchParams(q).get('room') ?? path.split('/')[2] ?? '';
}

/* the group game start you watch for want of a seat, if it is this room (its seq), else 0 */
/* (the game page: client/lib/groupWait.ts) */
export function groupWaitHere(view: GroupView | null | undefined, room: string): number {
  if (!view?.wait || !view.game || !room || view.game.seq !== view.wait) return 0;
  return groupGameRoom(view.game.join) === room ? view.wait : 0;
}
