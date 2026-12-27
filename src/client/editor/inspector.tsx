/* The Pointer's inspector: what one picked tile or feature is, and its options (team, gate state, links, portal
   exit and rest, spawn spread), edited in place. Also the short hover labels. Every edit goes back to the editor as
   a whole new map, so undo, redo and editing together treat it like any other change. */
import { useEffect, useRef, useState } from 'react';
import { BUMPER_KICKS, CHAR_MAT, SIGN_MAX, CONVEYOR_DIR, CONVEYOR_SPEEDS, HOLE_PULLS, HOLE_RADII, HOLE_RADIUS, LEGEND, LINK_TARGETS, matOf, snapPreset, takesMat, tileTeamAt, type MapDef } from '../../shared/map';
import { PHYS, TICK_RATE, TIMING } from '../../shared/constants';
import { brush, exitsOf, paint, trackStartsAt, pairPortals, portalsInto, removePortalExit, same, setBeltTeam, setPortalTeam, setTileTeam, TEAM_TILE_CHARS, setExitWeight, setHoleK, setPieceK, setPortalExit, toggleLink, type P } from './ops';
import { IClose } from './icons';
import { FoldBtn } from './panelFold';
import { STICKY_GRIPS, STICKY_GRIP_NAMES } from '../../shared/stretch';
import { SPRING_CHAR, SPRING_KICKS, KICKER_CHAR, KICK_DIRS, LOWG_CHAR, LOWG_SHARES, MAGNET_CHAR, MAGNET_PULLS, PIECE, RAIL_CHAR, RAIL_DIRS, RAIL_DRAGS, kickerDir, pieceK, railOpts, setPieceOpt } from '../../shared/simData/pieces';
import { PuPick } from './puPick';
import { PU_ROTATE_SECS, PORTAL_ROUTE_MAX, type PortalRoute } from '../../shared/map';
import { TEAM_HEX } from '../../shared/fourTeams';
import { TRIM_SIDES, WALL_TRIMS, parseStyle, styleStr, trimStr, type TrimSides, type TrimSpec, type WallSide } from '../../shared/wallShapes';
import { isWallTile, setEdgeTrim } from './shapeOps';
import { WATER_DEPTHS, WATER_DEPTH_NAMES, WATER_TILE } from '../../shared/water';
import { SAND_COLORS, SAND_COLOR_NAMES, SAND_DEPTHS, SAND_DEPTH_NAMES, SAND_TILE, sandColorAt, sandDepthAt } from '../../shared/sand';
import { PIT_FILLS, PIT_FILL_NAMES, PIT_TILE, pitCap, pitFillAt, pitRimAt, pitWanted } from '../../shared/pit';
import { TRAP_KIND_OF, TrapFields, setTrapOpt, trapOptAt } from './trapEdit';
import { TRAP_TILE_CHARS, type TrapOpt } from '../../shared/traps';
import { FOUR_TEAM_MODES } from '../../shared/fourTeams';
import { TEAM_PORTALS, portalName } from '../../shared/teamPortalsLive';
import { WallQuickSelect, WallStyleBlock, type WallKind } from './wallSelect';
import { MAT_CHOICES, matLabel, matSummary, setMaterial, wallsOfMat, type MatChoice } from './matOps';
import { TurnedPieceSettings, turnedPiece } from './pieceDir';
import { CANNON_CHAR, FAN_CHAR } from '../../shared/simData/pieces';

/* the next map click finishes an edit: a portal's exit (paired or one way), a button for a gate or bomb, or a gate
   or bomb for a button */
type PickKind = 'pair' | 'oneway' | 'addexit' | 'button' | 'target';
export interface Picking { kind: PickKind; from: P }

type Zone = NonNullable<MapDef['spawnZones']>[number];
interface Element { p: P; ch: string; zone: Zone | null; name: string }

const SHORT: Record<string, string> = {
  g: 'Gate', k: 'Green gate', h: 'Red gate', j: 'Blue gate', ' ': 'Background',
  '>': 'Ramp, up right', '<': 'Ramp, up left', '^': 'Ramp, up', v: 'Ramp, down',
  F: 'Ramp ↗', A: 'Ramp ↖', X: 'Ramp ↘', Z: 'Ramp ↙',
};
const tileName = (ch: string) => SHORT[ch] ?? LEGEND[ch]?.name ?? 'Wall';
/* multi-layer maps: the name of the layer a cell is on (the editor sets it: a cell's layer number is the view's) */
let layerName: (l: number) => string = () => '';
export const setInspectorLayerNames = (f: (l: number) => string) => { layerName = f; };
const onLayer = (p: P) => ((p as unknown as { 2?: number })[2] ? ` · ${layerName((p as unknown as { 2: number })[2])}` : '');
const at = (p: P) => `${p[0]}, ${p[1]}${onLayer(p)}`;
const teamName = (t: number) => (t === 1 ? 'Red' : 'Blue');

function elementAt(def: MapDef, p: P): Element {
  const ch = def.tiles[p[1]]?.[p[0]] ?? '#';
  const zone = [...(def.spawnZones ?? [])].reverse().find((z) => z.x === p[0] && z.y === p[1]) ?? null;
  return { p, ch, zone, name: zone ? `${teamName(zone.team)} spawn area` : tileName(ch) };
}
/* Nothing to pick up: floor and background. Walls count as background for dragging (a drag there draws a box). */
export const isEmptyCell = (def: MapDef, p: P, forDrag = false) => {
  const e = elementAt(def, p);
  return !e.zone && def.signs?.[`${p[0]},${p[1]}`] === undefined && (e.ch === '.' || e.ch === ' ' || (forDrag && e.ch === '#'));
};

const buttonsFor = (def: MapDef, p: P) => (def.links ?? []).filter((l) => l.targets.some((t) => same(t, p))).map((l) => l.button);
const targetsOf = (def: MapDef, p: P) => (def.links ?? []).find((l) => same(l.button, p))?.targets ?? [];
/* where a portal sends you, as the game reads it: a one-way trip wins over a pair */
function portalExit(def: MapDef, p: P): { to: P; oneWay: boolean } | null {
  const ow = [...(def.oneWay ?? [])].reverse().find(([a]) => same(a, p));
  if (ow) return { to: ow[1], oneWay: true };
  const pr = (def.portals ?? []).find(([a, b]) => same(a, p) || same(b, p));
  return pr ? { to: same(pr[0], p) ? pr[1] : pr[0], oneWay: false } : null;
}
/* the cells tied to one element (its exit, buttons, targets), outlined while it's picked */
export function relatedCells(def: MapDef, p: P): P[] {
  const ch = def.tiles[p[1]]?.[p[0]];
  if (ch === 'p') {
    const many = exitsOf(def, p);
    if (many.length > 1) return many.map((x) => x.to);
    const e = portalExit(def, p);
    return e ? [e.to] : [];
  }
  if (ch === 'P') return portalsInto(def, p);
  if (ch === 'x') return targetsOf(def, p);
  if (ch && LINK_TARGETS.includes(ch)) return buttonsFor(def, p);
  return [];
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/* the hover label: what it is, and what it's tied to */
/* the hover label, with the sign's text when the tile has one */
export function describeCell(def: MapDef, p: P): string {
  const base = describeTile(def, p);
  const sign = def.signs?.[`${p[0]},${p[1]}`];
  return sign === undefined ? base : `${base} · Sign: ${sign.trim() ? `“${sign.length > 40 ? `${sign.slice(0, 39)}…` : sign}”` : 'empty'}`;
}
function describeTile(def: MapDef, p: P): string {
  const e = elementAt(def, p);
  if (e.zone) return `${e.name} · ${e.zone.r} tiles`;
  if (e.ch === 'P') {
    const from = portalsInto(def, p);
    return from.length ? `Portal exit (from ${from.map((q) => `${q[0]},${q[1]}`).join(' and ')})` : 'Portal exit, no portal leads here';
  }
  /* (a team portal by its team: "Red portal", shared/teamPortalsLive.ts) */
  const pn = portalName(TEAM_PORTALS.on ? tileTeamAt(def, p[0], p[1]) : 0);
  if (e.ch === 'p' && exitsOf(def, p).length > 1) return `${pn} → ${exitsOf(def, p).length} exits · one way`;
  if (e.ch === 'p') {
    const x = portalExit(def, p);
    return x ? `${pn} → ${x.to[0]},${x.to[1]}${onLayer(x.to)}${x.oneWay ? ' · one way' : ''}` : `${pn}, no exit`;
  }
  if ('gkhjUIJK'.includes(e.ch)) {
    const n = buttonsFor(def, p).length;
    return `${e.name} (${n ? `linked to ${plural(n, 'button')}` : 'no button'})`;
  }
  if (e.ch === 'd' || e.ch === 'D') {
    const n = buttonsFor(def, p).length;
    return `${e.name} (${n ? `linked to ${plural(n, 'button')}` : 'no button'})`;
  }
  if (e.ch === '@') {
    const n = buttonsFor(def, p).length;
    return n ? `Bomb (linked to ${plural(n, 'button')})` : 'Bomb';
  }
  /* the hazards pack: what it does, and its buttons */
  if (TRAP_KIND_OF[e.ch]) {
    const o = trapOptAt(def, p[0], p[1]);
    const n = buttonsFor(def, p).length;
    const mode = o.mode === 'timed' ? 'timed' : o.mode === 'wired' ? (n ? `wired to ${plural(n, 'button')}` : 'wired, no button') : o.mode === 'spin' ? 'spinning' : o.mode === 'triggered' ? 'set off by stepping on it' : o.mode === 'switch' ? `on the switch, ${o.col === 2 ? 'green' : 'blue'}` : '';
    const way = (e.ch === '¦' || e.ch === '¬') ? ` ${'→↘↓↙←↖↑↗'[o.dir ?? (e.ch === '¬' ? 2 : 0)]}` : '';
    return `${e.name}${way}${mode ? ` · ${mode}` : ''}${o.pop ? ' · pops' : ''}${o.track ? ' · on a track' : ''}`;
  }
  if (trackStartsAt(def, p) && e.ch !== 'x') return `${e.name} · a track starts here`;
  if (e.ch === 'x') {
    const n = targetsOf(def, p).length;
    return n ? `Button (${n} linked)` : 'Button, not linked';
  }
  if (e.ch === WATER_TILE) return `Water · ${WATER_DEPTH_NAMES[Math.max(0, WATER_DEPTHS.indexOf(pieceK(def, p[0], p[1], WATER_TILE) as (typeof WATER_DEPTHS)[number]))]}`;
  if (e.ch === SAND_TILE) return `Sand · ${SAND_DEPTH_NAMES[Math.max(0, SAND_DEPTHS.indexOf(sandDepthAt(def, p[0], p[1]) as (typeof SAND_DEPTHS)[number]))]} · ${SAND_COLOR_NAMES[sandColorAt(def, p[0], p[1])]}`;
  if (e.ch === PIT_TILE) return `Ball pit · ${PIT_FILL_NAMES[Math.max(0, PIT_FILLS.indexOf(pitFillAt(def, p[0], p[1]) as (typeof PIT_FILLS)[number]))]}`;
  return e.name;
}

/* the Pointer's map-pick buttons' tips */
const PICK_TIPS: Record<PickKind, string> = {
  pair: 'Pick on map: click the portal this one pairs with; each leads to the other',
  oneway: 'Pick on map: click where this portal sends balls, one way',
  addexit: 'Add exit: another place this portal may send balls; each trip picks one by weight',
  button: 'Link a button: click a button on the map; holding it works this',
  target: 'Link: click what this button works: a gate, bomb, button wall, laser, trap or track',
};
/* tiles that are one choice among a few: team colors, gate states, ramp and corner directions */
const CHOICES: { label: string; opts: [string, string][] }[] = [
  { label: 'Team', opts: [['R', 'Red'], ['B', 'Blue'], ['Y', 'Neutral']] },
  { label: 'Team', opts: [['r', 'Red'], ['b', 'Blue']] },
  { label: 'Team', opts: [['(', 'Red'], [')', 'Blue'], ['±', 'Neutral']] },
  { label: 'Team', opts: [['[', 'Red'], [']', 'Blue']] },
  { label: 'Team', opts: [['o', 'Any'], ['m', 'Red'], ['n', 'Blue']] },
  { label: 'Starts', opts: [['g', 'Off'], ['k', 'Green'], ['h', 'Red'], ['j', 'Blue']] },
  { label: 'Rises', opts: [['^', 'Up'], ['v', 'Down'], ['<', 'Left'], ['>', 'Right']] },
  { label: 'Rises', opts: [['A', '↖'], ['F', '↗'], ['Z', '↙'], ['X', '↘']] },
  { label: 'Corner', opts: [['7', '◤'], ['9', '◥'], ['1', '◣'], ['3', '◢']] },
  { label: 'Corner', opts: [['U', '◤'], ['I', '◥'], ['J', '◣'], ['K', '◢']] },
];
/* each choice row's hover tip, by its first option; `each`: the options differ in play, so each gets its own tip */
const CHOICE_TIPS: Record<string, { tip: string; each?: boolean }> = {
  R: { tip: 'Team: whose flag it is. Neutral is the one flag both teams race for.', each: true },
  r: { tip: 'Team: which team starts and comes back here' },
  '(': { tip: 'Team: which team goes faster on it. Neutral: every team.' },
  '[': { tip: 'Team: whose end zone it is, where the flag, ball or egg is scored, by mode' },
  o: { tip: 'Team: who can use this boost. Any: every ball; Red or Blue: only that team.' },
  g: { tip: 'Starts: what the gate does until a button is held', each: true },
  '^': { tip: 'Rises: which way the ramp goes up. Roll off its high end fast and you fly.' },
  A: { tip: 'Rises: which corner of the ramp is high. Roll off it fast and you fly.' },
  '7': { tip: 'Corner: which corner of the tile is wall' },
  U: { tip: 'Corner: which corner of the tile the gate fills' },
};
const GATE_START: Record<string, string> = {
  g: 'Off: open to everyone until a button is held, then it pops the other team',
  k: 'Green: pops everyone until a button is held, then lets the pressing team through',
  h: 'Red: lets red through and pops blue, until a button is held',
  j: 'Blue: lets blue through and pops red, until a button is held',
};
/* what each wall material does in play (MatPicker) */
const MAT_TIP: Record<string, string> = {
  plain: 'Plain: a normal wall; you bounce off it a little',
  rubber: 'Rubber: bounces you back with most of your speed',
  cushion: 'Cushion: stops you dead, no bounce',
  sticky: 'Sticky: holds on to you until you pull away; on gravity maps you cling to it',
  slick: 'Slick: holds on lightly; you slide along it and it lets go sooner',
  metal: 'Metal: hard and dead, a clank and hardly any bounce',
  bouncy: 'Bouncy: pushes back harder than you hit it. How hard: Bounce on the Map tab',
};

/* A wall cell's trims (looks only): the wall's own (with width and colour), and each side its own or none */
function EdgeTrims({ def, p, ch, onChange }: { def: MapDef; p: P; ch: string; onChange: (next: MapDef, group?: string) => void }) {
  const st = parseStyle(def.wallStyle?.[`${p[0]},${p[1]}`]);
  const sides: [WallSide, string][] = [['n', 'Top'], ['e', 'Right'], ['s', 'Bottom'], ['w', 'Left'], ...('7913'.includes(ch) ? [['d', 'Slope'] as [WallSide, string]] : [])];
  const own = st.spec;
  const def0 = own ? WALL_TRIMS.find((t) => t.id === own.id) : undefined;
  const setOwn = (t: TrimSpec | undefined) => {
    const v = styleStr(st.tex, trimStr(t), st.edges);
    const rec = { ...(def.wallStyle ?? {}) };
    if (v) rec[`${p[0]},${p[1]}`] = v; else delete rec[`${p[0]},${p[1]}`];
    onChange({ ...def, wallStyle: Object.keys(rec).length ? rec : undefined }, `trim-${p[0]},${p[1]}`);
  };
  return (
    <>
      <Row label="Trim" tip="Trim: a border drawn along the wall's edges. Looks only.">
        <select className="tbe-insp-select" value={own?.id ?? 'none'} aria-label="Wall trim" onChange={(e) => setOwn(e.target.value === 'none' ? undefined : { ...(own ?? {}), id: e.target.value as TrimSpec['id'] })}>
          <option value="none">No trim</option>
          {WALL_TRIMS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </Row>
      {own && def0 && (
        <Row label="Trim look" tip="Trim look: its width in tiles and its colour. Team uses the team's colour.">
          <span className="tbe-insp-trimlook">
            <input type="number" step={0.02} min={0.02} max={0.6} value={own.w ?? def0.w} aria-label="Trim width (tiles)" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => { const w = Number(e.target.value); if (w >= 0.02 && w <= 0.6) setOwn({ ...own, w }); }} />
            <input type="color" value={own.c && own.c !== 't' ? own.c : def0.c || '#ffffff'} aria-label="Trim colour" onChange={(e) => setOwn({ ...own, c: e.target.value })} />
            <label className="small"><input type="checkbox" checked={own.c === 't'} onChange={(e) => setOwn({ ...own, c: e.target.checked ? 't' : undefined })} /> Team</label>
          </span>
        </Row>
      )}
      {own && (
        <Row label="Which edges" tip="Which edges: where the trim is drawn">
          <select className="tbe-insp-select" value={own.on ?? 'all'} aria-label="Which edges" onChange={(e) => setOwn({ ...own, on: e.target.value === 'all' ? undefined : (e.target.value as TrimSides) })}>
            {TRIM_SIDES.filter(([k]) => k !== 'o' && k !== 'i').map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Row>
      )}
      <Row label="Sides" tip="Sides: each side's own trim, none, or the same as the wall's">
        <span className="tbe-insp-sides">
          {sides.map(([sd, name]) => {
            const v = st.edges?.[sd];
            return (
              <label key={sd} className="small" data-tip={`${name} side: its own trim, none, or the same as the wall's`}>
                <span>{name}</span>
                <select value={v === undefined ? 'same' : v === null ? 'none' : v.id} aria-label={`${name} side trim`} data-side={sd} onChange={(e) => {
                  const x = e.target.value;
                  onChange(setEdgeTrim(def, p, sd, x === 'same' ? undefined : x === 'none' ? null : { id: x as TrimSpec['id'], ...(own?.w !== undefined ? { w: own.w } : {}), ...(own?.c ? { c: own.c } : {}) }));
                }}>
                  <option value="same">As the wall</option>
                  <option value="none">None</option>
                  {WALL_TRIMS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
            );
          })}
        </span>
      </Row>
    </>
  );
}

export function Inspector(props: {
  def: MapDef;
  at: P;
  icon: React.ReactNode;
  /* in the side panel rather than floating over the canvas */
  docked?: boolean;
  picking: Picking | null;
  /* group: changes in one group undo together (typing a sign) */
  onChange(next: MapDef, group?: string): void;
  onPick(p: Picking | null): void;
  onSelect(p: P): void;
  onClose(): void;
  /* a line under the header from the editor (a stair with nowhere to go, and its fix) */
  note?: React.ReactNode;
  /* the hazards pack: pick a track on the map for this hazard, or draw a new one (trackTool.tsx); `apply` puts the
     track's id on the map the editor has when it's done */
  onTrack?(mode: 'pick' | 'draw', apply: (d: MapDef, id: string) => MapDef): void;
  /* quick selections from a picked wall: outer, inner or all walls, or all like this (wallSelect.tsx) */
  onSelectWalls?(kind: WallKind): void;
  onSelectLike?(): void;
}) {
  const { def, picking, onChange, onPick, onSelect } = props;
  const p = props.at;
  const e = elementAt(def, p);
  const { ch, zone } = e;
  const exit = ch === 'p' ? portalExit(def, p) : null;
  /* several one-way exits, each with its weight */
  const exits = ch === 'p' ? exitsOf(def, p) : [];
  const total = exits.reduce((s, x) => s + x.w, 0) || 1;
  /* how a portal with several exits picks one (MapDef.portalRoute; none: by weight). Ground only */
  const route = ch === 'p' && !def.layers ? def.portalRoute?.[`${p[0]},${p[1]}`] : undefined;
  const setRoute = (v: PortalRoute | null) => {
    const r = { ...(def.portalRoute ?? {}) };
    if (v) r[`${p[0]},${p[1]}`] = v;
    else delete r[`${p[0]},${p[1]}`];
    onChange({ ...def, portalRoute: Object.keys(r).length ? r : undefined });
  };
  const [oneWay, setOneWay] = useState(!!exit?.oneWay);
  /* a tap that opened the card is followed by a click where the finger was: ignore clicks for a moment */
  const [live, setLive] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLive(true), 350);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => setOneWay(!!exit?.oneWay), [exit?.oneWay, p[0], p[1]]);
  /* a corner turned keeps its material */
  const setTile = (c: string) => onChange(paint(def, [p], c, 'none', (takesMat(c) ? matOf(def, ch, p[0], p[1]) : undefined) ?? 'plain'));
  const pickingHere = picking && same(picking.from, p) ? picking.kind : null;
  const pickBtn = (kind: PickKind, label: string) => (
    <button className={`btn sm${pickingHere === kind ? ' on' : ' ghost'}`} data-tip={pickingHere === kind ? 'Click the map to choose, or here to cancel' : PICK_TIPS[kind]} onClick={() => onPick(pickingHere === kind ? null : { kind, from: p })}>
      {pickingHere === kind ? 'Click the map' : label}
    </button>
  );
  const linkRow = (q: P, unlink: () => void) => (
    <li key={at(q)}>
      <button className="tbe-insp-go" data-tip="Go to it: picks it on the map" onClick={() => onSelect(q)}>{!LINK_TARGETS.includes(def.tiles[q[1]]?.[q[0]] ?? '#') && trackStartsAt(def, q) ? 'Track' : tileName(def.tiles[q[1]]?.[q[0]] ?? '#')} <span className="muted">{at(q)}</span></button>
      <button className="tbe-insp-x" aria-label="Unlink" data-tip="Unlink: removes this link" onClick={unlink}><IClose size={14} /></button>
    </li>
  );
  const choice = CHOICES.find((c) => c.opts.some(([o]) => o === ch));
  const zoneSet = (z: Partial<Zone>) => onChange({ ...def, spawnZones: (def.spawnZones ?? []).map((q) => (q === zone ? { ...q, ...z } : q)) });
  const restKey = `${p[0]},${p[1]}`;
  const rest = def.portalRest?.[restKey];
  /* spawn tiles: their own radius and weight */
  const spawnOpt = def.spawnOpts?.[restKey] ?? {};
  const setSpawnOpt = (o: { r?: number; w?: number }) => {
    const next = { ...spawnOpt, ...o };
    if (next.r === undefined) delete next.r;
    if (next.w === undefined) delete next.w;
    const all = { ...(def.spawnOpts ?? {}) };
    if (Object.keys(next).length) all[restKey] = next;
    else delete all[restKey];
    onChange({ ...def, spawnOpts: Object.keys(all).length ? all : undefined });
  };
  /* buttons: how long one stays pressed after the last ball leaves (MapDef.buttonHold), seconds or below 0 for good */
  const bHold = def.buttonHold?.[restKey];
  const setHold = (v: number | null) => {
    const all = { ...(def.buttonHold ?? {}) };
    if (v === null) delete all[restKey];
    else all[restKey] = v;
    onChange({ ...def, buttonHold: Object.keys(all).length ? all : undefined });
  };
  /* boosts, bombs and powerups: their own timer (MapDef.tileRest), seconds or -1 for once per game */
  const timed = ch === 'o' || ch === 'm' || ch === 'n' || ch === '@' || ch === '%';
  const tRest = def.tileRest?.[restKey];
  const tDefault = ch === '@' ? TIMING.bombCooldown : ch === '%' ? TIMING.powerupRespawn : TIMING.boostCooldown;
  const setTileRest = (v: number | null) => {
    const tr = { ...(def.tileRest ?? {}) };
    if (v === null) delete tr[restKey];
    else tr[restKey] = v;
    onChange({ ...def, tileRest: Object.keys(tr).length ? tr : undefined });
  };
  /* powerup orbs: what this one gives (MapDef.puPick); none set uses the map's (puPickAll), else any */
  const setPick = (v: string[] | undefined) => {
    const all = { ...(def.puPick ?? {}) };
    if (v?.length) all[restKey] = v;
    else delete all[restKey];
    onChange({ ...def, puPick: Object.keys(all).length ? all : undefined });
  };
  /* rotating orbs (MapDef.puRotate): turns to its next powerup every N seconds; null stops it */
  const setRotate = (v: number | null) => {
    const all = { ...(def.puRotate ?? {}) };
    if (v) all[restKey] = v;
    else delete all[restKey];
    onChange({ ...def, puRotate: Object.keys(all).length ? all : undefined });
  };
  const isPortalAt = (q: P) => def.tiles[q[1]]?.[q[0]] === 'p';
  /* a sign: a note on this tile that a ball rolling over it shows (MapDef.signs) */
  const sign = def.signs?.[restKey];
  /* a new (empty) sign: straight to typing, once the click that made it is done */
  const signBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (sign !== '') return;
    const t = setTimeout(() => signBox.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [restKey, sign === '']); // eslint-disable-line react-hooks/exhaustive-deps
  const setSign = (t: string | null) => {
    const all = { ...(def.signs ?? {}) };
    if (t === null) delete all[restKey];
    else all[restKey] = t.replace(/[\r\n]+/g, ' ').slice(0, SIGN_MAX);
    onChange({ ...def, signs: Object.keys(all).length ? all : undefined }, t === null ? undefined : `sign-${restKey}`);
  };

  return (
    <div className={`tbe-insp${props.docked ? ' docked' : ''}`} data-testid="inspector" style={live ? undefined : { pointerEvents: 'none' }} onPointerDown={(ev) => ev.stopPropagation()}>
      <div className="tbe-insp-head">
        {props.icon}
        <div>
          <b>{e.name}</b>
          <span className="muted small">{at(p)}{zone && ch !== '.' ? ` · on ${tileName(ch)}` : ''}</span>
        </div>
        <FoldBtn className="in-head" />
        <button className="tbe-insp-x" aria-label="Deselect" data-tip="Deselect: lets go of the picked tile · Esc" onClick={props.onClose}><IClose size={16} /></button>
      </div>
      {props.note}

      {zone ? (
        <>
          <Row label="Team" tip="Team: which team comes back in this spawn area">
            <Seg value={String(zone.team)} opts={[['1', 'Red'], ['2', 'Blue']]} onPick={(v) => zoneSet({ team: Number(v) as 1 | 2 })} />
          </Row>
          <Row label="Spread" tip="Spread: the team comes back anywhere clear within this many tiles">
            <NumField value={zone.r} min={0} max={20} step={0.5} suffix="tiles" onSet={(v) => zoneSet({ r: v ?? PHYS.spawnSpread })} />
          </Row>
        </>
      ) : choice ? (
        <Row label={choice.label} tip={CHOICE_TIPS[choice.opts[0][0]]?.tip}>
          <Seg value={ch} opts={choice.opts} onPick={setTile} tips={CHOICE_TIPS[choice.opts[0][0]]?.each ? Object.fromEntries(choice.opts.map(([c, l]) => [c, GATE_START[c] ?? `${l}: ${LEGEND[c]?.tip ?? ''}`])) : undefined} />
        </Row>
      ) : null}

      {/* walls and the four wall corners (MapDef.wallMat); five choices, so a row of their own that wraps */}
      {!zone && (takesMat(ch) || CHAR_MAT[ch]) && <MatPicker def={def} cells={[p]} onChange={onChange} />}
      {!zone && isWallTile(ch) && <EdgeTrims def={def} p={p} ch={ch} onChange={onChange} />}
      {!zone && isWallTile(ch) && props.onSelectWalls && <WallQuickSelect def={def} onSelect={props.onSelectWalls} onLike={props.onSelectLike} />}

      {!zone && (ch === 'r' || ch === 'b') && (
        <>
          {/* this spawn's radius and weight (MapDef.spawnOpts); empty uses the map's (spawnAll) or the game's */}
          <Row label="Radius" tip="Radius: how far from this spawn tile a ball can appear (0: on the tile). Empty uses the map's.">
            <NumField
              value={typeof spawnOpt.r === 'number' ? spawnOpt.r : null} placeholder={String(def.spawnAll?.r ?? PHYS.spawnSpread)} min={0} max={30} step={0.5} suffix="tiles"
              onSet={(v) => setSpawnOpt({ r: v ?? undefined })}
            />
          </Row>
          <Row label="Weight" tip="Weight: how often this spawn is picked against the team's others (1: as often, 2: twice as often)">
            <NumField value={typeof spawnOpt.w === 'number' ? spawnOpt.w : null} placeholder={String(def.spawnAll?.w ?? 1)} min={0} max={100} step={0.5} onSet={(v) => setSpawnOpt({ w: v ?? undefined })} />
          </Row>
        </>
      )}

      {!zone && <PieceSettings def={def} cells={[p]} onChange={onChange} />}

      {/* the hazards pack (shared/traps.ts): MapDef.traps for this tile */}
      {!zone && TRAP_KIND_OF[ch] && (
        <TrapFields
          kind={TRAP_KIND_OF[ch]} o={trapOptAt(def, p[0], p[1])} tile={ch} gravity={!!def.gravity} teams4={FOUR_TEAM_MODES.includes(def.mode)}
          tracks={(def.tracks ?? []).filter((t) => !t.layer)}
          onSet={(patch: Partial<TrapOpt>) => onChange(setTrapOpt(def, [p], patch), `trap-${restKey}-${Object.keys(patch).join('')}`)}
          onTrack={props.onTrack && ((mode) => props.onTrack!(mode, (d, id) => (d.tiles[p[1]]?.[p[0]] === ch ? setTrapOpt(d, [p], { track: id }) : d)))}
        />
      )}

      {timed && (
        <>
          <Row label="Comes back" tip={`Comes back: seconds before this ${ch === '@' ? 'bomb' : ch === '%' ? 'powerup' : 'boost'} is back after it's used. Empty: ${tDefault / TICK_RATE} s.`}>
            <NumField
              value={typeof tRest === 'number' && tRest >= 0 ? tRest : null} placeholder={String(tDefault / TICK_RATE)} min={0} max={600} suffix="s"
              onSet={(v) => setTileRest(v)}
            />
          </Row>
          <label className="tbe-insp-check" data-tip="Once per game: once it's used, it never comes back this game">
            <input type="checkbox" checked={tRest === -1} onChange={(ev) => setTileRest(ev.target.checked ? -1 : null)} />
            Once per game
          </label>
          {ch === '%' && (
            <div className="tbe-insp-block">
              <h4>Gives</h4>
              <PuPick value={def.puPick?.[restKey] ?? def.puPickAll} onSet={setPick} gravity={!!def.gravity} />
              <Row label="Rotates" tip="Rotates: the orb turns to its next powerup every few seconds, off the game clock">
                <select className="tbe-insp-select" aria-label="Rotates" value={String(def.puRotate?.[restKey] ?? 0)} onChange={(e) => setRotate(Number(e.target.value) || null)}>
                  <option value="0">Off</option>
                  {PU_ROTATE_SECS.map((v) => <option key={v} value={v}>Every {v} s</option>)}
                </select>
              </Row>
            </div>
          )}
        </>
      )}

      {ch === 'x' && (
        <>
          <Row label="Stays pressed" tip="Stays pressed: seconds this button stays down after the last ball leaves it (0: lets go at once)">
            <NumField value={typeof bHold === 'number' && bHold >= 0 ? bHold : null} placeholder={String(def.buttonHoldAll !== undefined && def.buttonHoldAll >= 0 ? def.buttonHoldAll : 0)} min={0} max={600} step={0.5} suffix="s" onSet={(v) => setHold(v)} />
          </Row>
          <label className="tbe-insp-check" data-tip="For good once pressed: once pressed, it stays down for the rest of the game">
            <input type="checkbox" checked={typeof bHold === 'number' && bHold < 0} onChange={(ev) => setHold(ev.target.checked ? -1 : null)} />
            For good once pressed
          </label>
        </>
      )}
      {'gkhjUIJK'.includes(ch) && (
        <Row label="Pressed">
          <span className="tbe-insp-val">Presser's team color</span>
        </Row>
      )}

      {/* what it's linked to: buttons, gates, portals */}
      {LINK_TARGETS.includes(ch) && (
        <div className="tbe-insp-block">
          <h4>Buttons</h4>
          {buttonsFor(def, p).length > 0 && <ul className="tbe-insp-list">{buttonsFor(def, p).map((b) => linkRow(b, () => onChange(toggleLink(def, b, p))))}</ul>}
          {pickBtn('button', 'Link a button')}
        </div>
      )}

      {ch === 'x' && (
        <div className="tbe-insp-block">
          <h4>Controls</h4>
          {targetsOf(def, p).length > 0 && <ul className="tbe-insp-list">{targetsOf(def, p).map((t) => linkRow(t, () => onChange(toggleLink(def, p, t))))}</ul>}
          {pickBtn('target', 'Link a gate, bomb, wall, laser, trap, spike block or track')}
        </div>
      )}

      {ch === 'p' && (
        <>
          {exits.length < 2 && (
            <Row label="Goes to" tip="Goes to: the tile this portal sends balls to, x then y">
              <XYField value={exit?.to ?? null} onSet={goTo} />
            </Row>
          )}
          <div className="tbe-insp-btns">
            {exits.length < 2 && pickBtn(oneWay ? 'oneway' : 'pair', 'Pick on map')}
            {oneWay && exit && !(route && exits.length >= PORTAL_ROUTE_MAX) && pickBtn('addexit', 'Add exit')}
            {exit && <button className="btn sm ghost" data-tip="Clear: removes this portal's exit" onClick={() => onChange(setPortalExit(def, p, null, false))}>Clear</button>}
          </div>
          {exits.length > 1 && !def.layers && (
            <div className="tbe-insp-block" data-testid="portal-picks" data-tip="Picks: how a trip chooses its exit">
              <h4>Picks</h4>
              <Seg wide value={route ?? 'random'} opts={ROUTE_WORDS.map(([v, w]) => [v ?? 'random', w])} tips={Object.fromEntries(ROUTE_WORDS.map(([v, , t]) => [v ?? 'random', t]))} onPick={(v) => setRoute(v === 'random' ? null : (v as PortalRoute))} />
            </div>
          )}
          {exits.length > 1 && (
            <div className="tbe-insp-block">
              <h4>Exits</h4>
              <ul className="tbe-insp-list">
                {exits.map((x, k) => (
                  <li key={at(x.to)} data-tip={route ? undefined : 'Weight: how often this exit is picked; its share shows beside it'}>
                    <button className="tbe-insp-go" data-tip="Go to it: picks this exit on the map" onClick={() => onSelect(x.to)}>{tileName(((x.to as unknown as { 2?: number })[2] ? def.layers?.[(x.to as unknown as { 2: number })[2] - 1]?.tiles : def.tiles)?.[x.to[1]]?.[x.to[0]] ?? '#')} <span className="muted">{at(x.to)}</span></button>
                    {route === 'team' ? (
                      <span className="tbe-insp-route" data-tip="The teams that take this exit">{[1, 2, 3, 4].filter((t) => (t - 1) % exits.length === k).map((t) => <i key={t} style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 5, marginLeft: 3, background: TEAM_HEX[t] }} />)}</span>
                    ) : route ? (
                      <span className="tbe-insp-route muted">{k + 1}</span>
                    ) : (
                      <NumField value={x.w} min={0.1} max={1000} step={1} suffix={`${Math.round((x.w / total) * 100)}%`} onSet={(v) => onChange(setExitWeight(def, p, x.to, v ?? 1))} />
                    )}
                    <button className="tbe-insp-x" aria-label="Unlink" data-tip="Unlink: removes this exit" onClick={() => onChange(removePortalExit(def, p, x.to))}><IClose size={14} /></button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <label className="tbe-insp-check" data-tip="One way: the portal sends balls to its exit but not back. Off: the two portals lead to each other.">
            <input
              type="checkbox" checked={oneWay} disabled={!!exit && exit.oneWay && !isPortalAt(exit.to)}
              onChange={(ev) => {
                const on = ev.target.checked;
                setOneWay(on);
                if (pickingHere) onPick({ kind: on ? 'oneway' : 'pair', from: p });
                if (!exit) return;
                onChange(on ? setPortalExit(def, p, exit.to, true) : pairPortals(def, p, exit.to));
              }}
            />
            One way
          </label>
          <Row label="Rest" tip="Rest: seconds the portal waits after use before it works again. Empty uses the map's.">
            <NumField
              value={typeof rest === 'number' ? rest : null} placeholder={String(TIMING.portalCooldown / TICK_RATE)} min={0} max={600} suffix="s"
              onSet={(v) => {
                const pr = { ...(def.portalRest ?? {}) };
                if (v === null) delete pr[restKey];
                else pr[restKey] = v;
                onChange({ ...def, portalRest: pr });
              }}
            />
          </Row>
        </>
      )}
      {ch === 'P' && (
        <div className="tbe-insp-block">
          <h4>Exit for</h4>
          {portalsInto(def, p).length > 0
            ? <ul className="tbe-insp-list">{portalsInto(def, p).map((q) => linkRow(q, () => onChange(removePortalExit(def, q, p))))}</ul>
            : <span className="muted small">No portal leads here.</span>}
        </div>
      )}

      {/* last: a sign's text, which any tile can carry */}
      {sign !== undefined && (
        <div className="tbe-insp-block">
          <h4>Sign</h4>
          <textarea
            ref={signBox} className="tbe-insp-sign" data-testid="sign-text" data-tip={`Sign: what a ball rolling over this tile reads, up to ${SIGN_MAX} letters`} rows={3} maxLength={SIGN_MAX} value={sign}
            placeholder="What it says" onChange={(ev) => setSign(ev.target.value)}
          />
          <div className="tbe-insp-btns">
            <span className="muted small">{sign.length}/{SIGN_MAX}</span>
            <button className="btn sm ghost" data-tip="Remove sign: takes the sign off this tile" onClick={() => setSign(null)}>Remove sign</button>
          </div>
        </div>
      )}

    </div>
  );

  function goTo(q: P) {
    const { w, h } = { w: Math.max(...def.tiles.map((r) => r.length)), h: def.tiles.length };
    const to: P = [Math.max(0, Math.min(w - 1, Math.round(q[0]))), Math.max(0, Math.min(h - 1, Math.round(q[1])))];
    if (same(to, p)) return;
    /* only a portal can be paired; anywhere else is a one-way trip */
    const ow = oneWay || !isPortalAt(to);
    setOneWay(ow);
    onChange(setPortalExit(def, p, to, ow));
  }
}

/* Tiles with something to set in the inspector: after you paint one, its settings show right away. */
export const hasSettings = (ch: string | undefined) => !!ch && (turnedPiece(ch) || !!CONVEYOR_DIR[ch] || 'OGwpPxomn@%rb'.includes(ch) || TRAP_TILE_CHARS.includes(ch) || LINK_TARGETS.includes(ch) || GRAVITY_SET.includes(ch) || ch === WATER_TILE || ch === SAND_TILE || ch === PIT_TILE || ch === '&' || ch === '$');
/* the gravity pieces with a setting (pieces.ts): a low-gravity zone, a rail, a kicker, a magnet wall */
const GRAVITY_SET = LOWG_CHAR + RAIL_CHAR + KICKER_CHAR + MAGNET_CHAR + SPRING_CHAR;
/* Pieces whose settings can be set on many at once (a whole belt): conveyors, bumpers and holes. */
export const groupSettable = (ch: string | undefined) => !!ch && (ch === FAN_CHAR || ch === SPRING_CHAR || ch === CANNON_CHAR || !!CONVEYOR_DIR[ch] || ch === 'O' || ch === 'G' || ch === 'w' || ch === LOWG_CHAR || ch === MAGNET_CHAR || ch === RAIL_CHAR || ch === WATER_TILE || ch === SAND_TILE || ch === PIT_TILE || ch === '&' || ch === '$');

/* the game's presets (shared/map.ts) with their names */
const named = (list: readonly number[], names: string[]): [number, string][] => list.map((v, i) => [v, names[i]]);
const SPEED_OPTS = named(CONVEYOR_SPEEDS, ['Slow', 'Normal', 'Fast', 'Very fast']);
/* a team conveyor (MapDef.tileTeam): only that team rides it */
const BELT_TEAM_OPTS: [number, string][] = [[0, 'All'], [1, 'Red'], [2, 'Blue'], [3, 'Green'], [4, 'Gold']];
/* a team portal (MapDef.tileTeam, shared/teamPortalsLive.ts): red and blue, green and gold only on 4-team maps */
const PORTAL_TEAM_OPTS: [number, string][] = [[1, 'Red'], [2, 'Blue'], [3, 'Green'], [4, 'Gold'], [0, 'Neutral']];
const KICK_OPTS = named(BUMPER_KICKS, ['Soft', 'Normal', 'Strong', 'Huge']);
const PULL_OPTS = named(HOLE_PULLS, ['Weak', 'Normal', 'Strong', 'Huge']);
const LOWG_OPTS = named(LOWG_SHARES, LOWG_SHARES.map((k) => `${Math.round(k * 100)}%`));
const RAIL_DRAG_OPTS = named(RAIL_DRAGS, ['None', 'Low', 'Some', 'High']);
const RAIL_WAY_OPTS = named(RAIL_DIRS, ['Flat', 'Down ↘', 'Up ↗']);
const RAIL_LENS = [1, 2, 4, 6, 8, 12, 16];
const KICK_WAY_OPTS = named(KICK_DIRS, ['↗', '↖', '↘', '↙']);
const MAGNET_OPTS = named(MAGNET_PULLS, ['Weak', 'Normal', 'Strong', 'Huge']);
const SPRING_OPTS = named(SPRING_KICKS, ['Soft', 'Normal', 'Strong', 'Huge']);
const DEPTH_OPTS = named(WATER_DEPTHS, [...WATER_DEPTH_NAMES]);
const SAND_DEPTH_OPTS = named(SAND_DEPTHS, [...SAND_DEPTH_NAMES]);
const SAND_COLOR_OPTS = named(SAND_COLORS, [...SAND_COLOR_NAMES]);
const PIT_FILL_OPTS = named(PIT_FILLS, [...PIT_FILL_NAMES]);
/* a sticky tile's grip on a top-down map (shared/stretch.ts) */
const GRIP_OPTS = named(STICKY_GRIPS, [...STICKY_GRIP_NAMES]);
const gripOf = (def: MapDef, q: P) => {
  const k = def.pieceOpts?.[`${q[0]},${q[1]}`]?.k;
  return typeof k === 'number' ? STICKY_GRIPS.reduce((b, x) => (Math.abs(x - k) < Math.abs(b - k) ? x : b), STICKY_GRIPS[0] as number) : 1;
};

/* One value shared by every cell, or null when they differ */
const common = (vals: number[]) => (vals.length && vals.every((v) => v === vals[0]) ? vals[0] : null);

/* A conveyor's speed, a bumper's kick, a hole's strength and reach: for one piece or every one among `cells`. */
function PieceSettings({ def, cells, onChange }: { def: MapDef; cells: P[]; onChange(next: MapDef): void }) {
  const chs = cells.map((c) => def.tiles[c[1]]?.[c[0]]);
  const of = (test: (c: string | undefined) => boolean) => cells.filter((_, i) => test(chs[i]));
  const belts = of((c) => !!c && !!CONVEYOR_DIR[c]), bumpers = of((c) => c === 'O'), holes = of((c) => c === 'G' || c === 'w');
  const lows = of((c) => c === LOWG_CHAR), rails = of((c) => c === RAIL_CHAR), kickers = of((c) => c === KICKER_CHAR), mags = of((c) => c === MAGNET_CHAR), springs = of((c) => c === SPRING_CHAR);
  const waters = of((c) => c === WATER_TILE);
  const sands = of((c) => c === SAND_TILE), pits = of((c) => c === PIT_TILE);
  const stickies = of((c) => c === '&' || c === '$');
  const k = (q: P) => `${q[0]},${q[1]}`;
  const speed = common(belts.map((q) => snapPreset(CONVEYOR_SPEEDS, def.conveyorSpeed?.[k(q)] ?? 1)));
  const beltTeam = common(belts.map((q) => tileTeamAt(def, q[0], q[1])));
  /* team tiles: red's, blue's, or (4-team games) green's and gold's */
  const teamTiles = of((c) => !!c && TEAM_TILE_CHARS.includes(c));
  const tileTeam = common(teamTiles.map((q) => tileTeamAt(def, q[0], q[1]) || ('rm(['.includes(def.tiles[q[1]][q[0]]) ? 1 : 2)));
  const portals = TEAM_PORTALS.on ? of((c) => c === 'p') : [];
  const portalTeam = common(portals.map((q) => tileTeamAt(def, q[0], q[1])));
  const portalOpts = PORTAL_TEAM_OPTS.filter(([v]) => v < 3 || FOUR_TEAM_MODES.includes(def.mode) || portals.some((q) => tileTeamAt(def, q[0], q[1]) === v));
  const kick = common(bumpers.map((q) => snapPreset(BUMPER_KICKS, def.bumperKick?.[k(q)] ?? 1)));
  const pull = common(holes.map((q) => def.holes?.[k(q)]?.k ?? 1));
  const reach = common(holes.map((q) => snapPreset(HOLE_RADII, def.holes?.[k(q)]?.r ?? HOLE_RADIUS)));
  const str = (v: number | null) => (v === null ? '' : String(v));
  const opts = (list: [number, string][]): [string, string][] => list.map(([v, l]) => [String(v), l]);
  /* the gravity pieces' settings (MapDef.pieceOpts), the default left unsaved */
  const share = common(lows.map((q) => pieceK(def, q[0], q[1], LOWG_CHAR)));
  const drag = common(rails.map((q) => pieceK(def, q[0], q[1], RAIL_CHAR)));
  const rway = common(rails.map((q) => railOpts(def, q[0], q[1]).dir)), rlen = common(rails.map((q) => railOpts(def, q[0], q[1]).len));
  const kway = common(kickers.map((q) => kickerDir(def, q[0], q[1])));
  const mpull = common(mags.map((q) => pieceK(def, q[0], q[1], MAGNET_CHAR)));
  const bounce = common(springs.map((q) => pieceK(def, q[0], q[1], SPRING_CHAR)));
  const depth = common(waters.map((q) => pieceK(def, q[0], q[1], WATER_TILE)));
  const sdepth = common(sands.map((q) => sandDepthAt(def, q[0], q[1]))), scol = common(sands.map((q) => sandColorAt(def, q[0], q[1])));
  const fill = common(pits.map((q) => pitFillAt(def, q[0], q[1])));
  const pitN = pits.length ? pitWanted(def) : 0;
  const setK = (cells: P[], v: number, dflt: number) => onChange(setPieceOpt(def, cells, { k: v === dflt ? undefined : v }));
  const grip = common(stickies.map((q) => gripOf(def, q)));
  return (
    <>
      <TurnedPieceSettings def={def} cells={cells} onChange={onChange} />
      {stickies.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-sticky" data-tip="Grip: how hard this sticky wall holds a ball on top-down maps. Light lets go sooner.">
          <h4>Grip <span className="muted small">top-down maps</span></h4>
          <Seg wide value={str(grip)} opts={opts(GRIP_OPTS)} onPick={(v) => setK(stickies, Number(v), 1)} />
        </div>
      )}
      {lows.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-lowg" data-tip="Gravity: how much of the map's gravity pulls a ball in this zone">
          <h4>Gravity</h4>
          <Seg wide value={str(share)} opts={opts(LOWG_OPTS)} onPick={(v) => setK(lows, Number(v), PIECE.lowG)} />
        </div>
      )}
      {rails.length > 0 && (
        <>
          <div className="tbe-insp-block" data-testid="piece-rail" data-tip="Rail: flat, or sloping down or up to the right">
            <h4>Rail</h4>
            <Seg wide value={str(rway)} opts={opts(RAIL_WAY_OPTS)} onPick={(v) => onChange(setPieceOpt(def, rails, { dir: Number(v) === RAIL_DIRS[0] ? undefined : Number(v) }))} />
          </div>
          <Row label="Length" tip="Length: how long the rail is, in tiles">
            <span className="tbe-insp-num">
              <Seg value={str(rlen)} opts={RAIL_LENS.map((n) => [String(n), String(n)] as [string, string])} onPick={(v) => onChange(setPieceOpt(def, rails, { len: Number(v) === PIECE.railLen ? undefined : Number(v) }))} />
              <em>tiles</em>
            </span>
          </Row>
          <div className="tbe-insp-block" data-testid="piece-rail-drag" data-tip="Friction: how much a ball slows as it rides the rail">
            <h4>Friction</h4>
            <Seg wide value={str(drag)} opts={opts(RAIL_DRAG_OPTS)} onPick={(v) => setK(rails, Number(v), PIECE.railDrag)} />
          </div>
          {/* (looks only: off, the rail stays a thin bar and the tiles under it read as open) */}
          <Row label="Support posts" tip="Support posts: looks only. Off, the rail is a thin bar and the tiles under it read as open.">
            <input type="checkbox" checked={rails.every((q) => def.pieceOpts?.[`${q[0]},${q[1]}`]?.post === 1)} onChange={(e) => onChange(setPieceOpt(def, rails, { post: e.target.checked ? 1 : undefined }))} />
          </Row>
        </>
      )}
      {kickers.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-kicker" data-tip="Launches: which way the kicker throws a ball">
          <h4>Launches</h4>
          <Seg wide value={str(kway)} opts={opts(KICK_WAY_OPTS)} onPick={(v) => onChange(setPieceOpt(def, kickers, { dir: Number(v) === KICK_DIRS[0] ? undefined : Number(v) }))} />
        </div>
      )}
      {springs.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-spring" data-tip="Bounce: how high the spring throws a ball">
          <h4>Bounce</h4>
          <Seg wide value={str(bounce)} opts={opts(SPRING_OPTS)} onPick={(v) => setK(springs, Number(v), 1)} />
        </div>
      )}
      {waters.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-water" data-tip="Depth: deeper water slows balls more and holds them up more">
          <h4>Depth</h4>
          <Seg wide value={str(depth)} opts={opts(DEPTH_OPTS)} onPick={(v) => setK(waters, Number(v), 1)} />
        </div>
      )}
      {sands.length > 0 && (
        <>
          <div className="tbe-insp-block" data-testid="piece-sand" data-tip="Depth: deeper sand drags balls more">
            <h4>Depth</h4>
            <Seg wide value={str(sdepth)} opts={opts(SAND_DEPTH_OPTS)} onPick={(v) => setK(sands, Number(v), 1)} />
          </div>
          <div className="tbe-insp-block" data-testid="piece-sand-color" data-tip="Color: the sand's colour. Looks only.">
            <h4>Color</h4>
            <Seg wide value={str(scol)} opts={opts(SAND_COLOR_OPTS)} onPick={(v) => onChange(setPieceOpt(def, sands, { col: Number(v) || undefined }))} />
          </div>
        </>
      )}
      {pits.length > 0 && (
        <>
          <div className="tbe-insp-block" data-testid="piece-pit" data-tip="Fill: how many small pit balls fill each tile. A map has a limit, shown here.">
            <h4>Fill <span className={pitN > pitCap(def) ? 'small' : 'muted small'} style={pitN > pitCap(def) ? { color: '#ffb020' } : undefined}>{pitN} of {pitCap(def)} pit balls</span></h4>
            <Seg wide value={str(fill)} opts={opts(PIT_FILL_OPTS)} onPick={(v) => setK(pits, Number(v), PIT_FILLS[1])} />
          </div>
          <Row label="Low rim" tip="Low rim: a low edge round the pit that keeps the pit balls in; players roll over it">
            <input type="checkbox" checked={pits.every((q) => pitRimAt(def, q[0], q[1]))} onChange={(e) => onChange(setPieceOpt(def, pits, { rim: e.target.checked ? undefined : 0 }))} />
          </Row>
        </>
      )}
      {mags.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-magnet" data-tip="Pull: how hard the magnet wall pulls balls to it">
          <h4>Pull</h4>
          <Seg wide value={str(mpull)} opts={opts(MAGNET_OPTS)} onPick={(v) => setK(mags, Number(v), 1)} />
        </div>
      )}
      {belts.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-speed" data-tip="Speed: how fast the conveyor carries balls">
          <h4>Speed</h4>
          <Seg wide value={str(speed)} opts={opts(SPEED_OPTS)} onPick={(v) => { brush.conveyorSpeed = Number(v); onChange(setPieceK(def, belts, 'conveyorSpeed', Number(v))); }} />
        </div>
      )}
      {belts.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-belt-team" data-tip="Team: only that team rides this conveyor. All: everyone.">
          <h4>Team</h4>
          <Seg wide value={str(beltTeam)} opts={opts(BELT_TEAM_OPTS)} onPick={(v) => { brush.beltTeam = Number(v); onChange(setBeltTeam(def, belts, Number(v))); }} />
        </div>
      )}
      {teamTiles.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-tile-team" data-tip="Team: whose tile it is. Green and gold play in 4-team games.">
          <h4>Team</h4>
          <Seg wide value={str(tileTeam)} opts={opts(BELT_TEAM_OPTS.slice(1))} onPick={(v) => onChange(setTileTeam(def, teamTiles, Number(v)))} />
        </div>
      )}
      {portals.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-portal-team" data-tip="Team: only that team goes through; others roll over it. Neutral: everyone.">
          <h4>Team</h4>
          <Seg wide value={str(portalTeam)} opts={opts(portalOpts)} onPick={(v) => onChange(setPortalTeam(def, portals, Number(v)))} />
        </div>
      )}
      {bumpers.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-kick" data-tip="Kick: how hard the bumper knocks balls away">
          <h4>Kick</h4>
          <Seg wide value={str(kick)} opts={opts(KICK_OPTS)} onPick={(v) => onChange(setPieceK(def, bumpers, 'bumperKick', Number(v)))} />
        </div>
      )}
      {holes.length > 0 && (
        <>
          <div className="tbe-insp-block" data-testid="piece-pull" data-tip="Strength: how hard it pulls balls in (black hole) or pushes them away (white hole)">
            <h4>Strength</h4>
            <Seg wide value={str(pull)} opts={opts(PULL_OPTS)} onPick={(v) => onChange(setHoleK(def, holes, { k: Number(v) }, HOLE_RADIUS))} />
          </div>
          <Row label="Reach" tip="Reach: how far from it, in tiles, it pulls or pushes">
            <span className="tbe-insp-num">
              <Seg value={str(reach)} opts={HOLE_RADII.map((r) => [String(r), String(r)] as [string, string])} onPick={(v) => onChange(setHoleK(def, holes, { r: Number(v) }, HOLE_RADIUS))} />
              <em>tiles</em>
            </span>
          </Row>
        </>
      )}
    </>
  );
}

/* Several picked cells (a box, a painted stroke): the settings they share, set on all of them at once. Null when
   none of them has any. */
/* Several picked (a box, Shift-clicks or Select all like this): what they are ("12 crumbling floors") and the settings
   they share, each set on all of them at once (one undo). A value that differs among them shows "Mixed" (the field
   shows the game's default) until you set it. */
export function GroupInspector(props: { def: MapDef; cells: P[]; icon: React.ReactNode; docked?: boolean; onChange(next: MapDef): void; onClose(): void; onSelectWalls?(kind: WallKind): void; onSelectLike?(): void }) {
  const { def, cells, onChange } = props;
  const chs = cells.map((c) => def.tiles[c[1]]?.[c[0]] ?? '#');
  const kinds = [...new Set(chs)];
  const one = kinds.length === 1 ? kinds[0] : null;
  /* what they are, by family ("12 conveyors", "4 wall corners, 2 bumpers"); plain floor in a box isn't counted */
  const family = (c: string) => (CONVEYOR_DIR[c] ? 'conveyor' : (LEGEND[c]?.name ?? 'wall').replace(/\s*[,:;].*$/, '').replace(/\s*[→←↑↓↗↖↘↙◣◢◤◥]+$/, '').toLowerCase());
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 || /s$/.test(w) ? '' : 's'}`;
  const counted = chs.filter((c) => c !== '.' && c !== ' ');
  const fam = new Map<string, number>();
  for (const c of counted.length ? counted : chs) fam.set(family(c), (fam.get(family(c)) ?? 0) + 1);
  const famList = [...fam.entries()].sort((a, b) => b[1] - a[1]);
  const name = famList.length <= 3 ? famList.map(([f, n]) => plural(n, f)).join(', ') : `${cells.length} picked`;
  const sub = one || famList.length === 1 ? 'Changes apply to all of them' : `${cells.length} picked`;
  const keys = cells.map((c) => `${c[0]},${c[1]}`);
  /* a shared value, or MIXED */
  const MIXED = Symbol('mixed');
  const shared = <T,>(vals: T[]): T | typeof MIXED => (vals.every((v) => JSON.stringify(v) === JSON.stringify(vals[0])) ? vals[0] : MIXED);
  /* walls and corners: one material for all */
  /* (any wall among them: a box over walls and floor sets the walls, mixed selections included) */
  const mats = matSummary(def, cells).n > 0;
  /* hazards of one kind: their shared settings (fields that differ fall back to the default, flagged Mixed) */
  const trapKind = one ? TRAP_KIND_OF[one] : undefined;
  let trapO: TrapOpt = {};
  const trapMixed: string[] = [];
  if (trapKind) {
    const opts = cells.map((c) => trapOptAt(def, c[0], c[1]) as Record<string, unknown>);
    const fields = new Set(opts.flatMap((o) => Object.keys(o)));
    const o: Record<string, unknown> = {};
    for (const f of fields) {
      const v = shared(opts.map((q) => q[f]));
      if (v === MIXED) trapMixed.push(f);
      else if (v !== undefined) o[f] = v;
    }
    trapO = o as TrapOpt;
  }
  /* boosts, bombs and powerups: one timer for all */
  const timed = chs.every((c) => c === 'o' || c === 'm' || c === 'n' || c === '@' || c === '%');
  const rest = timed ? shared(keys.map((k) => def.tileRest?.[k] ?? null)) : null;
  const setRest = (v: number | null) => {
    const tr = { ...(def.tileRest ?? {}) };
    for (const k of keys) { if (v === null) delete tr[k]; else tr[k] = v; }
    onChange({ ...def, tileRest: Object.keys(tr).length ? tr : undefined });
  };
  const pieces = chs.some((c) => groupSettable(c));
  return (
    <div className={`tbe-insp${props.docked ? ' docked' : ''}`} data-testid="inspector" onPointerDown={(ev) => ev.stopPropagation()}>
      <div className="tbe-insp-head">
        {props.icon}
        <div>
          <b data-testid="group-name">{name}</b>
          <span className="muted small">{sub}</span>
        </div>
        <FoldBtn className="in-head" />
        <button className="tbe-insp-x" aria-label="Deselect" data-tip="Deselect: lets go of the picked tiles · Esc" onClick={props.onClose}><IClose size={16} /></button>
      </div>
      {mats && <MatPicker def={def} cells={cells} onChange={onChange} />}
      {mats && <WallStyleBlock def={def} cells={cells} onChange={onChange} />}
      {timed && (
        <Row label={rest === MIXED ? 'Comes back (mixed)' : 'Comes back'} tip="Comes back: seconds before these are back after use, set on all of them. Empty uses the default.">
          <NumField value={rest === MIXED || rest === null || rest < 0 ? null : rest} placeholder={rest === MIXED ? 'Mixed' : 'Default'} min={0} max={600} suffix="s" onSet={setRest} />
        </Row>
      )}
      {pieces && <PieceSettings def={def} cells={cells} onChange={onChange} />}
      {trapKind && (
        <>
          {trapMixed.length > 0 && <span className="muted small" data-testid="group-mixed">Mixed: {trapMixed.join(', ')}</span>}
          <TrapFields kind={trapKind} o={trapO} tile={one!} gravity={!!def.gravity} teams4={FOUR_TEAM_MODES.includes(def.mode)} tracks={(def.tracks ?? []).filter((t) => !t.layer)} onSet={(patch) => onChange(setTrapOpt(def, cells, patch))} />
        </>
      )}
      {!mats && !timed && !pieces && !trapKind && <p className="muted small" style={{ margin: '6px 0 0' }}>Nothing they all share to set. Copy, cut, turn or clear them below.</p>}
      {mats && props.onSelectWalls && <WallQuickSelect def={def} onSelect={props.onSelectWalls} onLike={props.onSelectLike} />}
    </div>
  );
}

/* What the picked walls are made of (square walls, corners and curved pieces), changed in place: the shape stays.
   A selection with floors in it sets only its walls. "Every … wall" applies the pick to all walls of that material on
   this floor (one undo). */
const MAT_DOT: Record<MatChoice, string> = { plain: '#5d6b8a', rubber: '#9b5cff', cushion: '#5fc9b0', sticky: '#f0a030', slick: '#e6c98f', metal: '#b9c2cf', bouncy: '#ff4fb0' };
function MatPicker({ def, cells, onChange }: { def: MapDef; cells: P[]; onChange(next: MapDef): void }) {
  const { n, mat } = matSummary(def, cells);
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [cells.length, cells[0]?.[0], cells[0]?.[1], mat]);
  if (!n) return null;
  const others = mat ? wallsOfMat(def, mat).length : 0;
  const note = [mat === null && 'Mixed', n < cells.length && `${n} of ${cells.length} are walls`].filter(Boolean).join(' · ');
  return (
    <div className="tbe-insp-block tbe-insp-mat" data-testid="insp-material">
      <h4>Material {note && <span className="muted small" data-testid="mat-note">{note}</span>}</h4>
      <div className="tbe-insp-seg wide tbe-mat-seg">
        {MAT_CHOICES.map((m) => (
          <button key={m} className={m === mat ? 'on' : ''} aria-pressed={m === mat} data-mat={m} data-tip={MAT_TIP[m]} onClick={() => {
            if (m === mat && !all) return;
            onChange(all && mat ? setMaterial(def, [...cells, ...wallsOfMat(def, mat)], m) : setMaterial(def, cells, m));
            setAll(false);
          }}>
            <i style={{ background: MAT_DOT[m] }} aria-hidden />{matLabel(m)}
          </button>
        ))}
      </div>
      {mat && others > n && (
        <label className="tbe-insp-check small" data-testid="mat-all" data-tip="Every wall like it: the next material you pick goes on every wall of this material on this floor too">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          Every {matLabel(mat).toLowerCase()} wall on this floor ({others})
        </label>
      )}
    </div>
  );
}

/* a portal's Picks: the value, its word, its tip */
const ROUTE_WORDS: [PortalRoute | null, string, string][] = [
  [null, 'Random', 'Random: by weight'],
  ['team', 'Team', 'Team: each team its own exit'],
  ['player', 'Player', 'Player: each team mate their own exit, in join order'],
  ['turn', 'Turn', 'Turn: each ball round the exits in order'],
];

export function Row({ label, children, tip }: { label: string; children: React.ReactNode; tip?: string }) {
  return (
    <div className="tbe-insp-row" data-tip={tip}>
      <span>{label}</span>
      {children}
    </div>
  );
}

/* tips: a hover tip per option, by value */
export function Seg({ value, opts, onPick, wide, tips }: { value: string; opts: [string, string][]; onPick(v: string): void; wide?: boolean; tips?: Record<string, string> }) {
  return (
    <div className={`tbe-insp-seg${wide ? ' wide' : ''}`}>
      {opts.map(([v, label]) => (
        <button key={v} className={v === value ? 'on' : ''} aria-pressed={v === value} data-tip={tips?.[v]} onClick={() => v !== value && onPick(v)}>{label}</button>
      ))}
    </div>
  );
}

/* A tile position: x and y apply together, on Enter or when you leave both boxes, so typing one never sends the
   portal somewhere halfway. */
function XYField({ value, onSet }: { value: P | null; onSet(p: P): void }) {
  const [x, setX] = useState(value ? String(value[0]) : '');
  const [y, setY] = useState(value ? String(value[1]) : '');
  const cancel = useRef(false);
  useEffect(() => {
    setX(value ? String(value[0]) : '');
    setY(value ? String(value[1]) : '');
  }, [value?.[0], value?.[1]]);
  const apply = () => {
    const nx = Number(x), ny = Number(y);
    if (cancel.current || x.trim() === '' || y.trim() === '' || !Number.isFinite(nx) || !Number.isFinite(ny)) {
      cancel.current = false;
      setX(value ? String(value[0]) : '');
      setY(value ? String(value[1]) : '');
      return;
    }
    if (!value || nx !== value[0] || ny !== value[1]) onSet([nx, ny]);
  };
  const keys = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    if (ev.key === 'Enter') apply();
    if (ev.key === 'Escape') { cancel.current = true; ev.currentTarget.blur(); }
  };
  return (
    <div className="tbe-insp-xy" onBlur={(ev) => { if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) apply(); }}>
      <input type="number" inputMode="numeric" min={0} aria-label="Exit x" placeholder="x" value={x} onChange={(ev) => setX(ev.target.value)} onKeyDown={keys} />
      <input type="number" inputMode="numeric" min={0} aria-label="Exit y" placeholder="y" value={y} onChange={(ev) => setY(ev.target.value)} onKeyDown={keys} />
    </div>
  );
}

/* A number that applies on Enter or when you leave the box. Empty means the default (null). */
export function NumField({ value, placeholder, min, max, step = 1, suffix, onSet }: { value: number | null; placeholder?: string; min: number; max: number; step?: number; suffix?: string; onSet(v: number | null): void }) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const cancel = useRef(false);
  useEffect(() => setText(value === null ? '' : String(value)), [value]);
  const apply = () => {
    const was = value === null ? '' : String(value);
    if (cancel.current || text.trim() === was) {
      cancel.current = false;
      return setText(was);
    }
    if (text.trim() === '') return onSet(null);
    const v = Number(text);
    if (!Number.isFinite(v)) return setText(was);
    onSet(Math.max(min, Math.min(max, v)));
  };
  return (
    <span className="tbe-insp-num">
      <input
        type="number" inputMode="decimal" min={min} max={max} step={step} value={text} placeholder={placeholder}
        onChange={(ev) => setText(ev.target.value)}
        onBlur={apply}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter') ev.currentTarget.blur();
          if (ev.key === 'Escape') { cancel.current = true; ev.currentTarget.blur(); }
        }}
      />
      {suffix && <em>{suffix}</em>}
    </span>
  );
}
