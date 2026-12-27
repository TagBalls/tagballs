/* Eggball maps: long fields with an end zone at each end. Each team scores in the end zone of its own color, at the
 far end from where it starts (scoreIn 'own'), so the left half holds blue's zone and red's spawns. */
import type { MapDef } from '../map';
import { Half, finish } from './builder';
import { lazyList } from './lazy';

const egg = (def: MapDef): MapDef => ({ ...def, scoreIn: 'own' });

/* Nest: the plain one. An open field, two posts on each side to pass around or bank off, a narrow middle. */
function nest() {
  const h = new Half(23, 21);
  /* end zone: a deep mouth at the far wall */
  h.rect(1, 1, 3, 3).rect(1, 17, 3, 3);
  h.rect(1, 4, 3, 13, ']');
  h.put('r', [7, 6], [7, 14], [9, 10], [6, 10]);
  /* posts */
  h.rect(11, 4, 2, 2).rect(11, 15, 2, 2);
  /* the middle pinches in a little, top and bottom */
  h.rect(19, 1, 4, 2).rect(19, 18, 4, 2);
  h.put('o', [5, 2], [5, 18], [16, 10]);
  h.put('e', [22, 10]);
  return egg(finish(h.smooth({ convex: true, concave: true }), {
    id: 'nest',
    name: 'Nest',
    mode: 'egg',
    rotate: false,
    overlap: true,
    description: 'Eggball. Carry or pass the egg into your color’s end zone. An open field with two posts a side to bank passes off.',
  }));
}

/* Henhouse: each end zone sits in a coop with angled walls; a wall block splits the middle into two lanes. Pass around
   it, or bank off the coop walls into the zone for two. */
function henhouse() {
  const h = new Half(25, 23);
  /* the coop: angled shoulders either side of the zone */
  h.rect(1, 1, 2, 6).rect(3, 1, 2, 4).rect(5, 1, 1, 2);
  h.rect(1, 16, 2, 6).rect(3, 18, 2, 4).rect(5, 20, 1, 2);
  h.rect(1, 7, 2, 9, ']');
  /* bumpers in front of the coop to bank off */
  h.rect(7, 6, 1, 3).rect(7, 14, 1, 3);
  h.put('r', [10, 4], [10, 18], [11, 11], [9, 8], [9, 14]);
  /* lanes */
  h.rect(15, 9, 3, 5);
  h.rect(21, 7, 4, 2).rect(21, 14, 4, 2);
  h.put('*', [16, 3], [16, 19]);
  h.put('o', [13, 2], [13, 20], [19, 11]);
  h.put('%', [24, 2], [24, 20]);
  h.put('e', [24, 11]);
  return egg(finish(h.smooth({ convex: true, concave: true }), {
    id: 'henhouse',
    name: 'Henhouse',
    mode: 'egg',
    rotate: false,
    overlap: true,
    description: 'Eggball. Each end zone sits in a coop with angled walls. A block splits the middle, so pass around it.',
  }));
}

/* Sunny Side: a round field. Spikes guard the flanks of the middle, team boosts fling you upfield, ice in the center
   circle makes the kickoff slippery. */
function sunnySide() {
  const h = Half.fromRows([
    '########################',
    '#######..........#######',
    '######............######',
    '#####..................',
    '####.............**....%',
    '###........m...........',
    '##.....................',
    '#.......r..............',
    '#......................',
    '#]]]...................',
    '#]]]..#..............iii',
    '#]]]..#.............iiii',
    '#]]]..#..r..o..*....iiie',
    '#]]]..#.............iiii',
    '#]]]..#..............iii',
    '#]]]...................',
    '#......................',
    '#.......r..............',
    '##.....................',
    '###........m...........',
    '####.............**....%',
    '#####..................',
    '######............######',
    '#######..........#######',
    '########################',
  ].map((r) => r.padEnd(24, '.')));
  return egg(finish(h.smooth({ convex: true }), {
    id: 'sunny-side',
    name: 'Sunny Side',
    mode: 'egg',
    rotate: false,
    overlap: true,
    description: 'Eggball on a round field. Spikes on the flanks, team boosts that fling you upfield, ice in the center circle.',
  }));
}

/* Gridiron: a football field. End zones run the full width at each end, the egg kicks off on the 50, and the floor is
   painted as a field (MapDef.floor): mown stripes, yard lines, hash marks, goalposts at the back of each end zone.
   Open on purpose, so it plays on speed, blocks and passes. 49 × 23, like Henhouse. */
function gridiron() {
  const h = new Half(25, 23);
  /* end zone: four tiles deep, sideline to sideline */
  h.rect(1, 1, 4, 21, ']');
  /* spawns around the 20 */
  h.put('r', [11, 5], [11, 17], [10, 9], [10, 13]);
  /* boosts: one in each corner of the field out of your own end, one up the middle toward the egg */
  h.put('o', [7, 3], [7, 19], [16, 11]);
  /* powerups on the 50, by each sideline */
  h.put('%', [24, 2], [24, 20]);
  h.put('e', [24, 11]);
  return egg({
    ...finish(h.smooth({ convex: true, concave: true }), {
      id: 'gridiron',
      name: 'Gridiron',
      mode: 'egg',
      rotate: false,
      overlap: true,
      description: 'Eggball on a football field. Run or pass the egg into your color’s end zone.',
    }),
    floor: 'field',
  });
}

export const EGG_MAPS: MapDef[] = lazyList(() => [nest(), henhouse(), sunnySide(), gridiron()]);
