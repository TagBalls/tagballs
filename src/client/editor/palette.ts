/* The editor palette's sections and its search (Editor.tsx draws them). The map's LEGEND groups are the game's own;
   the palette folds them into the sections a map maker looks for: walls, floors, flags and spawns, pieces, switches,
   hazards, contraptions, gravity, layers and free objects. A LEGEND group added later gets a section of its own. */
import { CHAR_MAT, LEGEND } from '../../shared/map';

interface PalSection { id: string; name: string; groups: string[] }

/* in palette order; `groups` are LEGEND groups whose tiles show in that section */
const FIXED: PalSection[] = [
  { id: 'Walls', name: 'Walls', groups: ['Basics'] },
  { id: 'Floors', name: 'Floors', groups: ['Floors'] },
  { id: 'Flags', name: 'Flags and spawns', groups: ['Flags', 'Teams'] },
  /* the mini-games' and Race's own pieces (editor/markTool.tsx, raceTool.tsx): shown for a map of that mode */
  { id: 'Mode', name: 'Mode pieces', groups: [] },
  { id: 'Pieces', name: 'Pieces', groups: ['Movement'] },
  { id: 'Switches', name: 'Switches', groups: ['Switches'] },
  { id: 'Hazards', name: 'Hazards', groups: ['Hazards'] },
  { id: 'Contraptions', name: 'Contraptions', groups: [] },
  { id: 'Gravity', name: 'Gravity', groups: ['Gravity'] },
  { id: 'Layers', name: 'Stairs and layers', groups: ['Layers'] },
  { id: 'Objects', name: 'Free objects', groups: [] },
];
/* each section tab's hover tip (Editor.tsx); a section added later shows its name */
export const PAL_TAB_TIPS: Record<string, string> = {
  All: 'All: every piece, section by section',
  Walls: 'Walls: walls, corners, one-way walls, curved shapes, wall styles and materials like sticky or rubber',
  Floors: 'Floors: plain floor, empty space, and floors that change how balls move: ice, mud, sand, water, conveyors',
  Flags: 'Flags and spawns: flags, team spawns, end zones and team speed tiles',
  Mode: 'Mode pieces: the spots a mini-game or race reads, like the hill, ball spots or the race course',
  Pieces: 'Pieces: boosts, bumpers, portals, ramps, cannons and powerups',
  Switches: 'Switches: buttons and the gates and doors they open, timed doors, and switches that swap blue and green spike blocks',
  Hazards: 'Hazards: spikes, spike blocks, bombs, lasers, saws, crushers, crumbling floors, and tracks for moving hazards and platforms',
  Contraptions: 'Contraptions: moving parts such as spinning bars, gears, doors and crates',
  Gravity: 'Gravity: springs, fans, kickers, loop-de-loops, grind rails and gravity zones',
  Layers: 'Stairs and layers: stairs up and down to the map\'s other floors',
  Objects: 'Free objects: pieces placed off the grid, anywhere and at any angle',
};
/* plain floor and empty space are painted like floors, though LEGEND keeps them with the walls */
const FLOORISH = new Set(['.', ' ']);

export const PAL_SECTIONS: PalSection[] = (() => {
  const known = new Set(FIXED.flatMap((s) => s.groups));
  const extra = [...new Set(Object.values(LEGEND).map((v) => v.group))].filter((g) => !known.has(g)).map((g) => ({ id: g, name: g, groups: [g] }));
  /* new groups go before Free objects */
  return [...FIXED.slice(0, -1), ...extra, FIXED[FIXED.length - 1]];
})();
export const PAL_TABS = ['All', ...PAL_SECTIONS.map((s) => s.id)];

/* the section a tile is listed in */
export function sectionOfTile(ch: string): string {
  if (FLOORISH.has(ch)) return 'Floors';
  const g = LEGEND[ch]?.group;
  return PAL_SECTIONS.find((s) => s.groups.includes(g ?? ''))?.id ?? 'Pieces';
}

/* the tiles of one section, in the order the editor sorts each group (`byGroup`) */
export function sectionTiles(id: string, byGroup: Record<string, string[]>): string[] {
  const s = PAL_SECTIONS.find((x) => x.id === id);
  if (!s) return [];
  const out = s.groups.flatMap((g) => byGroup[g] ?? []).filter((ch) => id === 'Floors' || !FLOORISH.has(ch));
  if (id === 'Floors') return [...[...FLOORISH].filter((ch) => LEGEND[ch]), ...out];
  return out;
}

/* Words players type that the names and tips don't say. */
const ALIASES: Record<string, string> = {
  '#': 'block solid', '.': 'ground tile', ' ': 'void nothing hole',
  '*': 'hazard pop kill', '@': 'explode tnt', 'G': 'gravity well pull', 'w': 'push repel',
  'o': 'speed pad dash', 'p': 'teleport warp', 'P': 'teleport warp', 'x': 'switch trigger pressure plate',
  'g': 'door barrier', 'r': 'start', 'b': 'start', 'R': 'capture ctf', 'B': 'capture ctf', '?': 'pool swim',
  '§': 'desert beach', 'i': 'slippery skate', 'u': 'slow sticky', '%': 'power up item pickup',
  '¦': 'beam team red blue gate', '¤': 'saw blade spinning',
  '£': 'spikes wall hazard yellow', '¢': 'spikes wall on off toggle blue', '¥': 'spikes wall on off toggle green',
  '¡': 'toggle on off button plate spikes', '¿': 'toggle on off jump hit block spikes', '©': 'clock toggle on off timed programmed spikes', '¬': 'piston smash', '÷': 'breaking falling', '0': 'wind blower',
  '5': 'bounce jump', '/': 'rail grind slide',
};
export const aliasOf = (ch: string) => ALIASES[ch] ?? '';

/* A search: every word typed must start a word in the text ("con" finds Conveyor, "pit" finds Ball pit), or appear
   inside it once three letters are typed ("aser" finds Laser). */
export function matches(query: string, text: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = text.toLowerCase();
  const words = hay.split(/[^a-z0-9]+/).filter(Boolean);
  /* (a word typed with another ending still finds it: "spinner" finds Spinning wall, "crates" finds Crate) */
  const stems = (w: string) => [w, w.length >= 4 ? w.replace(/s$/, '') : w, w.replace(/(ers|er|ing|es|s)$/, '')].filter((s) => s === w || s.length >= 3);
  return q.split(/\s+/).every((w) => words.some((x) => stems(w).some((s) => x.startsWith(s))) || (w.length >= 3 && hay.includes(w)));
}

/* Piece families: tiles that are one piece with a choice (which way it faces, whose team, how it starts) are listed
   once; the header card shows the choice (Editor.tsx). The tile painted is still the member's own char, so maps save
   exactly as before. Walls of a material are Wall with that material (the card's material row): '=' '~' '&' '$' are
   Wall plus rubber, cushion, sticky or slick. */
interface PalFamily { id: string; name: string; opt: string; members: [string, string][] }
const PAL_FAMILIES: PalFamily[] = [
  { id: 'wall', name: 'Wall', opt: 'Material', members: [['#', 'Plain'], ['=', 'Rubber'], ['~', 'Cushion'], ['&', 'Sticky'], ['$', 'Slick']] },
  { id: 'corner', name: 'Wall corner', opt: 'Corner', members: [['7', '◤'], ['9', '◥'], ['1', '◣'], ['3', '◢']] },
  { id: 'oneway', name: 'One-way wall', opt: 'Lets through', members: [['E', '→'], ['W', '←'], ['N', '↑'], ['S', '↓'], ['L', '↗'], ['H', '↖'], ['C', '↘'], ['M', '↙']] },
  { id: 'conveyor', name: 'Conveyor', opt: 'Moves', members: [['6', '→'], ['4', '←'], ['8', '↑'], ['2', '↓'], ['f', '↗'], ['y', '↖'], ['l', '↘'], ['a', '↙']] },
  { id: 'ramp', name: 'Ramp', opt: 'Up to', members: [['>', '→'], ['<', '←'], ['^', '↑'], ['v', '↓'], ['F', '↗'], ['A', '↖'], ['X', '↘'], ['Z', '↙']] },
  { id: 'gatecorner', name: 'Gate corner', opt: 'Corner', members: [['U', '◤'], ['I', '◥'], ['J', '◣'], ['K', '◢']] },
  { id: 'gate', name: 'Gate', opt: 'Starts', members: [['g', 'Off'], ['k', 'Pops all'], ['h', 'Red'], ['j', 'Blue']] },
  { id: 'flag', name: 'Flag', opt: 'Team', members: [['R', 'Red'], ['B', 'Blue'], ['Y', 'Neutral']] },
  { id: 'spawn', name: 'Spawn', opt: 'Team', members: [['r', 'Red'], ['b', 'Blue']] },
  { id: 'speed', name: 'Speed tile', opt: 'Team', members: [['(', 'Red'], [')', 'Blue'], ['±', 'Neutral']] },
  { id: 'endzone', name: 'End zone', opt: 'Team', members: [['[', 'Red'], [']', 'Blue']] },
  { id: 'boost', name: 'Boost', opt: 'Team', members: [['o', 'Any'], ['m', 'Red'], ['n', 'Blue']] },
  { id: 'btnwall', name: 'Button wall', opt: 'Starts', members: [['d', 'Shut'], ['D', 'Open']] },
  { id: 'timed', name: 'Timed door', opt: 'Starts', members: [['t', 'Open'], ['T', 'Shut']] },
  { id: 'spikeblock', name: 'Spike block', opt: 'Color', members: [['£', 'Yellow'], ['¢', 'Blue'], ['¥', 'Green']] },
  { id: 'stairsup', name: 'Stairs up', opt: 'Facing', members: [['}', '→'], ['{', '←'], ['!', '↑'], [';', '↓']] },
  { id: 'stairsdown', name: 'Stairs down', opt: 'Facing', members: [['»', '→'], ['«', '←'], ['¯', '↑'], ['¸', '↓']] },
].map((f) => ({ ...f, members: f.members.filter(([ch]) => LEGEND[ch]) as [string, string][] })).filter((f) => f.members.length > 1);
export const FAMILY_OF: Record<string, PalFamily> = Object.fromEntries(PAL_FAMILIES.flatMap((f) => f.members.map(([ch]) => [ch, f])));

/* A section's tiles with each family listed once, as the member `rep` names (the one last used, or while searching
   the one that matched). */
export function foldFamilies(chars: string[], rep: (f: PalFamily, ch: string) => string): { ch: string; fam?: PalFamily }[] {
  const seen = new Set<string>();
  const out: { ch: string; fam?: PalFamily }[] = [];
  for (const ch of chars) {
    const f = FAMILY_OF[ch];
    if (!f) { out.push({ ch }); continue; }
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    out.push({ ch: rep(f, ch), fam: f });
  }
  return out;
}

export const paletteOrder = (byGroup: Record<string, string[]>) => PAL_SECTIONS.flatMap((s) => sectionTiles(s.id, byGroup));
const isMatWall = (ch: string) => !!CHAR_MAT[ch];
interface PalEntry { key: string; rep: string; at: number }
function palEntries(order: string[], ok: (ch: string) => boolean, last: Record<string, string>): PalEntry[] {
  const out: PalEntry[] = [];
  const seen = new Set<string>();
  order.forEach((ch, at) => {
    if (isMatWall(ch)) return;
    const f = FAMILY_OF[ch];
    if (!f) { if (ok(ch)) out.push({ key: ch, rep: ch, at }); return; }
    if (seen.has(f.id)) return;
    const members = f.members.map(([c]) => c).filter((c) => !isMatWall(c) && ok(c));
    if (!members.length) return;
    seen.add(f.id);
    const rep = f.id === 'wall' ? '#' : last[f.id] && members.includes(last[f.id]) ? last[f.id] : members[0];
    out.push({ key: f.id, rep, at });
  });
  return out;
}
const keyOf = (ch: string) => (isMatWall(ch) ? FAMILY_OF['#']?.id ?? '#' : FAMILY_OF[ch]?.id ?? ch);
/* the next (step 1) or previous (-1) piece in the list, round from the end to the start and back */
export function stepTile(order: string[], tile: string, step: 1 | -1, ok: (ch: string) => boolean, last: Record<string, string> = {}): string {
  const list = palEntries(order, ok, last);
  if (!list.length) return tile;
  const i = list.findIndex((e) => e.key === keyOf(tile));
  if (i >= 0) return list[(i + step + list.length) % list.length].rep;
  /* a piece the list doesn't have (Classic mode just turned on): the next one after where it would be */
  const at = order.indexOf(tile);
  const next = step === 1 ? list.find((e) => e.at > at) ?? list[0] : [...list].reverse().find((e) => e.at < at) ?? list[list.length - 1];
  return next.rep;
}
/* the piece itself when the list has it, else the nearest one in the list (a wall of a material: Wall) */
/* the brush when a mode's list turns on (Classic): the nearest listed piece, but Floor rather than Empty space (a brush
   of see-through floor surprises) */
export function brushFor(order: string[], tile: string, ok: (ch: string) => boolean, last: Record<string, string> = {}): string {
  const near = nearestTile(order, tile, ok, last);
  return near === ' ' && ok('.') ? '.' : near;
}
function nearestTile(order: string[], tile: string, ok: (ch: string) => boolean, last: Record<string, string> = {}): string {
  if (isMatWall(tile)) return ok('#') ? '#' : stepTile(order, tile, 1, ok, last);
  if (ok(tile)) return tile;
  const list = palEntries(order, ok, last);
  if (!list.length) return tile;
  const at = Math.max(0, order.indexOf(tile));
  let best = list[0];
  for (const e of list) if (Math.abs(e.at - at) < Math.abs(best.at - at) || (Math.abs(e.at - at) === Math.abs(best.at - at) && e.at > best.at)) best = e;
  return best.rep;
}
