import type { MapDef } from '../map';
import { Half, finish } from './builder';
import { lazyList } from './lazy';

const egg = (def: MapDef): MapDef => ({ ...def, scoreIn: 'own' });

/* Stadium: a big football field. End zones the full width, the egg on the 50, posts to block behind on each 30 and a
   painted field (MapDef.floor). 61 × 29. */
function stadium() {
  const h = new Half(31, 29);
  h.rect(1, 1, 4, 27, ']');
  /* six spawns around the 20 */
  h.put('r', [12, 5], [12, 23], [11, 10], [11, 18], [13, 14], [9, 14]);
  /* posts to block behind, out of the line of the kickoff */
  h.rect(18, 6, 2, 2).rect(18, 21, 2, 2);
  h.put('o', [7, 3], [7, 25], [21, 14]);
  h.put('%', [30, 2], [30, 26]);
  h.put('e', [30, 14]);
  return egg({
    ...finish(h.smooth({ convex: true, concave: true }), {
      id: 'stadium',
      name: 'Stadium',
      mode: 'egg',
      rotate: false,
      overlap: true,
      description: 'Eggball for 6 v 6 on a big football field. Posts on each 30 to block behind.',
    }),
    floor: 'field',
  });
}

/* Barnyard: each end zone in a wide barn with angled shoulders, a block splitting the middle into two lanes, fences
   by the halfway line and spikes on the flanks. 65 × 29. */
function barnyard() {
  const h = new Half(33, 29);
  /* the barn: angled shoulders either side of the zone */
  h.rect(1, 1, 2, 8).rect(3, 1, 2, 6).rect(5, 1, 1, 4);
  h.rect(1, 20, 2, 8).rect(3, 22, 2, 6).rect(5, 24, 1, 4);
  h.rect(1, 9, 2, 11, ']');
  /* bumpers in front of the barn to bank off */
  h.rect(8, 8, 1, 3).rect(8, 18, 1, 3);
  h.put('r', [12, 4], [12, 24], [13, 14], [11, 10], [11, 18], [10, 14]);
  /* the middle block and the fences */
  h.rect(20, 12, 3, 5);
  h.rect(28, 7, 5, 2).rect(28, 20, 5, 2);
  h.put('*', [20, 3], [20, 25]);
  h.put('o', [16, 2], [16, 26], [24, 14]);
  h.put('%', [32, 2], [32, 26]);
  h.put('e', [32, 14]);
  return egg(finish(h.smooth({ convex: true, concave: true }), {
    id: 'barnyard',
    name: 'Barnyard',
    mode: 'egg',
    rotate: false,
    overlap: true,
    description: 'Eggball for 6 v 6. Each end zone sits in a wide barn; a block splits the middle into two lanes.',
  }));
}

export const EGG6_BUILTIN: MapDef[] = lazyList(() => [stadium(), barnyard()]);
