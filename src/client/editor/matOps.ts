/* Changing what walls are made of after they're painted, as pure functions over MapDef (like ops.ts): square walls
   and corners (their char or MapDef.wallMat) and curved pieces (the material in their MapDef.shapes entry). A wall
   keeps its shape; only its material changes. Cells that can't take one (floors, flags, boosts) are skipped, so a
   mixed selection sets the walls in it and leaves the rest. */
import { CHAR_MAT, MAT_CHAR, WALL_MATS, matOf, takesMat, type MapDef, type WallMat } from '../../shared/map';
import { pieceAtCell, setShapeMat } from './shapeOps';

type P = [number, number];
export type MatChoice = WallMat | 'plain';
export const MAT_CHOICES: MatChoice[] = ['plain', ...WALL_MATS];
export const matLabel = (m: MatChoice) => (m === 'slick' ? 'Slick' : m[0].toUpperCase() + m.slice(1));
const key = (x: number, y: number) => `${x},${y}`;

/* a cell's material, or null when it can't have one (a curved piece's cell reports the piece's) */
function cellMat(def: MapDef, p: P): MatChoice | null {
  const ch = def.tiles[p[1]]?.[p[0]];
  const pc = def.shapes ? pieceAtCell(def, p) : null;
  if (pc) return (pc.mat as WallMat | undefined) ?? 'plain';
  if (ch === undefined || !(takesMat(ch) || CHAR_MAT[ch])) return null;
  return matOf(def, ch, p[0], p[1]) ?? 'plain';
}
export const takesMaterial = (def: MapDef, p: P) => cellMat(def, p) !== null;

/* What the walls among `cells` are made of: how many can take a material, and the one they share (null: mixed). */
export function matSummary(def: MapDef, cells: P[]): { n: number; mat: MatChoice | null } {
  let n = 0, mat: MatChoice | null | undefined;
  for (const c of cells) {
    const m = cellMat(def, c);
    if (m === null) continue;
    n++;
    mat = mat === undefined ? m : mat === m ? m : null;
  }
  return { n, mat: mat ?? null };
}

/* Sets the material of every wall among `cells`, keeping each one's shape: a square wall's char follows the material
   (rubber '=', metal '#' plus wallMat), a corner keeps its char and takes wallMat, a curved piece takes it whole. */
export function setMaterial(def: MapDef, cells: P[], mat: MatChoice): MapDef {
  const rows = def.tiles.map((r) => r.split(''));
  const wallMat: Record<string, WallMat> = { ...(def.wallMat ?? {}) };
  const pieces = new Set<string>();
  let changed = false;
  for (const p of cells) {
    const [x, y] = p;
    const pc = def.shapes ? pieceAtCell(def, p) : null;
    if (pc) { pieces.add(pc.key); continue; }
    const ch = rows[y]?.[x];
    if (ch === undefined || !(takesMat(ch) || CHAR_MAT[ch])) continue;
    const k = key(x, y);
    const corner = takesMat(ch) && ch !== '#';
    let nextCh = ch, nextMat: WallMat | undefined;
    if (corner) nextMat = mat === 'plain' ? undefined : mat;
    else {
      /* a square wall: its own char when the material has one, else a plain wall carrying wallMat */
      nextCh = mat === 'plain' ? '#' : MAT_CHAR[mat] ?? '#';
      nextMat = mat !== 'plain' && !MAT_CHAR[mat] ? mat : undefined;
    }
    if (nextCh !== ch) { rows[y][x] = nextCh; changed = true; }
    if (wallMat[k] !== nextMat) {
      if (nextMat) wallMat[k] = nextMat; else delete wallMat[k];
      changed = true;
    }
  }
  let out: MapDef = changed ? { ...def, tiles: rows.map((r) => r.join('')), wallMat: Object.keys(wallMat).length ? wallMat : undefined } : def;
  for (const k of pieces) {
    const before = out.shapes?.[k];
    out = setShapeMat(out, k, mat === 'plain' ? undefined : mat);
    if (out.shapes?.[k] !== before) changed = true;
  }
  return changed ? out : def;
}

/* Every wall of material `from` on the map (this floor's tiles and pieces): for "replace all rubber with metal". */
export function wallsOfMat(def: MapDef, from: MatChoice): P[] {
  const out: P[] = [];
  def.tiles.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (cellMat(def, [x, y]) === from) out.push([x, y]);
  });
  return out;
}
