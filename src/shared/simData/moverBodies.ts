/* A kinematic mover's pose and speed for a tick (pred-e2): moved here unchanged from moverBodies.ts, which re-exports it.
   The contraptions' builder (simData/contraptions.ts placeMotors) puts each motor where tick 0 has it with it, so a
   world built with no sim module behind it (client/game/pageWorld.ts) starts the same. It imports no sim code;
   scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { Vec2 } from './geom';
import { DT } from '../constants';
import type { BodyLike } from './bodyLike';

type Body = BodyLike;
const RAD = Math.PI / 180;
/* Put a kinematic body at pose 0 (x0, y0, angle a0 in degrees) with the velocity that takes it to pose 1 in one step. */
export function driveKinematic(body: Body, x0: number, y0: number, a0: number, x1: number, y1: number, a1: number) {
  body.setTransform(Vec2(x0, y0), a0 * RAD);
  body.setLinearVelocity(Vec2((x1 - x0) / DT, (y1 - y0) / DT));
  body.setAngularVelocity(((a1 - a0) * RAD) / DT);
}
