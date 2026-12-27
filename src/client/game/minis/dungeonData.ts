/* a Dungeon or Boss fight game's state (shared/minis/dungeon.ts), on its own so the game page reads it without the
   mini-games' code (game/minisLoad.ts) */
import type { DungeonData } from '../../../shared/simData/minis/dungeon';
import type { GameClient } from '../client';

const IDS = new Set(['dungeon', 'bossfight']);
export const dungeonData = (c: GameClient) => {
  const m = c.state.mode;
  return m?.k === 'mini' && IDS.has(m.id) ? (m.data as DungeonData | undefined) : undefined;
};
