const RUST_BOTS_LIVE: boolean = true;

const g = globalThis as { __TB_RUST_BOTS?: boolean; process?: { env?: Record<string, string | undefined> }; localStorage?: Storage };

/* the page's choice (its own storage, the test hook, the switch): read when a game starts, and handed to the worker
   that runs the room (a worker has no localStorage) */
export function rustBotsWanted(): boolean {
  if (typeof g.__TB_RUST_BOTS === 'boolean') return g.__TB_RUST_BOTS;
  const env = g.process?.env?.TB_RUST_BOTS;
  if (env === '1') return true;
  if (env === '0') return false;
  try {
    const v = g.localStorage?.getItem('tb.rustBots');
    if (v === '1') return true;
    if (v === '0') return false;
  } catch { /* storage blocked */ }
  return RUST_BOTS_LIVE;
}

/* a local room's worker's name, with the page's choice on its end (shared/rustBotsWorker.ts reads it there before the
   room's code loads) */
export const rustBotsWorkerName = (name: string) => (rustBotsWanted() ? `${name} rustbots` : name);

/* (a worker: the page's choice, from the message that starts its game) */
export function setRustBots(on: boolean | undefined) {
  if (typeof on === 'boolean') g.__TB_RUST_BOTS = on;
}
