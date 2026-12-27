/* The Node server (index.ts) runs no game room: every game plays on the game servers (tb-rooms, the Rust room; TS-OFF
   stage 8). What a player is told when a game or a champion challenge is asked of it. Online games locally:
   `npm run dev:rust` (scripts/dev-rust.ts). */
export const GAMES_ON_SERVERS = 'Games play on the game servers.';
const CHALLENGES_ON_SERVERS = 'Champion challenges play on the game servers.';

/* index.ts's createRoom (api.ts): every room asked for is refused with its line. Each caller answers the message (a
   503 with it; a cup's next tick tries again; leagueChallenge.ts makeChallengeRoom's 503) */
export function nodeCreateRoom(extra?: { challenge?: unknown }): never {
  throw new Error(extra?.challenge ? CHALLENGES_ON_SERVERS : GAMES_ON_SERVERS);
}
