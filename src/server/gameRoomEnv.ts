/* The game Worker's rooms' bindings and variables (gameRoom.ts GameRoom): types only */
import type { WorldCallerEnv } from './cfCommon';

export interface RoomEnv extends WorldCallerEnv {
  ROOMS: DurableObjectNamespace;
  /* the emergency off switch (worker.ts); in the game Worker unset, and rooms hear it in World's answer to their report */
  MAINTENANCE?: string;
  /* the commit this Worker was built from (the deploy sets it), for the rooms' bandwidth hours (server/netTally.ts) */
  GIT?: string;
}
