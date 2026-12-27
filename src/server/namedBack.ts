
const UNREACHED_GAME_MSG = 'Couldn’t reach that game’s server. Try again in a moment, or pick another game.';

/* someone: the game's room reported people within ROOM_STALE_MS; box: its server's address (worker.ts boxUrl);
   second: the page's second way back (cf2). null: not this rule (the old way) */
export function namedBack(o: { someone: boolean; box: string | null; second: boolean }): { host: string } | { refused: string } | null {
  if (!o.someone) return null;
  if (!o.box || o.second) return { refused: UNREACHED_GAME_MSG };
  return { host: o.box };
}
