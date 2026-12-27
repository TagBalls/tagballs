/* TS-OFF stage 5: the page's local games with no TypeScript room behind the Rust room (game/localCore.ts, the bot
   playtest). Each applies only where the Rust room is wanted (shared/rustSimLive.ts, the scenario's switch on); with a
   scenario's switch off the TypeScript room plays as before.
   - RUST_LOCAL_CANT: no TypeScript room behind the Rust room. A game, live edit or Try new stuff rules the site's gate
     flags play on the Rust room anyway and the page says what may not play right for a few seconds (gapPlayMsg,
     tsoff5b-05; before it they were refused). What nothing can play (the module making no base, the room refusing to
     open) shows "This can’t be played here yet" with the reason, in the game's loading state (game/joinWait.tsx: the
     room's error before the map); an edit the room refuses is not taken and the page says why. The gate passes everything each scenario can be given today
     (scripts/rs-gate-sweep.ts), so this is what a future gap looks like, never a silent TypeScript room.
   - RUST_LOCAL_WAIT: the room's module late (it is fetched on intent, game/roomRsPrefetch.ts, and when the game starts):
     the game waits for it in its loading state (game/joinWait.tsx: Setting up the room, then Still working) up to
     RUST_LOCAL_WAIT_MS, its fetch tried once more if it failed, instead of the TypeScript room after 2 s
     (server/rsRoom.ts RS_WAIT_MS); still not in: "Couldn’t start" with "The game couldn’t load." and Retry (a game
     with RUST_LOCAL_CANT's state; the bot playtest's page shows the same words).
   Off in one step: false here. Tests: globalThis.__TB_<NAME> or TB_<NAME>=0/1 in Node (a worker reads the constant). */
/* (how long a local game waits for the module, each try) */
const RUST_LOCAL_WAIT_MS = 30_000;

const g = globalThis as Record<string, unknown> & { process?: { env?: Record<string, string | undefined> } };
/* (tests: globalThis.__TB_RUST_LOCAL_WAIT_MS) */
export const rustLocalWaitMs = () => (typeof g.__TB_RUST_LOCAL_WAIT_MS === 'number' ? g.__TB_RUST_LOCAL_WAIT_MS : RUST_LOCAL_WAIT_MS);

/* the words a player sees (copy: terse, sentence case) */
export const cantPlayMsg = (why: string) => `This can’t be played here yet: ${why}.`;
export const cantEditMsg = (why: string) => `This edit can’t be played here yet: ${why}. The game goes on with the last map.`;
const CANT_LOAD_MSG = 'The game couldn’t load. Check your connection and try again.';
/* a compile or start that threw: not the connection, so it never says so */
const CANT_START_MSG = 'The game couldn’t start. Try again, or reload the page.';
/* the line for a module that didn't come: `kind` the step it failed in (server/rsRoomSource.ts roomRsFailKind; null: it
   never answered, the download) */
export const cantLoadMsg = (kind: 'download' | 'start' | null) => (kind === 'start' ? CANT_START_MSG : CANT_LOAD_MSG);
export const gapPlayMsg = (why: string) => `Not all of this plays here yet: ${why}.`;
export const gapEditMsg = (why: string) => `Not all of this edit plays here yet: ${why}.`;
export const gapRulesMsg = (why: string) => `Not all of these rules play here yet: ${why}.`;
