/* Boostball (shared/minis/groupH.ts): the big ball and its height, shared by the room (server/minis/groupH.ts) and
 prediction (game/minis/groupH.ts), so both fly and hit it the same way.

 - The ball: the rally ball's body (PUCK_ID, physics.ts createPuck with BB_PUCK), 2.7 tiles across, light (about a
   player's weight), bouncy. Its category has CAT_AIR too, so balls in the air hit it as well as balls on the floor.
 - Height: one Air (z, vz) for the ball, z its bottom over the floor (over the ground on terrain). It falls at BB.gravity
   (floatier than a ball's hop), bounces off the floor at BB.bounce while it lands fast, and keeps little drag in the air.
 - Hits in height (the pre-solve, a contact listener of our own): a ball and the big ball meet only when their heights
   overlap too, as upright cylinders (so on the floor they meet at the full reach; a ball on the floor passes under a
   high ball; a hop meets it). Box2D does the push across the
   floor (so a hit is as hard as the speed between them; restitution BB.hitBoosted from a boosting or jumping ball, so
   those hit harder), and after each step's solve (post-solve) the big ball gets its climb: from a ball rising in the
   air, at least that ball's climb plus BB.hopKick; from any hit, the share of the push the contact's height gives it
   (a hit under the big ball's middle lifts it). Each is a floor for vz (max, not add), so the same contact replayed
   gives the same climb: stateless, prediction replays it exactly.
 - On terrain (shared/terrain.ts) it rolls down slopes like a ball and takes off over a lip or a crest, so banks pop it
   up. */
import { BB } from './simData/boostball';
/* (the big ball's height state, bbAirOf and bindBbAir, and bbPlace: moved to the leaf, pred-h, for the page) */
export { BB } from './simData/boostball';

