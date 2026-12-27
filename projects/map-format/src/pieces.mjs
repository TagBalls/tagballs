/* Every piece of the format: its character in this library, its id, its name and its exact color in the picture.
   Gates share one color; the JSON says how each gate starts. */
const LIST = [
  ['.', 'floor', 'Floor', 212, 212, 212],
  ['#', 'wall', 'Wall', 120, 120, 120],
  ['7', 'wall-top-left', 'Slanted wall, solid at the top left', 64, 128, 80],
  ['9', 'wall-top-right', 'Slanted wall, solid at the top right', 64, 80, 128],
  ['3', 'wall-bottom-right', 'Slanted wall, solid at the bottom right', 128, 64, 112],
  ['1', 'wall-bottom-left', 'Slanted wall, solid at the bottom left', 128, 112, 64],
  [' ', 'empty', 'Empty space', 0, 0, 0],
  [',', 'floor-white', 'Floor, as some tools write it', 255, 255, 255],
  ['R', 'flag-red', 'Red flag', 255, 0, 0],
  ['B', 'flag-blue', 'Blue flag', 0, 0, 255],
  ['Y', 'flag-neutral', 'Neutral flag', 128, 128, 0],
  ['S', 'potato-red', 'Red potato flag', 255, 128, 128],
  ['T', 'potato-blue', 'Blue potato flag', 128, 128, 255],
  ['U', 'potato-neutral', 'Neutral potato flag', 101, 101, 0],
  ['[', 'end-red', 'Red end zone', 185, 0, 0],
  [']', 'end-blue', 'Blue end zone', 25, 0, 148],
  ['r', 'spawn-red', 'Red spawn tile', 155, 0, 0],
  ['b', 'spawn-blue', 'Blue spawn tile', 0, 0, 155],
  ['o', 'boost', 'Boost', 255, 255, 0],
  ['m', 'boost-red', 'Red boost', 255, 115, 115],
  ['n', 'boost-blue', 'Blue boost', 115, 115, 255],
  ['p', 'portal', 'Portal', 202, 192, 0],
  ['u', 'portal-red', 'Red portal', 204, 51, 0],
  ['v', 'portal-blue', 'Blue portal', 0, 102, 204],
  ['%', 'power-up', 'Power-up', 0, 255, 0],
  ['*', 'spike', 'Spike', 55, 55, 55],
  ['@', 'bomb', 'Bomb', 255, 128, 0],
  ['G', 'gravity-well', 'Gravity well', 32, 32, 32],
  ['x', 'button', 'Button', 185, 122, 87],
  ['g', 'gate', 'Gate', 0, 117, 0],
  ['(', 'tile-red', 'Red team tile', 220, 186, 186],
  [')', 'tile-blue', 'Blue team tile', 187, 184, 221],
  ['±', 'tile-yellow', 'Yellow team tile', 220, 220, 186],
];
export const PIECES = LIST.map(([char, id, name, ...rgb]) => ({ char, id, name, rgb }));
export const BY_CHAR = Object.fromEntries(PIECES.map((p) => [p.char, p]));
export const BY_COLOR = new Map(PIECES.map((p) => [p.rgb.join(), p]));

/* A color a few steps off is still that piece: some drawing programs change colors a little. */
export function nearest(r, g, b) {
  let best = null, least = 25;
  for (const p of PIECES) {
    const d = Math.abs(r - p.rgb[0]) + Math.abs(g - p.rgb[1]) + Math.abs(b - p.rgb[2]);
    if (d < least) { least = d; best = p; }
  }
  return best;
}
