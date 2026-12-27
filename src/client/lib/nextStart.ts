import { TICK_RATE, TIMING } from '../../shared/constants';

export type NextGameView = {
  state: { phase: string; phaseEnds: number; party?: { round: number; rounds: number } | null };
  /* countLen: the room's countdown when not TIMING.startCountdown (protocol.ts RoomInfo; a casual game's 20 s) */
  room: { private?: boolean; countLen?: number } | null;
  closed?: boolean;
  serverTickNow(now: number): number;
};
export type NextStart = { ticks: number; secs: number; label: 'Next' | 'Starts'; clock: string };

const clockOf = (ticks: number) => {
  const s = Math.max(0, Math.ceil(ticks / TICK_RATE));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function nextStart(game: NextGameView | null | undefined, now = performance.now()): NextStart | null {
  if (!game || game.closed || !game.room) return null;
  const st = game.state;
  if (!st.phaseEnds) return null;
  const left = Math.max(0, st.phaseEnds - game.serverTickNow(now));
  let ticks: number;
  if (st.phase === 'countdown') ticks = left;
  else if (st.phase === 'ended') {
    if (game.room.private && !(st.party && st.party.round < st.party.rounds)) return null;
    ticks = left + (game.room.countLen ?? TIMING.startCountdown);
  } else return null;
  return { ticks, secs: Math.max(0, Math.ceil(ticks / TICK_RATE)), label: st.phase === 'countdown' ? 'Starts' : 'Next', clock: clockOf(ticks) };
}
