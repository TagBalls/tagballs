/* The seat line on a Casual joiner game's page (shared/seatLine.ts, S8): a watcher in line for the next free seat asks
   World for its place every SEAT_LINE.pollMs (POST /api/wait/line); on its turn World holds a seat for it, the page
   counts "Joining in 3, 2, 1" (none when the room counts takeovers itself: World's rc) and sends the team pick, which
   World's seat check admits (lib/joinerStray.ts joinerTeamAsk). Only game pages load it. */
import { useEffect, useReducer, useState } from 'react';
import { api } from './api';
import { guestId } from './guestId';
import { SEAT_LINE, type SeatLineView } from '../../shared/seatLine';
import { TEAM_BLUE, TEAM_RED, type Team } from '../../shared/constants';
import type { GameClient } from '../game/client';

/* the team to sit on: the one you were moved from when it has a seat for a person, else the emptier one */
function seatTeam(people: (t: Team) => number, size: number, was?: Team): Team | null {
  const free = ([TEAM_RED, TEAM_BLUE] as Team[]).filter((t) => people(t) < size);
  if (!free.length) return null;
  if (was !== undefined && free.includes(was)) return was;
  return free.sort((a, b) => people(a) - people(b))[0];
}
/* seconds left of the page's count, from World's go (at, page clock); 0 when the room counts itself */
const seatCount = (at: number, rc: boolean, now: number) => Math.max(0, Math.ceil(((rc ? 0 : SEAT_LINE.countMs) - (now - at)) / 1000));

interface S { on: boolean; place: number; go: boolean; rc: boolean; at: number }
const OFF: S = { on: false, place: 0, go: false, rc: false, at: 0 };
const ask = (room: string, on: boolean) => api<SeatLineView>('/wait/line', { method: 'POST', body: { gid: guestId(), room, on } });

/* (can: still watching this room; false once seated or gone, which leaves the line) */
export function useSeatLine(client: GameClient, can: boolean) {
  const room = client.room?.id ?? '';
  const [v, setV] = useState<S>(OFF);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!v.on || v.go || !room) return;
    let dead = false;
    const poll = () => ask(room, true).then(
      (r) => !dead && setV((x) => (x.on ? (r.place > 0 ? { ...x, place: r.place, go: !!r.go, rc: !!r.rc, at: r.go ? Date.now() : 0 } : OFF) : x)),
      (e: Error) => {
        if (dead) return;
        setV(OFF);
        client.sayError(e.message);
      },
    );
    void poll();
    const t = setInterval(poll, SEAT_LINE.pollMs);
    return () => {
      dead = true;
      clearInterval(t);
    };
  }, [v.on, v.go, room]);
  /* (your turn: the count, then the seat; no seat by the end of the hold: out of line) */
  useEffect(() => {
    if (!v.go) return;
    const t = setInterval(() => {
      tick();
      if (seatCount(v.at, v.rc, Date.now()) > 0) return;
      const size = client.room?.settings.teamSize ?? 0;
      const people = (team: Team) => [...client.players.values()].filter((p) => p.team === team && !p.bot && !p.spare).length;
      const team = seatTeam(people, size, client.watching?.team);
      if (team !== null) {
        clearInterval(t);
        setV(OFF);
        client.send({ t: 'team', team });
      } else if (Date.now() - v.at > SEAT_LINE.holdMs) {
        clearInterval(t);
        setV(OFF);
      }
    }, 250);
    return () => clearInterval(t);
  }, [v.go, v.at]);
  useEffect(() => {
    if (can || !v.on) return;
    setV(OFF);
    void ask(room, false).catch(() => {});
  }, [can]);
  const toggle = (on: boolean) => {
    if (!on && v.on) void ask(room, false).catch(() => {});
    setV(on ? { ...OFF, on: true } : OFF);
  };
  return { on: v.on, place: v.place, count: v.go ? seatCount(v.at, v.rc, Date.now()) : null, toggle };
}
