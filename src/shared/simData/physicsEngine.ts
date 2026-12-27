/* The type in physicsEngine.ts that the page and the rooms' info name, moved here unchanged (delete-patch-a2). It
   imports no sim code (no Box2D, no physics step, no room); physicsEngine.ts re-exports it, so its imports keep
   working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */

/* (kept as a name: RoomInfo.engine still says 'b3' to pages from before planck went) */
export type Engine = 'b3';
