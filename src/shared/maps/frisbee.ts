/* Frisbee maps (shared/modes.ts, Eggball's disc rules): open fields with an end zone at each end. The egg tile is where
 the disc starts. As in Eggball, each team scores in the end zone of its own color, at the far end from where it
 starts (scoreIn 'own'). A throw that hits a wall is a turnover, so the fields are wide and open. Original layouts. */
import type { MapDef } from '../map';
import { Half, finish } from './builder';
import { lazyList } from './lazy';

/* Meadow: a long open field, end zones sideline to sideline, a few trees to throw round near each zone. */
function meadow(): MapDef {
  const h = new Half(26, 25);
  /* rounded corners at the back of each end zone */
  h.rect(1, 1, 2, 2).rect(1, 22, 2, 2);
  /* end zone: four deep, across the field */
  h.rect(1, 3, 4, 19, ']');
  /* spawns around the 20 */
  h.put('r', [11, 6], [11, 18], [10, 10], [10, 14], [12, 12]);
  /* trees: small posts upfield of the zone */
  h.rect(8, 4, 1, 1).rect(8, 20, 1, 1).rect(16, 8, 1, 1).rect(16, 16, 1, 1);
  /* boosts to cut upfield on, out of each corner and up the middle; powerups by the sidelines at midfield */
  h.put('o', [6, 2], [6, 22], [20, 12], [12, 3], [12, 21]);
  h.put('%', [25, 2], [25, 22]);
  /* a bank of soft cushion wall either side of the middle (a throw that hits any wall is still a turnover) */
  h.rect(21, 5, 2, 1, '~').rect(21, 19, 2, 1, '~');
  h.put('e', [25, 12]);
  return {
    ...finish(h.smooth({ convex: true, concave: true }), {
      id: 'meadow',
      name: 'Meadow',
      mode: 'disc',
      rotate: false,
      overlap: true,
      description: 'Frisbee. Pass the disc up the field and catch it in your color’s end zone. Holding it, you can’t move.',
    }),
    scoreIn: 'own',
  };
}

export const DISC_MAPS: MapDef[] = lazyList(() => [meadow()]);
