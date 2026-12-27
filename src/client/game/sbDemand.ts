/* The scoreboard on demand (shared/wireSizeLive.ts SB_DEMAND, session.rs View.sbe): what the page's readers of the live
   rows ask for and when they show them. The rates themselves are GameClient.sbWant; the rows the page shows are
   GameClient.rowsNow (none from a past game). */
import { useEffect, useLayoutEffect, useReducer, useState } from 'react';
import type { GameClient } from './client';

/* a board shows the page's rows at once when they are as fresh as a page getting them every second has (came in the
   last BOARD_FRESH_MS, or the room sends every second anyway), else only once the rows its opening asked for come,
   or after BOARD_WAIT_MS whatever the page has (the room's answer to a rise is the next room tick: a round trip) */
const BOARD_FRESH_MS = 1500;
const BOARD_WAIT_MS = 1000;

interface BoardOpen {
  at: number;
  seq: number;
  fresh: boolean;
}

/* at the board's first render (before its effect says the rate): what it may show */
function boardOpen(c: Pick<GameClient, 'sbLive' | 'sbRate' | 'statsSeq' | 'statsAt'>, now: number): BoardOpen {
  return { at: now, seq: c.statsSeq, fresh: !c.sbLive || c.sbRate === 1 || now - c.statsAt < BOARD_FRESH_MS };
}

/* the board shows its rows: fresh at its opening, rows came since, or it has waited long enough */
const boardReady = (o: BoardOpen, c: Pick<GameClient, 'statsSeq'>, now: number) => o.fresh || c.statsSeq > o.seq || now - o.at >= BOARD_WAIT_MS;

/* A scoreboard up (Play.tsx Scoreboard, pinned or on Tab/Esc): the page asks for every second while it is mounted, and
   it draws only once its rows are fresh (false: draw nothing yet). Rendered again the moment fresh rows come. */
export function useSbBoard(client: GameClient): boolean {
  const [open] = useState(() => boardOpen(client, performance.now()));
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    client.sbBoards++;
    client.sbCheck();
    return () => {
      client.sbBoards--;
      client.sbCheck();
    };
  }, [client]);
  const ready = boardReady(open, client, performance.now());
  useEffect(() => {
    if (ready) return;
    const off = client.subscribe(() => {
      if (client.statsSeq > open.seq) bump();
    });
    const t = setTimeout(bump, BOARD_WAIT_MS);
    return () => {
      off();
      clearTimeout(t);
    };
  }, [client, open, ready]);
  return ready;
}

/* The ranked badge (ui/ratedBadge.tsx) decides from your seconds played (cell 14: shared/rated.ts liveRanked) whenever
   you count in a ranked game being played, not only while "Play m:ss more to count" shows: rows a few seconds old
   understate your time, so a line that went would come back, and a line about to show would show late. Every second
   then, as before the scoreboard on demand. Also while a ranked game is pending for you when you would count (code
   'pending' comes only past the guest, stats-off and late checks: ranked.rs outlook): at the turn to ranked your
   seconds are then a second old at most, not missing, so the line never says "Play m:ss more" beside "now ranked". */
export const rankedWantsRows = (s: { you?: { counts: boolean; code?: string } } | null | undefined, phase: string, hidden: boolean) =>
  !hidden && phase !== 'ended' && (!!s?.you?.counts || s?.you?.code === 'pending');

/* rows came (a whole `stats` or the changes `statsd`): f runs as they come, before the game takes them in, so f only
   asks for a render (React draws after this message is handled, on the new rows). The ranked badge draws on rows
   this way, not only on its 1 s countdown tick. */
export const onRowsCame = (client: Pick<GameClient, 'onRoomMsg'>, f: () => void) => client.onRoomMsg((m) => void ((m.t === 'stats' || m.t === 'statsd') && f()));
