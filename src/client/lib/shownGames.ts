import { useMemo } from 'react';
import { gamesShown, type ShownRoom } from '../../shared/gamesShown';
import { leftGames } from '../game/joinUrl';
import { pulseAt, usePulse } from './pulse';
import { useGameKeep } from './gameKeep';
import { useFrameGame } from './playWindow';

/* the list's cache (3 s) and a moment */
const LEFT_SETTLE_MS = 4_000;

/* `at`: when this answer came (lib/pulse.ts pulseAt) */
export function shownGames<T extends ShownRoom & { id: string }>(rooms: readonly T[] | undefined | null, at: number): T[] {
  const left = leftGames();
  return gamesShown(rooms ?? []).filter((r) => !left.some((l) => l.id === r.id && at < l.at + LEFT_SETTLE_MS));
}

/* the live games from the combined poll, as shown (undefined until the first answer) */
export function useShownGames<T extends ShownRoom & { id: string }>(): T[] | undefined {
  const rooms = usePulse<T[]>('rooms');
  /* (a leave changes what shows before the next answer: the kept game going redraws the page, and the left list is
     part of the key) */
  const keep = useGameKeep();
  const leftKey = leftGames().map((l) => `${l.id}@${l.at}`).join();
  return useMemo(() => (rooms ? shownGames(rooms, pulseAt('rooms')) : undefined), [rooms, keep, leftKey]);
}

/* the games' tags: "You're here" on the game kept behind this page, "You left" on one left in the last few minutes */
export type GameTag = 'here' | 'left';
export const TAG_WORDS: Record<GameTag, string> = { here: "You're here", left: 'You left' };
export const tagOf = (id: string, hereId: string | null): GameTag | null => (id === hereId ? 'here' : leftGames().some((l) => l.id === id) ? 'left' : null);

/* the game this browser is in while another page shows (playing or spectating): its room and the way back */
export function useHereGame() {
  const keep = useGameKeep();
  const game = useFrameGame();
  return keep.away && keep.href && game && game.room && !game.closed ? { game, room: game.room, href: keep.href } : null;
}
