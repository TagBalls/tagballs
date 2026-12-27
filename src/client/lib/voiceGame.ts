/* The game voice chat runs for (game/voiceHost.ts): the game page (Play.tsx) names its client here while it's an
   online game on our servers and you're signed in, and clears it when the game ends. No voice code here, so the app
   can watch it on every page and load voice only once there's a game or a group to talk in. */
import type { GameClient } from '../game/client';

let game: GameClient | null = null;
const subs = new Set<() => void>();

/* returns the clear, for an effect's cleanup (which clears only this client: a practice game mounting beside a kept
   online game never ends the online game's voice) */
export function voiceGame(client: GameClient) {
  if (game !== client) {
    game = client;
    subs.forEach((f) => f());
  }
  return () => {
    if (game !== client) return;
    game = null;
    subs.forEach((f) => f());
  };
}
export const currentVoiceGame = () => game;
export function subscribeVoiceGame(fn: () => void) {
  subs.add(fn);
  return () => void subs.delete(fn);
}
