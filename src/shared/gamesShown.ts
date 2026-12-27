export interface ShownRoom {
  /* people on teams plus held seats (host.ts summarize) */
  humans?: number;
  /* each person in it, players then spectators */
  people?: readonly unknown[];
}

export const hasPeople = (r: ShownRoom) => (r.humans ?? 0) > 0 || (r.people?.length ?? 0) > 0;
export const gamesShown = <T extends ShownRoom>(rooms: readonly T[]): T[] => rooms.filter(hasPeople);
