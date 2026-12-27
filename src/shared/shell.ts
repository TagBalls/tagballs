/* An enclosed arena (MapDef.shell, protocol 21): Boostball's Skyvault. The floor curves up into tall walls all the way
 round (the rounded corners too), and the walls curve over into a flat ceiling. Goal mouths are boxes cut into the end
 walls. Balls ride it in 3D: up the curve, along the walls, across the ceiling.

 The surface model:
 - Plan: the field is a rounded box (x0..x1, y0..y1, corner radius r). `u` is how far a point is in from its edge (a
   signed distance, so the rounded corners come for free) and the inward normal is its gradient.
 - Cross-section: the same profile everywhere along the edge, in (u, height): floor at 0, a quarter pipe of radius `lo`
   up to a vertical wall at u = 0, a quarter pipe of radius `hi` over into the ceiling at `h`. A ball's centre must be
   its radius clear of that, which is a box with two rounded corners in (u, height), so the gap and the way out are a
   few lines (gapAt). The 3D normal is the profile's normal turned out along the plan normal.
 - Goals: boxes (plan box and a height) unioned with the arena: free if inside either. A goal box runs from the back
   of its notch out past the quarter pipe, so the floor in front of a goal is flat and its mouth is `h` tall.
 - Planck still moves balls across the plan (and does ball on ball); the arena's own tile walls don't touch balls
   (createWorld masks them). After each step a ball's height moves by its climb, then its centre is pushed back clear
   of the surface (shellPush) and the velocity into it is taken off: a glancing touch rolls along (keeping its speed
   when it was already on the surface, so curves carry you round), a hard one bounces.
 - A ball's state: plan position and velocity (planck), and its Air: z (its bottom over the floor, so 0 is on the
   floor and flying() still means "off the floor"), vz, and sf (1 while touching the shell off the floor).
 Shared by the room and prediction (shared/shellMove.ts for players, shared/boostball.ts for the big ball), so both
 run the same steps. */
import type { WorldLike as World } from './simData/bodyLike';
import { type Shell, SHELL, type ShellMove } from './simData/shell';
export { type ShellGoal, type Shell, shellOf, curveH, SHELL, type ShellMove, SNAP_SHELL_MARK, readShellBlock } from './simData/shell';

/* a world's arena (createWorld binds it) */
const worldShell = new WeakMap<World, Shell>();
export function bindShell(world: World, S: Shell | null) {
  if (S) worldShell.set(world, S);
  else worldShell.delete(world);
}
export const shellOfWorld = (world: World | null | undefined) => (world ? worldShell.get(world) ?? null : null);

