/* A worker that runs a local room (the in-tab room, a hosted game, the editor's bot playtest): the page's Rust bots
   choice (shared/rustBotsLive.ts) from the worker's name (rustBotsWorkerName), before the room's code loads. Imported
   first by each such worker. With it on, a mode's game (Knockout, Boostball) goes to a brain as a Rust room's does
   (shared/botBrainLive.ts BRAIN_MODES_ON, read when the room's code loads), and the room's brainWanted
   (server/brainRsLocal.ts) says which of them the Rust brain plays: every other mode keeps its TypeScript bots. */
const g = globalThis as { name?: string; __TB_RUST_BOTS?: boolean; __TB_BRAIN_MODES?: boolean };
if (typeof g.name === 'string' && g.name.endsWith(' rustbots')) {
  g.__TB_RUST_BOTS = true;
  g.__TB_BRAIN_MODES = true;
}
export {};
