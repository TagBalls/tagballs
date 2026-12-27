/* While one fan, spring or cannon is picked, the editor draws what it does, as the game reads it (shared/simData/pieces.ts
   piecesOf): a fan's wind zone at its real length (up its column to the first wall or its reach, or along its way), a
   spring's launch arrow, a cannon's first aim. In tiles, on the editor's canvas (pages/Editor.tsx draw). */
import type { ParsedMap } from '../../shared/map';
import { CANNON_CHAR, FAN_CHAR, SPRING_CHAR, piecesOf } from '../../shared/simData/pieces';

const EIGHTH = (d: number): [number, number] => [Math.round(Math.cos((d * Math.PI) / 4) * 1e6) / 1e6, Math.round(Math.sin((d * Math.PI) / 4) * 1e6) / 1e6];

/* a fan's zone as the game has it: the tile's middle, its way (unit) and its length from the tile's near edge */
function fanZone(m: ParsedMap, x: number, y: number): { ux: number; uy: number; len: number } | null {
  const f = piecesOf(m)?.fans.find((q) => q.x === x && q.y === y && !q.fl);
  if (!f) return null;
  if (f.ux !== undefined && f.uy !== undefined && f.len !== undefined) return { ux: f.ux, uy: f.uy, len: f.len };
  return { ux: 0, uy: -1, len: y + 1 - f.top };
}

function arrow(g: CanvasRenderingContext2D, x0: number, y0: number, ux: number, uy: number, len: number, w: number) {
  const x1 = x0 + ux * len, y1 = y0 + uy * len;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.moveTo(x1 - ux * 0.35 - uy * 0.25, y1 - uy * 0.35 + ux * 0.25);
  g.lineTo(x1, y1);
  g.lineTo(x1 - ux * 0.35 + uy * 0.25, y1 - uy * 0.35 - ux * 0.25);
  g.lineWidth = w;
  g.stroke();
}

export function drawPieceReach(g: CanvasRenderingContext2D, m: ParsedMap, sel: { x: number; y: number; w: number; h: number } | null, px: number) {
  if (!sel || sel.w !== 1 || sel.h !== 1) return;
  const { x, y } = sel, c = m.grid[y]?.[x];
  if (c !== FAN_CHAR && c !== SPRING_CHAR && c !== CANNON_CHAR) return;
  const cx = x + 0.5, cy = y + 0.5;
  g.save();
  g.strokeStyle = 'rgba(120, 220, 255, 0.95)';
  g.fillStyle = 'rgba(120, 220, 255, 0.16)';
  g.lineJoin = 'round';
  g.lineCap = 'round';
  if (c === FAN_CHAR) {
    const z = fanZone(m, x, y);
    if (z) {
      /* the zone: half a tile either side of its line, from the tile's near edge to its far end */
      const { ux, uy, len } = z, nx = -uy * 0.5, ny = ux * 0.5;
      const ax = cx - ux * 0.5, ay = cy - uy * 0.5, bx = cx + ux * (len - 0.5), by = cy + uy * (len - 0.5);
      g.beginPath();
      g.moveTo(ax + nx, ay + ny);
      g.lineTo(bx + nx, by + ny);
      g.lineTo(bx - nx, by - ny);
      g.lineTo(ax - nx, ay - ny);
      g.closePath();
      g.fill();
      g.setLineDash([5 * px, 4 * px]);
      g.lineWidth = 2 * px;
      g.stroke();
      g.setLineDash([]);
      arrow(g, cx, cy, ux, uy, Math.max(0.6, len - 1), 2.5 * px);
    }
  } else {
    const d = m.def.pieceOpts?.[`${x},${y}`]?.dir;
    const [ux, uy] = EIGHTH(Number.isInteger(d) ? d! : 6);
    arrow(g, cx, cy, ux, uy, c === SPRING_CHAR ? 1.6 : 2.2, 2.5 * px);
  }
  g.restore();
}
