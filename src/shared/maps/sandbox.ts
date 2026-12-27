/* The sandbox's showcase map (client/game/sandbox.ts): one of every map piece, laid out in zones so each can be tried.
 Not in BUILTIN_MAPS, so it's in no rotation, queue or map list; only the sandbox loads it.
 Red base on the left, blue base on the right, and nine zones between them, three rows of three:
   top:    walls and wall materials · one-way walls · floors and conveyors
   middle: hazards · a powerup for every powerup (and the neutral flag) · boosts and ramps
   bottom: portals · button, gates and button walls · timed doors, end zones, empty space and markers
 and a fourth row below the bases for the hazards pack (shared/traps.ts): lasers · spike traps, a crumbling floor and a
 spinning laser · saws, a crusher, a moving wall and a moving floor (on tracks, MapDef.tracks). Below the red base, a
 stairs room: a deck (MapDef.layers, layer 1) with stairs up onto it and down off it, one of each way.
 Signs (MapDef.signs) say what each zone and a few pieces do: one just inside each zone's left doorway.
 scripts/sandbox-test.ts fails if a tile kind in map.ts LEGEND, a wall material or a powerup is missing from it, or a
 zone has no sign. */
import { CANNON_SPIN_LIVE } from '../cannonSpinLive';
import { GRAVITY_POWERUPS, MAP_ONLY_POWERUPS, POWERUPS as ALL_POWERUPS } from '../constants';
/* (a top-down map: the gravity powerups never appear on one, so they're on the gravity lab, maps/phase3.ts) */
/* (not Rocket and Spin dash yet: this map is a game server's input, and a server before pu-rocket and pu-spin can't give
   them; add them once every server says both) */
const POWERUPS = ALL_POWERUPS.filter((k) => !GRAVITY_POWERUPS.includes(k) && !MAP_ONLY_POWERUPS.includes(k));
import { takesMat, type MapDef } from '../map';

type P = [number, number];

/* The powerup zone's orbs: one per powerup, top row then bottom row, then the flag's row, then the rows between (so a
   new powerup gets an orb without anyone editing this map). */
function orbRows(rows: string[]) {
  const spots: P[] = [];
  for (const y of [1, 7]) for (let x = 1; x < 16; x += 2) spots.push([x, y]);
  for (const x of [2, 14, 4, 12]) spots.push([x, 4]);
  for (const y of [2, 6]) for (let x = 2; x < 15; x += 3) spots.push([x, y]);
  const g = rows.map((r) => [...r]);
  for (const [x, y] of spots.slice(0, POWERUPS.length)) g[y][x] = '%';
  return g.map((r) => r.join(''));
}

/* each zone is 16 × 9 tiles */
const ZW = 16, ZH = 9;
const ZONES: string[][] = [
  /* walls: plain, rubber, cushion (top row), sticky, slick, metal (bottom row) pillars; a material with a square tile
     of its own has it in its pillar's middle (metal has none) */
  [
    '................',
    '.3#1..3#1..3#1..',
    '.###..#=#..#~#..',
    '.9#7..9#7..9#7..',
    '................',
    '.3#1..3#1..3#1..',
    '.#&#..#$#..###..',
    '.9#7..9#7..9#7..',
    '................',
  ],
  /* one-way walls: → and ← fences, ↑ and ↓ fences, and the four diagonal ones */
  [
    '................',
    '..E..W....NNN...',
    '..E..W..........',
    '..E..W....SSS...',
    '................',
    '..L....H..C...M.',
    '...L..H....C.M..',
    '....LH......CM..',
    '................',
  ],
  /* floors: ice, mud, shock floor, conveyors all eight ways, and a pool of water */
  [
    '................',
    '.iiii.uuuu.zzzz.',
    '.iiii.uuuu.zzzz.',
    '.iiii.uuuu.zzzz.',
    '................',
    '.6666.8.2.ff.yy.',
    '.4444.8.2.ff.yy.',
    '.????.8.2.ll.aa.',
    '.????.....ll.aa.',
  ],
  /* hazards: spikes, a bomb, a black hole, a white hole, bumpers */
  [
    '................',
    '..*...*...*.....',
    '................',
    '....*...*....@..',
    '................',
    '...G........w...',
    '................',
    '..O.....O....O..',
    '................',
  ],
  /* every powerup, one per orb (orbRows below puts as many as POWERUPS has; puPick in reading order), and the neutral
     flag in the middle */
  orbRows([
    '................',
    '................',
    '................',
    '................',
    '........Y.......',
    '................',
    '................',
    '................',
    '................',
  ]),
  /* boosts and ramps, each ramp with spikes to fly over */
  [
    '................',
    '.>>***....***<<.',
    '............vv..',
    '..**........**..',
    '..^^....o.o.....',
    '..X..........Z..',
    '...*........*...',
    '...*........*...',
    '..F..........A..',
  ],
  /* portals: a two-way pair, and a one-way portal with two exits; a pair of swap pads along the top */
  [
    '................',
    '......-...-.....',
    '..p.........p...',
    '................',
    '................',
    '..p.............',
    '...........P....',
    '................',
    '........P.......',
  ],
  /* switches: the button works every gate, the gate corners, both button walls and the bomb */
  [
    '....#...........',
    '....g.....#.....',
    '....#.....d..KJ.',
    '.x..k.....#..IU.',
    '....#.....D.....',
    '....h.....#.....',
    '....#........@..',
    '....j...........',
    '....#...........',
  ],
  /* timed doors, both end zones, empty space, a checkpoint, and where a rally ball and an egg would start */
  [
    '................',
    '..#t#....#T#....',
    '................',
    '.[[[......]]]...',
    '................',
    '..    ..........',
    '..    ...c......',
    '..........Q...e.',
    '................',
  ],
  /* the hazards pack (shared/traps.ts), a fourth row below the bases. Lasers: always on and timed (top), wired to the
     button below and red-only (bottom), each beam ending at a wall stub */
  [
    '................',
    '.¦...#....¦...#.',
    '................',
    '................',
    '................',
    '................',
    '.¦...#....¦...#.',
    '................',
    '...x............',
  ],
  /* spike traps: timed (a wave), set off underfoot, raised by the button; a crumbling floor patch; a spinning laser in
     its own pen (the gap at the bottom faces the map's edge, so the beam never leaves the zone) */
  [
    '................',
    '.¨¨¨....#######.',
    '........#.....#.',
    '.¨¨¨....#.....#.',
    '........#..¦..#.',
    '.¨¨¨..x.#.....#.',
    '........#.....#.',
    '..÷÷÷÷..###.###.',
    '..÷÷÷÷..........',
  ],
  /* moving things: a saw round its tile, a saw on a track, a crusher slamming down to the edge, a moving wall
     (a platform on a track, pinning against the stub on the right) and a moving floor (both objects, below) */
  [
    '................',
    '.........¤......',
    '...¤............',
    '................',
    '...............#',
    '......¬.........',
    '................',
    '................',
    '................',
  ],
];

/* the sign at each zone's entrance, in ZONES order */
const ZONE_SIGNS = [
  'Walls. Top: plain, rubber, cushion. Bottom: sticky, slick, metal. Roll into each to feel the bounce.',
  'One-way walls let you through one way only. Roll through, then try coming back.',
  'Ice slides, mud slows you, the shock floor paralyzes you, water you wade through. Conveyors push you along their arrows.',
  'Hazards. Spikes and the black hole pop you, the bomb blasts you away, bumpers and the white hole push you.',
  'Each orb here gives a different powerup. The neutral flag sits in the middle.',
  'Boosts launch you the way you’re rolling. Hit a ramp fast to fly over the spikes behind it.',
  'Portals. The top two are a pair; the lower left one sends you to one of two exits.',
  'Switches. The button works every gate, gate corner, button wall and the bomb.',
  'Timed doors, both end zones, empty space and a checkpoint, which only counts on gravity maps.',
  'Lasers. Touch a beam and you pop. Each one here works its own way.',
  'Spike traps are safe while the spikes are down. Watch them peek before they shoot up.',
  'Moving hazards. Saws, a crusher, a moving wall and a moving floor, all on a timer.',
];

/* each base is 10 × 29: flag in a ring of speed tiles, spawns around it, a team boost top and bottom */
const RED_BASE = [
  '..........',
  '..........',
  '..........',
  '..........',
  '...m......',
  '..........',
  '..........',
  '..........',
  '..........',
  '...r..r...',
  '..........',
  '..........',
  '...(((....',
  '...(R(....',
  '...(((....',
  '..........',
  '..........',
  '...r..r...',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '...m......',
  '..........',
  '...±±±....',
  '..........',
  '..........',
];
const BLUE_BASE = RED_BASE.map((r) => [...r].reverse().join('').replace(/[mr(R]/g, (c) => ({ m: 'n', r: 'b', '(': ')', R: 'B' })[c]!));

const BW = 10;
/* x of each zone column, y of each zone row */
const COLS = [BW + 2, BW + 3 + ZW, BW + 4 + 2 * ZW];
const ROWS = [1, 2 + ZH, 3 + 2 * ZH, 4 + 3 * ZH];
const W = BW * 2 + 3 * ZW + 6, H = 4 * ZH + 5;

function build(): MapDef {
  const g: string[][] = Array.from({ length: H }, () => Array(W).fill('#'));
  const paste = (x0: number, y0: number, rows: string[]) => rows.forEach((r, y) => [...r].forEach((c, x) => (g[y0 + y][x0 + x] = c)));
  paste(1, 1, RED_BASE);
  paste(W - 1 - BW, 1, BLUE_BASE);
  ZONES.forEach((z, i) => paste(COLS[i % 3], ROWS[Math.floor(i / 3)], z));
  /* doorways: three tiles in the middle of each wall between zones (and bases), four between rows */
  const seps = [BW + 1, ...COLS.map((x) => x + ZW)];
  for (const y0 of ROWS) for (const x of seps) for (let d = 3; d <= 5; d++) g[y0 + d][x] = '.';
  for (const x0 of COLS) for (const y of [ROWS[1] - 1, ROWS[2] - 1, ROWS[3] - 1]) for (let d = 6; d <= 9; d++) g[y][x0 + d] = '.';
  /* the switch zone's left side opens only to the portals; give it a way up as well */
  for (let d = 1; d <= 2; d++) g[ROWS[2] - 1][COLS[1] + d] = '.';
  /* the stairs room below the red base (10 × 9, through zone 9's left doorway): stairs on the ground go up onto a deck
     (layer 1) from each side, and the deck's own stairs go back down, one of each way */
  const SX = 1, SY = ROWS[3];
  for (let y = 0; y < ZH; y++) for (let x = 0; x < BW; x++) g[SY + y][SX + x] = '.';
  const deck: string[][] = Array.from({ length: H }, () => Array(W).fill('#'));
  for (let y = 2; y <= 6; y++) for (let x = 2; x <= 7; x++) deck[SY + y][SX + x] = '.';
  const put = (grid: string[][], x: number, y: number, c: string) => (grid[SY + y][SX + x] = c);
  put(g, 2, 5, '}'); put(g, 7, 5, '{'); put(g, 3, 2, ';'); put(g, 6, 6, '!');
  put(deck, 2, 3, '«'); put(deck, 7, 3, '»'); put(deck, 6, 2, '¯'); put(deck, 3, 6, '¸');
  const tiles = g.map((r) => r.join(''));

  /* coordinates of every tile `c` inside zone i, in reading order */
  const find = (i: number, c: string): P[] => {
    const out: P[] = [];
    ZONES[i].forEach((r, y) => [...r].forEach((ch, x) => ch === c && out.push([COLS[i % 3] + x, ROWS[Math.floor(i / 3)] + y])));
    return out;
  };
  const key = ([x, y]: P) => `${x},${y}`;
  const wallMat: NonNullable<MapDef['wallMat']> = {};
  /* walls zone: pillars left to right, top row then bottom: plain, rubber, cushion, sticky, slick, metal (a middle
     that is its material's own tile needs no wallMat) */
  const mats = [null, 'rubber', 'cushion', 'sticky', 'slick', 'metal'] as const;
  const pillars: P[] = [[1, 1], [6, 1], [11, 1], [1, 5], [6, 5], [11, 5]];
  pillars.forEach(([px, py], i) => {
    const m = mats[i];
    if (!m) return;
    for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) if (takesMat(ZONES[0][py + dy][px + dx])) wallMat[`${COLS[0] + px + dx},${ROWS[0] + py + dy}`] = m;
  });
  const orbs = find(4, '%');
  const puPick = Object.fromEntries(orbs.map((p, i) => [key(p), [POWERUPS[i % POWERUPS.length]]]));
  const [pa, pb, po] = find(6, 'p');
  const exits = find(6, 'P');
  const [swapA, swapB] = find(6, '-');
  const button = find(7, 'x')[0];
  const targets = [...'gkhjdDUIJK@'].flatMap((c) => find(7, c));
  /* signs: (x, y) inside zone i, always on a floor tile */
  const signs: Record<string, string> = {};
  const sign = (i: number, x: number, y: number, text: string) => (signs[key([COLS[i % 3] + x, ROWS[Math.floor(i / 3)] + y])] = text);
  ZONE_SIGNS.forEach((text, i) => sign(i, 0, 4, text));
  sign(1, 1, 2, 'One-way wall: roll right through it, then try coming back.');
  sign(2, 5, 6, 'Conveyors push you along the arrow. Try rolling against one.');
  sign(2, 10, 2, 'Shock floor: roll onto it and you glide with no steering for a moment.');
  sign(3, 0, 6, 'Black hole: it pulls you in and pops you. Turn on Can’t pop to get close.');
  sign(3, 11, 3, 'The bomb blasts every ball near it away. Set bots to Stand still, then roll one into it.');
  sign(5, 0, 1, 'Ramp: come in fast from the left and fly over the spikes.');
  sign(6, 1, 5, 'This portal is one-way. It drops you at one of two exits.');
  sign(6, 8, 1, 'Swap pads: roll onto one while a ball is on the other and you trade places. Set bots to Stand still to try it.');
  signs[key([SX + 9, SY + 4])] = 'Stairs. Roll across one the way its arrow points to go up onto the deck. The deck’s stairs take you back down.';
  sign(7, 1, 4, 'Hold the button to work every gate, both button walls and the bomb.');
  sign(8, 3, 2, 'Timed doors: open 3 s, shut 3 s. This one starts open.');
  /* the red base, beside the flag */
  signs[key([1 + 7, 1 + 13])] = 'Red base. Speed tiles round the flag make red faster; the red boosts are for red only.';
  /* the hazards pack (zones 9 to 11): each piece's settings (MapDef.traps), the buttons, tracks and objects */
  const at = (i: number, x: number, y: number): P => [COLS[i % 3] + x, ROWS[Math.floor(i / 3)] + y];
  const traps: NonNullable<MapDef['traps']> = {};
  traps[key(at(9, 10, 1))] = { mode: 'timed' };
  traps[key(at(9, 1, 6))] = { mode: 'wired' };
  traps[key(at(9, 10, 6))] = { team: 1 };
  traps[key(at(10, 11, 4))] = { mode: 'spin', spin: 60 };
  find(10, '¨').forEach((p, n) => {
    const row = Math.floor(n / 3), col = n % 3;
    /* top row: timed, a wave left to right; middle: set off underfoot; bottom: wired to the button */
    traps[key(p)] = row === 0 ? { phase: col * 0.4 } : row === 1 ? { mode: 'triggered' } : { mode: 'wired' };
  });
  traps[key(at(11, 9, 1))] = { track: 'saw' };
  traps[key(at(11, 6, 5))] = { dir: 2, len: 3 };
  const laserButton = find(9, 'x')[0], trapButton = find(10, 'x')[0];
  const tracks: NonNullable<MapDef['tracks']> = [
    { id: 'saw', pts: [[at(11, 8, 1)[0] + 0.5, at(11, 8, 1)[1] + 0.5], [at(11, 14, 1)[0] + 0.5, at(11, 14, 1)[1] + 0.5]] },
    { id: 'wall', pts: [[at(11, 9, 4)[0] + 0.5, at(11, 9, 4)[1] + 0.5], [at(11, 14, 4)[0] + 0.5, at(11, 14, 4)[1] + 0.5]], speed: 1.5 },
    { id: 'floor', pts: [[at(11, 10, 7)[0], at(11, 10, 7)[1]], [at(11, 14, 7)[0], at(11, 14, 7)[1]]], speed: 1.5 },
  ];
  const objects: NonNullable<MapDef['objects']> = [
    /* a moving wall: a bar two tiles tall riding left and right */
    { id: 'mwall', kind: 'platform', x: tracks[1].pts[0][0], y: tracks[1].pts[0][1], angle: 90, w: 2, h: 0.5, params: { track: 'wall' } },
    { id: 'mfloor', kind: 'mfloor', x: tracks[2].pts[0][0], y: tracks[2].pts[0][1], angle: 0, w: 3, h: 2, params: { track: 'floor' } },
  ];
  sign(9, 1, 2, 'Always on. Go round it.');
  sign(9, 10, 2, 'Timed: on 2 s, off 2 s. It flickers just before it comes on.');
  sign(9, 1, 7, 'Hold the button below and this laser turns off for a moment.');
  sign(9, 10, 7, 'Red laser: it only pops blue players.');
  sign(10, 5, 1, 'Timed spike traps, in a wave. Cross when they drop.');
  sign(10, 5, 3, 'These go off when you step on them. Keep rolling.');
  sign(10, 7, 4, 'The button raises these spikes while someone holds it.');
  sign(10, 15, 4, 'Spinning laser. Slip into its pen when the beam has passed the gap.');
  sign(10, 1, 8, 'Crumbling floor: it cracks when you roll on, then breaks into a hole. It grows back.');
  sign(11, 0, 1, 'This saw circles its tile. Time your way past.');
  sign(11, 6, 1, 'This saw rides a track, there and back.');
  sign(11, 4, 7, 'Crusher: it slams down to the wall. Don’t get caught under it.');
  sign(11, 8, 3, 'A moving wall. It pushes you, and pins you against the stub on the right.');
  sign(11, 7, 8, 'Moving floor: it carries you along while you’re on it.');
  return {
    id: 'sandbox',
    name: 'Showcase',
    author: 'TagBalls',
    mode: 'ctf',
    description: 'Every map piece, in zones you can try one by one.',
    tiles,
    links: [{ button, targets }, { button: laserButton, targets: [at(9, 1, 6)] }, { button: trapButton, targets: find(10, '¨').slice(6) }],
    /* the laser's button stays held 3 s after you leave it, so you can get past */
    buttonHold: { [key(laserButton)]: 3 },
    traps,
    tracks,
    objects,
    portals: [[pa, pb], [swapA, swapB]],
    oneWay: exits.map((e) => [po, e] as [P, P]),
    layers: [{ kind: 'floor', name: 'Deck', tiles: deck.map((r) => r.join('')) }],
    wallMat,
    puPick,
    signs,
  };
}

export const SANDBOX_MAP: MapDef = build();

/* The sandbox's gravity showcase: every gravity piece in a row along one long floor, left to right, each with a sign
   just before it (on plain floor): low gravity, a gravity flip, grind rails (flat, up to a ledge, down off it), a
   kicker after a boost, magnet walls (a ceiling and a side), a booster loop, a plain loop after a boost, a spring, a
   fan and a cannon. Red's base on the left, blue's on the right. scripts/sandbox-test.ts checks every gravity piece is
   on it. */
function buildGravity(): MapDef {
  const W = 120, H = 30, FY = 27;
  const g: string[][] = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y >= H - 2 || x === 0 || x === W - 1 ? '#' : '.')));
  const set = (x: number, y: number, c: string) => (g[y][x] = c);
  const fill = (x0: number, x1: number, y0: number, y1: number, c: string) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, c); };
  set(2, FY, 'R'); set(3, FY, 'r'); set(4, FY, 'r');
  set(W - 3, FY, 'B'); set(W - 4, FY, 'b'); set(W - 5, FY, 'b');
  /* low gravity, with a shelf only a floaty jump reaches */
  fill(8, 14, 12, FY, ':');
  fill(9, 13, 21, 21, '#');
  set(11, 20, '%');
  /* a gravity flip under a low ceiling */
  fill(17, 25, 15, 15, '#');
  fill(18, 24, 16, FY, '|');
  /* rails: a flat one to jump onto, one up from the floor to a ledge, one down off it */
  set(28, 25, '/');
  set(38, FY, '/');
  fill(45, 48, 22, 22, '#');
  set(49, 22, '/');
  /* a boost, then a kicker */
  set(57, FY, 'o');
  set(60, FY, ',');
  fill(64, 66, 20, 20, '#');
  set(65, 19, '%');
  /* magnets: a ceiling to hang from and a side wall (open below it, so the floor runs on) */
  fill(69, 76, 23, 23, '+');
  fill(78, 78, 17, 24, '+');
  /* the motion pieces: a booster loop, a boost then a plain loop, a spring, a fan and a cannon */
  set(84, FY, 'q');
  set(90, FY, 'o');
  set(96, FY, 's');
  set(102, FY, '5');
  set(105, FY, '0');
  set(108, FY, 'V');
  const signs: Record<string, string> = {
    [`5,${FY}`]: 'Gravity showcase: every gravity piece, left to right. Walk right to try each one.',
    [`7,${FY}`]: 'Low gravity: you jump much higher and fall slowly. Reach the shelf.',
    [`16,${FY}`]: 'Gravity flip: gravity points up. You fall to the ceiling; press down to jump off it.',
    [`27,${FY}`]: 'Grind rails: land on one and slide without slowing. Jump or hold down to get off.',
    [`36,${FY}`]: 'This rail climbs to a ledge. Roll onto it fast; the next one takes you back down.',
    [`55,${FY}`]: 'Kicker: hit it fast and it throws you in an arc. Take the boost first.',
    [`68,${FY}`]: 'Magnet walls pull you in from 2 tiles. Jump up to hang from the ceiling; press down to let go.',
    [`80,${FY}`]: 'Loop-de-loop: the booster at the bottom sends you all the way round.',
    [`89,${FY}`]: 'Plain loop: take the boost first, or you won’t get round.',
    [`100,${FY}`]: 'The spring bounces you high; the fan floats you up its column.',
    [`107,${FY}`]: (CANNON_SPIN_LIVE ? 'Cannon: roll in, turn with left and right, hold Space to charge, let go to fire.' : 'Cannon: roll in, aim with the arrows, hold Space to charge, let go to fire.'),
  };
  return {
    id: 'sandbox-gravity',
    name: 'Gravity showcase',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    description: 'Every gravity piece in a row: zones, rails, a kicker, magnets, loops, a spring, a fan and a cannon.',
    tiles: g.map((r) => r.join('')),
    pieceOpts: { '28,25': { len: 8 }, [`38,${FY}`]: { dir: 7, len: 6 }, '49,22': { dir: 1, len: 5 } },
    signs,
  };
}

export const SANDBOX_GRAVITY_MAP: MapDef = buildGravity();
