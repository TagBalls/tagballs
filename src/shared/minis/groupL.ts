/* Mini-games, group L (shared/minis/types.ts): Heavyweights (shared/heavyweights.ts) and its five side-view maps.
 Floating platforms over the drop (empty space, drawn as nothing), gravity 11, every climb 3 tiles or less (a jump is
 about 3.2). Heavy alone, on Ability 1, comes from abilitySets.ts abilityCfg for any map of the game, so a map made for
 it in the editor needs nothing more than gravity, platforms and spawns. */
import type { MapDef } from '../map';
import type { MiniDef } from './types';
import { HW, HW_ID, hwNeeds } from '../heavyweights';
import { HEAVYWEIGHTS_LIVE } from '../heavyweightsLive';
import { lazyList } from '../maps/lazy';

/* the maps, in the order Party and the Mini-games card pick from (the first is the game's own) */
const HW_MAPS = ['mini-hw-tiers', 'mini-hw-plank', 'mini-hw-dish', 'mini-hw-islands', 'mini-hw-rafters'];

export const L_MINIS: MiniDef[] = [
  {
    id: HW_ID,
    name: 'Heavyweights',
    rule: 'Side view. Hold Space to go heavy and shove. Last one on wins the round.',
    learn: `Floating platforms over the drop, side view. Heavy is the only ability: hold Space (or your first ability key) and you weigh much more, shove hard, hardly budge and drop fast, on a meter that refills when you let go. Up jumps. Below the line and you are out for the round; the line rises after ${HW.riseAt / 60} s. Last one on wins the round, first to 3 wins.`,
    teams: false,
    secs: 150,
    map: HW_MAPS[0],
    maps: HW_MAPS,
    gravity: true,
    players: '2 to 10 players',
    needs: hwNeeds,
    ...(HEAVYWEIGHTS_LIVE ? {} : { hidden: true }),
  },
];

type Seg = [x0: number, x1: number, y: number, c?: string];
/* a map: W × H of air ('.'), empty space from the drop down, the platforms, spawns over them */
function build(id: string, name: string, W: number, H: number, segs: Seg[], spawns: [number, number][], extra: Partial<MapDef>, description: string): MapDef {
  const low = Math.max(...segs.map((s) => s[2]));
  const g = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (): string => (y >= low + HW.drop ? ' ' : '.')));
  for (const [x0, x1, y, c] of segs) for (let x = x0; x <= x1; x++) g[y][x] = c ?? '#';
  spawns.forEach(([x, y], i) => (g[y][x] = i % 2 ? 'b' : 'r'));
  return { id, name, author: 'TagBalls', mode: 'mini', mini: HW_ID, gravity: 11, description, tiles: g.map((r) => r.join('')), ...extra };
}

/* Tiers: three slabs stacked like steps, each 3 up and narrower; a low tunnel under the middle one */
const tiers = () => build('mini-hw-tiers', 'Tiers', 46, 26, [[9, 36, 19], [15, 30, 16], [20, 25, 13]],
  [[10, 18], [35, 18], [16, 15], [29, 15], [21, 12], [24, 12], [12, 18], [33, 18]],
  { viewZoom: 1.25 }, 'Heavyweights. Three slabs stacked like steps over the drop.');

/* Plank: one long flat plank and nothing else. Pure shoving. */
const plank = () => build('mini-hw-plank', 'Plank', 34, 22, [[9, 24, 14]],
  [[10, 13], [23, 13], [13, 13], [20, 13], [11, 13], [22, 13], [16, 13], [17, 13]],
  {}, 'Heavyweights. One long plank over the drop. Nowhere to hide.');

/* Dish: a floating bowl, its sides sloping up to short rims, two perches over it. Balls roll back to the middle, so it
   takes a slam down the slope to send someone over the rim. */
const dish = () => {
  const d = build('mini-hw-dish', 'Dish', 44, 24, [
    /* the bowl's floor, solid under the slopes and rims down to row 17 */
    [8, 35, 17], [8, 13, 16], [30, 35, 16], [8, 12, 15], [31, 35, 15], [8, 11, 14], [32, 35, 14],
    /* the slopes: ◣ on the left (down to the right), ◢ on the right */
    [14, 14, 16, '1'], [13, 13, 15, '1'], [12, 12, 14, '1'], [29, 29, 16, '3'], [30, 30, 15, '3'], [31, 31, 14, '3'],
    /* perches, a jump up from the rims */
    [13, 15, 11], [28, 30, 11],
  ], [[18, 16], [25, 16], [21, 16], [22, 16], [9, 13], [34, 13], [14, 10], [29, 10]],
  { viewZoom: 1.25 }, 'Heavyweights. A floating bowl with two perches. Slam down the slope to send someone over the rim.');
  return d;
};

/* Islands: five islands at three heights, gaps to jump, a crown over the middle one */
const islands = () => build('mini-hw-islands', 'Islands', 62, 28, [[7, 13, 17], [17, 25, 20], [27, 34, 17], [36, 44, 20], [48, 54, 17], [29, 32, 14]],
  [[9, 16], [52, 16], [19, 19], [42, 19], [28, 16], [33, 16], [23, 19], [38, 19], [11, 16], [50, 16]],
  { viewZoom: 1.5 }, 'Heavyweights. Five islands at three heights and a crown. Jump the gaps.');

/* Rafters: a floor split down the middle, two rafters over it, a long beam over the gap and two high perches */
const rafters = () => build('mini-hw-rafters', 'Rafters', 58, 28, [[8, 25, 20], [32, 49, 20], [15, 21, 17], [36, 42, 17], [24, 33, 14], [18, 21, 11], [36, 39, 11]],
  [[10, 19], [47, 19], [17, 16], [40, 16], [26, 13], [31, 13], [19, 10], [37, 10], [12, 19], [45, 19]],
  { viewZoom: 1.5 }, 'Heavyweights. A floor split down the middle, rafters and a beam over the gap.');

export const L_MAPS: MapDef[] = lazyList(() => [tiers(), plank(), dish(), islands(), rafters()]);
