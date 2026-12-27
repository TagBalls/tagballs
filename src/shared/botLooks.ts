import type { PlayerInfo } from './protocol';

/* how a seat is shown: as it is (a place to dress bots, if you want them to look like something) */
export const shownSeat = (p: PlayerInfo): PlayerInfo => p;
export const shownSeats = (m: Map<number, PlayerInfo>): Map<number, PlayerInfo> => m;
