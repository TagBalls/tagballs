/* Players in an arena with a ceiling (shared/shell.ts): the keys off the floor (on a curve, wall or the ceiling, or
 flying) and each tick's height. The room and prediction call these where they'd call airKeys and stepAir, so both
 run the same steps.

 - On a curve, wall or the ceiling (Air.sf): the move keys drive along it (shell.ts surfaceWish: toward the wall goes
   up, away comes down, sideways runs along; on the ceiling, plan keys as on the floor), Boost thrusts along it, and a
   fresh Jump pushes off along its normal (off a wall out into the arena, off the ceiling down). You stick while fast
   enough or boosting (shell.ts SHELL.stick), and not for a hop's rest after pushing off.
 - In the air: Boost thrusts the way you steer; holding Jump too angles it up (SHELL.upAngle), straight up with no
   move key, so you can fly to the ceiling. With no move key and no Jump it thrusts straight down (a dive, to block;
   boostballPlusLive.ts BB_DIVE_LIVE; off, the way you're going). Boost spends a unit a tick as on the floor.
 - On the floor nothing changes: physics.ts applyInput, boost.ts boostStep and the hop, as everywhere.
 - A park inside the arena (terrain on its floor: Skate rink, shared/minis/groupM.ts): the terrain is flat (0) under
   the arena's curve. A ball past the curve and SHELL_BAND more, touching nothing of the arena (Air.sf 0), runs the
   terrain's own steps (air.ts stepAir: z over the ground under it, takeoffs off the ramps in physics.ts groundBefore)
   with the arena's gravity, under its flat ceiling; anywhere else the arena's (shellMove), its height measured from
   the floor under the ball (the ground's height added before and taken off after, so a ball riding the ceiling over a
   ramp drops onto the ramp). Near the walls the ground is 0, so there it runs exactly as in Boostball. */
import type { BodyLike as Body } from './simData/bodyLike';
import { PHYS } from './constants';
import { type Air } from './air';
import { boostOf } from './boost';
import { powerOf } from './simData/ballState';
import { SHELL, type ShellMove } from './shell';

const PLAYER: ShellMove = {
  g: SHELL.gravity,
  floorE: 0,
  floorMin: 0,
  wallE: SHELL.wallBounce,
};
let stickBody: Body | null = null;
/* (sticking: fast enough, or boosting this tick, and not just pushed off) */
PLAYER.stickNow = (nz, sp) => {
  const b = stickBody!;
  if (powerOf(b).dashCd > 0) return false;
  return boostOf(b).on || sp >= (nz < -0.3 ? SHELL.stickDown : SHELL.stick);
};

/* planck's drag for a ball by where it is: the floor's, a wall's or the air's (the room and prediction alike, and
   prediction again after a snapshot sets the state) */
export function shellDamping(body: Body, air: Air) {
  /* (on the floor the floor's own, set on landing as everywhere) */
  if (air.z <= 0) return;
  const d = air.sf === 1 ? SHELL.surfDrag : PHYS.airDamping;
  if (body.getLinearDamping() !== d) body.setLinearDamping(d);
}
