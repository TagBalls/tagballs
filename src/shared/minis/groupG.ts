/* Mini-games, group G (shared/minis/types.ts): Arrows, Death arrows, and their maps. Everyone gets the Arrows ability
   (the map's own setting, MapDef.abilities: shared/abilities.ts), so the shots, flights and hits are the abilities' code.
   While ARROWS_TILT_LIVE (shared/arrowAim.ts): Arrows plays with hit points on Longbow (four hits, a full draw takes two,
   one back after a while untouched), and Death arrows is the old one-hit game on Quiver. Before it, Arrows is the
   one-hit game on Quiver and Death arrows is hidden. */
import type { MapDef } from '../map';
import { smoothTiles } from '../maps/builder';
import type { MiniDef } from './types';
import { ARROWS_TILT_LIVE } from '../arrowsTiltLive';
import { ARROW_HP } from '../arrowAim';
import { SIDE_ARROWS_LIVE } from '../sideArrowsLive';
import { lazyList } from '../maps/lazy';

export const G_MINIS: MiniDef[] = [
  {
    id: 'arrows',
    name: 'Arrows',
    ...(ARROWS_TILT_LIVE
      ? {
          rule: `Hold Space to draw, aim with the move keys, let go to shoot. ${ARROW_HP.hp} hits pop. Last ball standing wins.`,
          learn: `Everyone has a bow and ${ARROW_HP.hp} hit points. Hold Space (or your first ability key) to draw; while you hold it your move keys aim and you coast. Let go to shoot; a longer draw flies faster and further, and a full draw takes two. Hits knock you back. One comes back after ${ARROW_HP.regen / 60} s without a hit. Two arrows in the air at once. Last ball standing wins.`,
        }
      : {
          rule: 'Hold Space to draw, let go to shoot. One hit pops. Last ball standing wins.',
          learn: 'Everyone has a bow. Hold Space (or your first ability key) to draw, let go to shoot at the pointer; a longer draw flies faster and further. Any hit pops, teammates too. Two arrows in the air at once, a short rest between shots. Last ball standing wins.',
        }),
    teams: false,
    secs: ARROWS_TILT_LIVE ? 90 : 60,
    map: ARROWS_TILT_LIVE ? 'mini-longbow' : 'mini-quiver',
  },
  {
    id: 'deatharrows',
    name: 'Death arrows',
    rule: 'Hold Space to draw, let go to shoot. One hit pops. Last ball standing wins.',
    learn: 'Arrows where any hit pops, teammates too. Hold Space (or your first ability key) to draw, let go to shoot; a longer draw flies faster and further. Two arrows in the air at once, a short rest between shots. Last ball standing wins.',
    teams: false,
    secs: 60,
    map: 'mini-quiver',
    ...(ARROWS_TILT_LIVE ? {} : { hidden: true }),
  },
  {
    id: 'ledgearrows',
    name: 'Ledge arrows',
    rule: 'Side view. Knock the others off the ledges with arrows. Last one on wins.',
    learn: 'Arrows from the side, on ledges over the drop. Hold Space to draw, aim, let go to shoot; arrows arc down, and a hit knocks you back hard, harder the longer the draw. Up jumps. Fall off the map and you are out. Last one on wins.',
    teams: false,
    secs: 75,
    map: 'mini-ledges',
    gravity: true,
    ...(SIDE_ARROWS_LIVE ? {} : { hidden: true }),
  },
];

/* Quiver: a square yard with posts and low walls to duck behind, spawns all round the edge */
const firstMaps = (): MapDef[] => [
  {
    id: 'mini-quiver',
    name: 'Quiver',
    author: 'TagBalls',
    mode: 'mini',
    mini: ARROWS_TILT_LIVE ? 'deatharrows' : 'arrows',
    abilities: { set: 'arrows', deadly: true },
    description: `${ARROWS_TILT_LIVE ? 'Death arrows' : 'Arrows'}. A yard with posts and low walls to duck behind; one hit pops.`,
    tiles: smoothTiles([
      '##################################',
      '#r..............................b#',
      '#................................#',
      '#...##.......#........#.......##.#',
      '#...#.........................#..#',
      '#..........##.......##...........#',
      '#.......#..................#.....#',
      '#b......#......#....#......#....r#',
      '#..............#....#............#',
      '#....##......................##..#',
      '#...........##........##.........#',
      '#................................#',
      '#r..........##........##........b#',
      '#....##......................##..#',
      '#..............#....#............#',
      '#b......#......#....#......#....r#',
      '#.......#..................#.....#',
      '#..........##.......##...........#',
      '#...#.........................#..#',
      '#...##.......#........#.......##.#',
      '#................................#',
      '#r..............................b#',
      '##################################',
    ], { convex: true, concave: false }),
  },
];

/* Longbow: Quiver's yard for Arrows with hit points (shared/arrowAim.ts) */
const longbow = (quiver: MapDef): MapDef => ({
  ...quiver,
  id: 'mini-longbow',
  name: 'Longbow',
  mini: 'arrows',
  abilities: { set: 'arrows', fx: 'damage', hp: ARROW_HP.hp },
  description: `Arrows with hit points. A yard with posts and low walls to duck behind; ${ARROW_HP.hp} hits pop.`,
});

/* Ledges: Ledge arrows' arena, side view (gravity 11): a long main ledge, a ledge out at each side three tiles up, two
   stepping stones and a high ledge over the middle, air round them and the drop below (empty space, drawn as nothing).
   Falling past ARROW_DROP tiles under the lowest ledge is out (server/minis/groupG.ts). Every climb is three tiles or
   less (a jump is about 3.2). */
const LEDGES_W = 52, LEDGES_H = 27;
/* side view: how far under the lowest ledge a ball is out */
const ARROW_DROP = 3;
function buildLedges(): MapDef {
  const W = LEDGES_W, H = LEDGES_H;
  const g = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (): string => (y >= 19 + ARROW_DROP ? ' ' : '.')));
  const fill = (x0: number, x1: number, y: number, c = '#') => { for (let x = x0; x <= x1; x++) g[y][x] = c; };
  /* the main ledge, the side ledges, the stepping stones, the high ledge */
  fill(14, 37, 19);
  fill(6, 13, 16);
  fill(38, 45, 16);
  fill(18, 20, 16);
  fill(31, 33, 16);
  fill(22, 29, 13);
  /* spawns: four on the main ledge, one on each side ledge, two on the high ledge */
  for (const [x, y, c] of [[16, 18, 'r'], [21, 18, 'b'], [30, 18, 'r'], [35, 18, 'b'], [9, 15, 'r'], [42, 15, 'b'], [23, 12, 'r'], [28, 12, 'b']] as const) g[y][x] = c;
  return {
    id: 'mini-ledges',
    name: 'Ledges',
    author: 'TagBalls',
    mode: 'mini',
    mini: 'ledgearrows',
    gravity: 11,
    abilities: { set: 'arrows', fx: 'knock' },
    description: 'Ledge arrows. Floating ledges over the drop, side view. Knock the others off.',
    tiles: g.map((r) => r.join('')),
  };
}
/* (made on first use: shared/maps/lazy.ts) */
export const G_MAPS: MapDef[] = lazyList(() => {
  const list = firstMaps();
  list.push(longbow(list[0]));
  list.push(buildLedges());
  return list;
});
