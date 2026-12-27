/* The editor's live check: validateMap's problems (which block publishing) with the cells they are about, plus
 softer warnings for things that are allowed but probably a mistake. */
import { MINI_BY_ID } from '../../shared/minis';
import { knockVoid } from '../../shared/knock';
import { LEGEND, ONEWAY_DIR, STAIR_CHARS, STAIR_DOWN_CHARS, charAt, homeZoneTeam, isDiagChar, isSolidChar, isVoidChar, layerLabel, mapCell, decorClashes, parseMap, validateMap, type Feature, type MapDef, type ParsedMap } from '../../shared/map';
import { hintsProblem } from '../../shared/mapHints';
import { GRAVITY_POWERUPS, OPT_IN_POWERUPS, PHYS } from '../../shared/constants';
import { MAP_PU_ON } from '../../shared/mapPuLive';
import { mapPowerupPool } from '../../shared/mapPowerups';
import { CUSTOM_ONLY_POWERUPS } from '../../shared/rules';
import type { P } from './ops';
import { GRAVITY_PIECE_CHARS, LOOP_SIZES, loopCells } from '../../shared/simData/pieces';
import { narrowGaps } from '../../shared/cad';
import { OBJ, objProblem, readObjects, type MapObject } from '../../shared/objects';
import { padSettings } from '../../shared/simData/items';
import { CT, bodyOf, nearBody, partsOf, readContraptions } from '../../shared/simData/contraptions';
import { MOVABLE_MAX, movablesOf } from '../../shared/movable';
import { PIT_TILE, pitCells } from '../../shared/pit';
import { ART_MAX_BYTES, ART_WARN_BYTES, artBytes, cleanDecor } from '../../shared/mapArt';
import { itemBox } from '../../shared/decorKit';
import { trapsOf } from '../../shared/traps';
import { FOUR_TEAM_MODES } from '../../shared/fourTeams';
import { classicIssues, isClassicTile } from '../../shared/classicgameCompat';

/* The buttons, gates and button walls a map script names (shared/mapScript.ts: button(x, y), gate(x, y), wall(x, y),
   an optional layer third), with every gate or wall tile joined to a named one: the script drives them, so they're
   not "unwired". */
function scriptDriven(def: MapDef, m: ParsedMap): Set<number> {
  const out = new Set<number>();
  if (typeof def.script !== 'string' || !def.script.trim()) return out;
  const type: Record<string, string> = { button: 'button', gate: 'gate', wall: 'bwall' };
  const at = new Map(m.features.filter((f) => f.type === 'button' || f.type === 'gate' || f.type === 'bwall').map((f) => [`${f.type}:${f.layer ?? 0}:${f.x},${f.y}`, f]));
  for (const r of def.script.matchAll(/\b(button|gate|wall)\(\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)/g)) {
    const f0 = at.get(`${type[r[1]]}:${r[4] ?? 0}:${r[2]},${r[3]}`);
    const stack = f0 && !out.has(f0.i) ? [f0] : [];
    if (f0) out.add(f0.i);
    while (stack.length) {
      const f = stack.pop()!;
      if (f.type === 'button') continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const g = at.get(`${f.type}:${f.layer ?? 0}:${f.x + dx},${f.y + dy}`);
        if (g && !out.has(g.i)) out.add(g.i), stack.push(g);
      }
    }
  }
  return out;
}

/* picks: words in the text that pick a tile to place when clicked (e.g. "red flag" picks the red flag) */
export interface Problem { text: string; level: 'error' | 'warn'; cells: P[]; picks?: [word: string, tile: string][] }

/* what a missing-piece problem asks for, as clickable words and the tiles they pick */
function picksFor(text: string): Problem['picks'] {
  if (text.startsWith('Capture the flag needs')) return [['red flag', 'R'], ['blue flag', 'B']];
  if (text.startsWith('Rally needs exactly one')) return [['rally ball', 'Q']];
  if (text.startsWith('Rally needs a red goal')) return [['red goal', '['], ['blue goal', ']']];
  if (text.startsWith('Eggball needs exactly one')) return [['egg', 'e']];
  if (text.startsWith('Frisbee needs exactly one')) return [['disc spot', 'e']];
  if (text.endsWith('needs a red and a blue end zone.')) return [['red', '['], ['blue end zone', ']']];
  if (text === 'Neutral flag needs a neutral flag.') return [['neutral flag', 'Y']];
  const spawn = /^(Red|Blue) needs a spawn or a flag\.$/.exec(text);
  if (spawn) return spawn[1] === 'Red' ? [['spawn', 'r'], ['flag', 'R']] : [['spawn', 'b'], ['flag', 'B']];
  return undefined;
}

/* (a feature off the ground keeps its layer as the cell's third number, MapCell) */
const cellsOf = (fs: Feature[]): P[] => fs.map((f) => mapCell(f.x, f.y, f.layer ?? 0) as P);

/* Cells reachable on foot from (sx, sy), through portals, as validateMap walks them. */
function reach(m: ParsedMap, sx: number, sy: number) {
  const seen = new Uint8Array(m.w * m.h);
  const q = [sy * m.w + sx];
  seen[q[0]] = 1;
  while (q.length) {
    const c = q.pop()!;
    const x = c % m.w, y = (c / m.w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= m.w || ny >= m.h) continue;
      const k = ny * m.w + nx;
      if (seen[k] || isSolidChar(m.grid[ny][nx])) continue;
      seen[k] = 1;
      q.push(k);
      for (const fi of m.byCell[k] ?? []) {
        const pf = m.features[fi];
        if (pf.type !== 'portal' || !pf.to) continue;
        const dk = pf.to[1] * m.w + pf.to[0];
        if (!seen[dk] && !isSolidChar(m.grid[pf.to[1]][pf.to[0]])) { seen[dk] = 1; q.push(dk); }
      }
    }
  }
  return seen;
}

export function findProblems(def: MapDef): Problem[] {
  const out: Problem[] = [];
  let errs: string[];
  try {
    errs = validateMap(def);
    /* map hints' caps (shared/mapHints.ts): the server's publish refuses the same */
    const hp = hintsProblem(def.art);
    if (hp) errs.push(hp);
  } catch (e) {
    return [{ text: (e as Error).message || 'The map could not be read.', level: 'error', cells: [] }];
  }
  let m: ParsedMap | null = null;
  try {
    m = parseMap(def);
  } catch {
    m = null;
  }
  for (const text of errs) {
    const cells: P[] = [];
    if (m) {
      if (text.startsWith('Unknown tile')) {
        for (let y = 0; y < m.h && cells.length < 50; y++) for (let x = 0; x < m.w; x++) if (!(m.grid[y][x] in LEGEND) && m.grid[y][x] !== ' ') cells.push([x, y]);
      } else if (text.startsWith('A flag can')) {
        const team = text.includes('red') ? 1 : 2;
        const s = m.spawns[team][0] ?? m.flags.find((f) => f.team === team) ?? m.features.find((f) => f.type === 'endzone' && f.team === homeZoneTeam(def, team));
        if (s) {
          const seen = reach(m, s.x, s.y);
          cells.push(...cellsOf(m.flags.filter((f) => !seen[f.y * m!.w + f.x])), [s.x, s.y]);
        }
      } else if (text === 'Every portal needs a pair.') {
        cells.push(...cellsOf(m.features.filter((f) => f.type === 'portal' && !f.to && !f.exit)));
      } else if (text === 'A portal leads into a wall.') {
        const views = m.layers ?? [m];
        cells.push(...cellsOf(m.features.filter((f) => f.type === 'portal' && f.to && (!views[f.toLayer ?? 0] || isSolidChar(views[f.toLayer ?? 0].grid[f.to[1]][f.to[0]])))));
      } else if (text.startsWith('Stairs down on ')) {
        const views = m.layers ?? [m];
        const l = views.findIndex((_, i) => text.startsWith(`Stairs down on ${layerLabel(def, i)} `));
        if (l >= 0) for (let y = 0; y < m.h && cells.length < 50; y++) for (let x = 0; x < m.w; x++) {
          if (!STAIR_DOWN_CHARS.includes(views[l].grid[y][x])) continue;
          if (text.includes('nowhere') || isSolidChar(views[l - 1]?.grid[y][x] ?? '#')) cells.push(mapCell(x, y, l) as P);
        }
      } else if (text.startsWith('Stairs on ')) {
        /* multi-layer maps: the stairs on the layer it names */
        const views = m.layers ?? [m];
        const l = views.findIndex((_, i) => text.startsWith(`Stairs on ${layerLabel(def, i)} `));
        if (l >= 0) for (let y = 0; y < m.h && cells.length < 50; y++) for (let x = 0; x < m.w; x++) {
          if (!STAIR_CHARS.includes(views[l].grid[y][x])) continue;
          if (text.includes('nowhere') || isSolidChar(views[l + 1]?.grid[y][x] ?? '#')) cells.push(mapCell(x, y, l) as P);
        }
      } else if (text.includes(' pit balls at most')) {
        cells.push(...(pitCells(def) as P[]));
      } else if (text.startsWith('Rally needs exactly one')) {
        cells.push(...cellsOf(m.features.filter((f) => f.type === 'rally')));
      } else if (text.startsWith('Eggball needs exactly one') || text.startsWith('Frisbee needs exactly one') || text.startsWith("The egg can't")) {
        cells.push(...cellsOf(m.features.filter((f) => f.type === 'egg')));
      }
    }
    out.push({ text, level: 'error', cells, picks: picksFor(text) });
  }
  /* a classic compatible map (MapDef.classic) holds only what the classic game has */
  if (def.classic) {
    const issues = classicIssues(def);
    if (issues.length) {
      const cells: P[] = [];
      for (let y = 0; y < def.tiles.length && cells.length < 50; y++) for (let x = 0; x < def.tiles[y].length; x++) if (!isClassicTile(def.tiles[y][x])) cells.push([x, y]);
      out.push({ text: `Not classic: ${issues.map((i) => i.label).join(', ')}. Remove ${issues.length === 1 && issues[0].count === 1 ? 'it' : 'them'} or turn Classic off on the Map tab.`, level: 'error', cells });
    }
  }
  /* a mini-game map (shared/minis): what its game still needs (the game's own list); an unknown game is an error */
  if (def.mode === 'mini') {
    const g = def.mini ? MINI_BY_ID[def.mini] : undefined;
    if (!g) out.push({ text: 'Pick which mini-game this map is for (Map tab, Game).', level: 'error', cells: [] });
    else for (const text of g.needs?.(def) ?? []) out.push({ text: `${g.name}: ${text}`, level: 'warn', cells: [] });
  }
  if (!m) return out;
  /* warnings */
  if (m) { const items = cleanDecor(def.art?.decor, m.w, m.h)?.items ?? []; if (items.length) { const bad = decorClashes(m, items, itemBox); if (bad.length) out.push({ text: bad.length === 1 ? 'A decoration sits by a play piece. Move it clear.' : `${bad.length} decorations sit by play pieces. Move them clear.`, level: 'warn', cells: bad.slice(0, 50).map((i) => [Math.floor(items[i][1] / 8), Math.floor(items[i][2] / 8)] as P) }); } }
  /* map art (shared/mapArt.ts): near its size cap (over it is validateMap's error above) */
  {
    const bytes = artBytes(def.art);
    if (bytes > ART_WARN_BYTES && bytes <= ART_MAX_BYTES) out.push({ text: `Map art is ${Math.ceil(bytes / 1000)} KB of ${ART_MAX_BYTES / 1000} KB. Simplify or remove some before it's full.`, level: 'warn', cells: [] });
  }
  /* drawn walls (cad.ts) that leave a gap narrower than a ball, between each other or against wall tiles: a ball can
     wedge there */
  if (m.drawn?.some((w) => w.cad)) {
    const gaps = narrowGaps(m.drawn, (x, y) => { const c = charAt(m, x, y); return isSolidChar(c) && !m.cover?.[y * m.w + x]; });
    if (gaps.length) out.push({ text: gaps.length === 1 ? 'Two drawn walls leave a gap narrower than a ball.' : `Drawn walls leave ${gaps.length} gaps narrower than a ball.`, level: 'warn', cells: gaps.map((g) => [Math.floor(g.x), Math.floor(g.y)] as P) });
  }
  const driven = scriptDriven(def, m);
  const buttons = m.features.filter((f) => f.type === 'button' && !f.targets?.length && !driven.has(f.i));
  /* (a wired yellow spike block: its own feature, a button's target) */
  const sblockLinked = new Set(m.features.flatMap((f) => f.targets ?? []));
  const loneBlocks = (m.trapIx?.spk?.blocks ?? []).filter((B) => B.mode.k === 'wired' && !sblockLinked.has(B.feat ?? -1));
  if (loneBlocks.length) out.push({ text: loneBlocks.length === 1 ? 'A wired spike block has no button, so it never changes.' : `${loneBlocks.length} wired spike blocks have no button, so they never change.`, level: 'warn', cells: loneBlocks.map((B) => [B.x, B.y] as P) });
  if (buttons.length) out.push({ text: buttons.length === 1 ? 'A button controls nothing. Wire it with the Wire tool (W).' : `${buttons.length} buttons control nothing. Wire them with the Wire tool (W).`, level: 'warn', cells: cellsOf(buttons) });
  const linked = new Set(m.features.flatMap((f) => f.targets ?? []));
  const idle = m.features.filter((f) => f.type === 'gate' && f.gateDefault === 'off' && !linked.has(f.i) && !driven.has(f.i));
  if (idle.length) out.push({ text: idle.length === 1 ? 'A gate has no button, so it never closes.' : `${idle.length} gates have no button, so they never close.`, level: 'warn', cells: cellsOf(idle) });
  /* team portals (shared/teamPortalsLive.ts): green's and gold's take no one outside 4-team games */
  const lost = FOUR_TEAM_MODES.includes(def.mode) ? [] : m.features.filter((f) => f.type === 'portal' && f.team > 2);
  if (lost.length) out.push({ text: lost.length === 1 ? 'A green or gold portal only works in 4-team games. Make it red, blue or neutral.' : `${lost.length} green or gold portals only work in 4-team games. Make them red, blue or neutral.`, level: 'warn', cells: cellsOf(lost) });
  /* newer pieces */
  const wallAt = (x: number, y: number) => { const c = charAt(m!, x, y); return isSolidChar(c) || isDiagChar(c); };
  const blindOneWay: P[] = [];
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const d0 = ONEWAY_DIR[m.grid[y][x]];
    const d = d0 && [Math.sign(d0[0]), Math.sign(d0[1])];
    if (d && (wallAt(x + d[0], y + d[1]) || wallAt(x - d[0], y - d[1]))) blindOneWay.push([x, y]);
  }
  if (blindOneWay.length) out.push({ text: blindOneWay.length === 1 ? 'A one-way wall faces a wall, so nothing gets through.' : `${blindOneWay.length} one-way walls face a wall, so nothing gets through.`, level: 'warn', cells: blindOneWay });
  const shutIn = m.features.filter((f) => f.type === 'door' && (wallAt(f.x - 1, f.y) || wallAt(f.x + 1, f.y)) && (wallAt(f.x, f.y - 1) || wallAt(f.x, f.y + 1)));
  if (shutIn.length) out.push({ text: shutIn.length === 1 ? 'A timed door has walls on both sides of every way through.' : `${shutIn.length} timed doors have walls on both sides of every way through.`, level: 'warn', cells: cellsOf(shutIn) });
  const homes = m.features.filter((f) => f.type === 'flag' || f.type === 'spawn' || f.type === 'egg' || f.type === 'rally');
  const greedy = m.features.filter((f) => f.hole && homes.some((h) => Math.hypot(h.cx - f.cx, h.cy - f.cy) < (f.holeR ?? PHYS.holeRadius)));
  if (greedy.length) out.push({ text: greedy.length === 1 ? 'A black hole pulls at a flag or spawn.' : `${greedy.length} black holes pull at a flag or spawn.`, level: 'warn', cells: cellsOf(greedy) });
  /* swap pads (shared/teamMech.ts) work in pairs */
  const lonePads = m.features.filter((f) => f.type === 'swappad' && f.pair === undefined);
  if (lonePads.length) out.push({ text: lonePads.length === 1 ? 'A swap pad has no pair, so it does nothing. Pair it with Wire.' : `${lonePads.length} swap pads have no pair, so they do nothing. Pair them with Wire.`, level: 'warn', cells: cellsOf(lonePads) });
  const unlinked = m.features.filter((f) => f.type === 'bwall' && !linked.has(f.i) && !driven.has(f.i));
  if (unlinked.length) out.push({ text: unlinked.length === 1 ? 'A button wall has no button, so it never changes.' : `${unlinked.length} button walls have no button, so they never change.`, level: 'warn', cells: cellsOf(unlinked) });
  const into = new Set((def.oneWay ?? []).map(([, b]) => `${b[0]},${b[1]}`));
  const lonely = m.features.filter((f) => f.type === 'exit' && !into.has(`${f.x},${f.y}`));
  if (lonely.length) out.push({ text: lonely.length === 1 ? 'No portal leads to a portal exit.' : `No portal leads to ${lonely.length} portal exits.`, level: 'warn', cells: cellsOf(lonely) });
  /* (sticky walls work on every map: top-down they hold on until you snap off, shared/stretch.ts, so no warning) */
  const cps = m.features.filter((f) => f.type === 'checkpoint');
  if (cps.length && !m.gravity) out.push({ text: 'Checkpoints only work with gravity on. Here they are plain floor.', level: 'warn', cells: cellsOf(cps) });
  /* motion pieces (shared/pieces.ts) */
  const gpieces: P[] = [], badLoops: P[] = [];
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const c = m.grid[y][x];
    if (!GRAVITY_PIECE_CHARS.includes(c)) continue;
    if (!m.gravity) { gpieces.push([x, y]); continue; }
    if (c !== 'q' && c !== 's') continue;
    /* a loop wants floor under it and room for itself: no walls inside its box */
    const size = def.pieceOpts?.[`${x},${y}`]?.size ?? LOOP_SIZES[0], b = loopCells({ x, y, size });
    let ok = true;
    for (let xx = b.x0; xx <= b.x1; xx++) if (!wallAt(xx, y + 1)) ok = false;
    for (let yy = b.y0; yy <= b.y1 && ok; yy++) for (let xx = b.x0; xx <= b.x1; xx++) if (wallAt(xx, yy)) { ok = false; break; }
    if (!ok) badLoops.push([x, y]);
  }
  if (gpieces.length) out.push({ text: 'Loops, gravity zones, rails and kickers only work with gravity on. Here they do nothing.', level: 'warn', cells: gpieces.slice(0, 50) });
  /* free objects (shared/objects.ts): the overlap rules' warnings (refusals never get this far), gravity-only kinds on
     a top-down map, portals with no pair */
  const objs = readObjects(def);
  if (objs.length) {
    const bare = parseMap({ ...def, objects: undefined });
    const warned: P[] = [], idle: P[] = [], lone: P[] = [], sharp: P[] = [], empty: P[] = [];
    const at = (o: MapObject): P => mapCell(Math.min(m.w - 1, Math.floor(o.x)), Math.min(m.h - 1, Math.floor(o.y)), o.layer ?? 0) as P;
    for (const o of objs) {
      const pr = objProblem(bare, o, objs);
      if (pr.warn || pr.refuse) warned.push(at(o));
      if (OBJ[o.kind].gravity && !m.gravity) idle.push(at(o));
      /* a map ball on a spike or a gate pops each time it comes back (shared/spares.ts) */
      if (o.kind === 'ball') {
        const R = PHYS.ballRadius;
        if (bare.features.some((f) => (f.layer ?? 0) === (o.layer ?? 0) && (f.type === 'spike' || f.type === 'gate' || f.type === 'door') && Math.abs(f.cx - o.x) < R + 0.5 && Math.abs(f.cy - o.y) < R + 0.5)) sharp.push(at(o));
      }
      if (o.kind === 'portal' && !objs.some((q) => q.kind === 'portal' && q.id !== o.id && (q.params?.to === o.id || o.params?.to === q.id))) lone.push(at(o));
      /* an item pad needs an item (shared/items.ts) */
      if (o.kind === 'item' && !padSettings(o.params).it) empty.push(at(o));
    }
    if (warned.length) out.push({ text: warned.length === 1 ? 'A free object overlaps something (a spike on a wall, or one that breaks the overlap rules). Check it plays fair.' : `${warned.length} free objects overlap something. Check they play fair.`, level: 'warn', cells: warned.slice(0, 50) });
    if (idle.length) out.push({ text: 'Free gravity zones only work with gravity on. Here they do nothing.', level: 'warn', cells: idle.slice(0, 50) });
    if (sharp.length) out.push({ text: sharp.length === 1 ? 'A ball sits on a spike or a gate: it pops every time it comes back.' : `${sharp.length} balls sit on spikes or gates: they pop every time they come back.`, level: 'warn', cells: sharp.slice(0, 50) });
    if (empty.length) out.push({ text: empty.length === 1 ? 'An item pad has no item, so it does nothing. Pick one in its settings.' : `${empty.length} item pads have no item, so they do nothing.`, level: 'warn', cells: empty.slice(0, 50) });
    /* tilt switches (shared/tiltSwitch.ts): sideways wind on gravity maps; Tilt maze's own tilt adds to theirs */
    const tilts = objs.filter((o) => o.kind === 'tilt').map(at);
    if (tilts.length && m.gravity) out.push({ text: 'On a gravity map a tilt switch pushes like wind. It does not turn gravity.', level: 'warn', cells: tilts.slice(0, 50) });
    if (tilts.length && def.tilt) out.push({ text: 'This map already tilts on its own (Tilt maze). A switch adds its push on top.', level: 'warn', cells: tilts.slice(0, 50) });
    if (tilts.length && (def.mode === 'knock' || (def.mode === 'mini' && def.mini === 'knockout'))) out.push({ text: 'A tilt switch on a Knockout platform rolls everyone toward an edge. Make sure that is the idea.', level: 'warn', cells: tilts.slice(0, 50) });
    if (lone.length) out.push({ text: lone.length === 1 ? 'A free portal has no pair. Place another portal right after it, or use Pair with in its settings.' : `${lone.length} free portals have no pair.`, level: 'warn', cells: lone.slice(0, 50) });
  }
  /* spike blocks and switches (shared/spikeBlocks.ts): blue and green with nothing to swap them, a switch with nothing to
     swap, a press switch nobody can hit, a second timer */
  {
    const spk = trapsOf(m)?.spk;
    if (spk) {
      const ix = trapsOf(m)!;
      const at = (c: { x: number; y: number }): P => [c.x, c.y];
      const colored = spk.blocks.filter((B) => B.col);
      const follow = colored.length + ix.lasers.filter((L) => L.mode === 'switch').length + ix.traps.filter((t) => t.mode === 'switch').length;
      const timers = spk.switches.filter((S) => S.kind === 'timer');
      if (colored.length && !spk.switches.length) out.push({ text: 'Blue and green spike blocks never swap. Add a switch or a timer switch.', level: 'warn', cells: colored.slice(0, 50).map(at) });
      if (spk.switches.length && !follow) out.push({ text: 'A switch with no blue or green spike blocks, lasers or spike traps does nothing.', level: 'warn', cells: spk.switches.slice(0, 50).map(at) });
      const press = spk.switches.filter((S) => S.kind === 'press');
      if (press.length && !m.gravity && !def.jump) out.push({ text: 'Press switches are hit by jumping into them. Turn on Jumping (Map tab), or use a floor switch.', level: 'warn', cells: press.slice(0, 50).map(at) });
      if (timers.length > 1) out.push({ text: 'Only the first timer switch keeps time. The others do nothing.', level: 'warn', cells: timers.slice(1, 50).map(at) });
    }
  }
  /* movable shapes and wall blocks (shared/movable.ts): at most MOVABLE_MAX; the rest stay walls */
  {
    const mv = movablesOf(def);
    if (mv.over) out.push({ text: `A map can have ${MOVABLE_MAX} movable shapes and blocks. ${mv.over} more ${mv.over === 1 ? 'is' : 'are'} set movable and stay${mv.over === 1 ? 's' : ''} a wall.`, level: 'warn', cells: [] });
  }
  /* contraptions (shared/contraptions.ts): the gravity-only kinds on a top-down map, motors wired to no button, a body
     over a flag or a spawn */
  if (def.contraptions?.length) {
    const cts = readContraptions(def);
    const cellOf = (c: { x: number; y: number }): P => [Math.floor(c.x), Math.floor(c.y)];
    const idle = m.gravity ? [] : cts.filter((c) => CT[c.kind].gravity);
    if (idle.length) out.push({ text: 'See-saws and rope bridges only work with gravity on. Here they just hang there.', level: 'warn', cells: idle.map(cellOf) });
    const unwired = cts.filter((c) => c.wire && m.grid[c.wire[1]]?.[c.wire[0]] !== 'x');
    if (unwired.length) out.push({ text: unwired.length === 1 ? 'A motor is wired to a tile that isn’t a button, so it never runs. Wire it again.' : `${unwired.length} motors are wired to tiles that aren’t buttons.`, level: 'warn', cells: unwired.map(cellOf) });
    const onBase = cts.filter((c) => c.kind !== 'bridge' && [...m.flags, ...(m.spawns[1] ?? []), ...(m.spawns[2] ?? [])].some((f) => nearBody(partsOf(bodyOf(c)), c.x, c.y, c.angle, f.cx, f.cy, 0.5)));
    if (onBase.length) out.push({ text: onBase.length === 1 ? 'A contraption covers a flag or a spawn where it starts.' : `${onBase.length} contraptions cover a flag or a spawn where they start.`, level: 'warn', cells: onBase.map(cellOf) });
  }
  /* ball pits (shared/pit.ts): the ground's only (the cap is validateMap's error, shown on the pit's cells) */
  const upPits = (def.layers ?? []).flatMap((L, i) => L.tiles.flatMap((r, y) => [...r].flatMap((c, x) => (c === PIT_TILE ? [mapCell(x, y, i + 1) as P] : []))));
  if (upPits.length) out.push({ text: 'Ball pits only fill on the ground layer. Up here they are plain floor.', level: 'warn', cells: upPits });
  if (badLoops.length) out.push({ text: badLoops.length === 1 ? 'A loop needs wall all along under it and no walls inside its square.' : `${badLoops.length} loops need wall all along under them and no walls inside their squares.`, level: 'warn', cells: badLoops });
  /* the new modes (shared/modes.ts) play no flags */
  if ((def.mode === 'infect' || def.mode === 'trails' || def.mode === 'hang' || def.mode === 'race') && m.flags.length) out.push({ text: `${def.mode === 'hang' ? 'Hangout' : def.mode === 'race' ? 'Race' : def.mode === 'infect' ? 'Infection' : 'Light trails'} has no flags: these do nothing here.`, level: 'warn', cells: cellsOf(m.flags) });
  /* Knockout (shared/knock.ts): flags do nothing; a spawn for each ball, none at the edge; a platform walled in can't
     be fallen off (the void's needs are validateMap's: knockNeeds) */
  if (def.mode === 'knock') {
    if (m.flags.length) out.push({ text: 'Knockout has no flags: these do nothing here.', level: 'warn', cells: cellsOf(m.flags) });
    const sp = [...(m.spawns[1] ?? []), ...(m.spawns[2] ?? [])];
    if (sp.length < 8) out.push({ text: `Knockout plays best with a spawn for each ball: 8 or more (this map has ${sp.length}).`, level: 'warn', cells: cellsOf(sp) });
    const edgy = sp.filter((f) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => knockVoid(m!, f.cx + dx, f.cy + dy)));
    if (edgy.length) out.push({ text: edgy.length === 1 ? 'A spawn is right at the edge: a bump at the start drops that ball.' : `${edgy.length} spawns are right at the edge: a bump at the start drops them.`, level: 'warn', cells: cellsOf(edgy) });
    let walled = 0;
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (isVoidChar(m.grid[y][x])) walled++;
    if (!walled) out.push({ text: 'There is no void: nobody can fall off. Leave empty space round the platform.', level: 'warn', cells: [] });
  }
  if (def.mode === 'nf' && m.flags.filter((f) => f.team === 0).length > 1) out.push({ text: 'There is more than one neutral flag. Every one plays: a carrier holds one at a time. Bots only go for the first.', level: 'warn', cells: cellsOf(m.flags.filter((f) => f.team === 0)) });
  if (def.mode === 'ctf') {
    for (const team of [1, 2] as const) {
      if (!m.spawns[team].length && m.flags.some((f) => f.team === team)) out.push({ text: `${team === 1 ? 'Red' : 'Blue'} has no spawn tiles, so players start on their flag.`, level: 'warn', cells: cellsOf(m.flags.filter((f) => f.team === team)) });
    }
    const flags = (t: number) => m!.flags.filter((f) => f.team === t).length;
    /* (what the room does with several: scripts/multiflag-test.ts) */
    if (flags(1) > 1 || flags(2) > 1) out.push({ text: 'A team has more than one flag. Every one plays: a carrier holds one at a time and scores on any of their flags at home. Bots only go for the first.', level: 'warn', cells: cellsOf(m.flags.filter((f) => f.team && flags(f.team) > 1)) });
  }
  /* the map's own powerups (shared/mapPowerups.ts): orbs set to give only kinds the map leaves out, and a pool Quick
     Play can't give */
  if (MAP_PU_ON && def.powerups) {
    const pool = mapPowerupPool(def);
    const orbs = m.features.filter((f) => f.type === 'powerup');
    const off = orbs.filter((f) => f.pick?.length && !f.pick.some((k) => pool.includes(k)));
    if (off.length) out.push({ text: off.length === 1 ? 'A powerup orb only gives powerups the map leaves out, so it gives any of the map’s.' : `${off.length} powerup orbs only give powerups the map leaves out, so they give any of the map’s.`, level: 'warn', cells: cellsOf(off) });
    if (orbs.length && pool.every((k) => CUSTOM_ONLY_POWERUPS.includes(k) || OPT_IN_POWERUPS.includes(k) || (!def.gravity && GRAVITY_POWERUPS.includes(k)))) out.push({ text: 'Public games give none of the map’s powerups, so they give the default ones.', level: 'warn', cells: [] });
  }
  return out;
}
