/* Where a world door's name sits on the page (game/worldDoors.ts draws it; no page code here, scripts/hang-doors-test.ts
   reads it). A door's sign names where it leads; the label is that name on a small board beside the door, on the wall's
   side (away from the side a ball arrives on), level with the door, so it never covers the floor in play. A board is
   never taller than a tile and always level with its own door, so two doors one tile apart in a column never share a
   line. A board that would run off the page's edge, or sit under one of the page's corner buttons (`avoid`: the chat
   button and the dock beside it, at 390x844 Chat covered "Grapple cave"), while its door is in sight goes to the door's
   other side, and is kept inside the page. */
import type { DoorOut } from '../../shared/world';

/* a board's height and its letters (px) at k px a tile: 18 and 12 from 20 px a tile up, smaller under that */
export function doorLabelSize(k: number): { h: number; font: number } {
  const h = Math.max(11, Math.min(18, Math.floor(k) - 2));
  return { h, font: h >= 18 ? 12 : Math.max(8, h - 6) };
}

interface DoorLabelBox { x: number; y: number; w: number; h: number; flipped: boolean }
const EDGE = 4, GAP = 3;
/* the board's box on the page: s the door tile's middle on the page (px) and px a tile there; w, h the board; view the page */
export interface Rect { x: number; y: number; w: number; h: number }
export function placeDoorLabel(out: DoorOut, s: { x: number; y: number; k: number }, w: number, h: number, view: { w: number; h: number }, avoid: readonly Rect[] = []): DoorLabelBox {
  const half = s.k / 2;
  const seen = s.x >= 0 && s.x <= view.w && s.y >= 0 && s.y <= view.h;
  const fits = (x: number) => x >= EDGE && x + w <= view.w - EDGE;
  const keep = (x: number) => (seen ? Math.max(EDGE, Math.min(view.w - EDGE - w, x)) : x);
  const under = (b: Rect) => avoid.some((a) => boxesMeet(a, b));
  if (out === 'e' || out === 'w') {
    const y = s.y - h / 2;
    const wall = out === 'e' ? s.x - half - GAP - w : s.x + half + GAP;
    const room = out === 'e' ? s.x + half + GAP : s.x - half - GAP - w;
    const flipped = seen && (!fits(wall) || under({ x: keep(wall), y, w, h })) && fits(room) && !under({ x: room, y, w, h });
    return { x: flipped ? room : keep(wall), y, w, h, flipped };
  }
  /* (a door in a north or south wall: over the wall above it, or under the wall below it; the other side when that is
     under a corner button) */
  const x = keep(s.x - w / 2);
  const wallY = out === 's' ? s.y - half - GAP - h : s.y + half + GAP;
  const roomY = out === 's' ? s.y + half + GAP : s.y - half - GAP - h;
  const flipped = seen && under({ x, y: wallY, w, h }) && !under({ x, y: roomY, w, h });
  return { x, y: flipped ? roomY : wallY, w, h, flipped };
}
const boxesMeet = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/* no door in sight: where the pointer board goes, from the ball's spot `from` toward `dir` (layer px), at the view's
   edge less a margin, kept off the page's corner buttons; deg turns its arrow (0 points right) */
const POINTER_EDGE = 14;
export function doorPointerAt(from: { x: number; y: number }, dir: { x: number; y: number }, size: { w: number; h: number }, view: { w: number; h: number }, avoid: readonly Rect[] = []): { x: number; y: number; deg: number } {
  const len = Math.hypot(dir.x, dir.y) || 1, ux = dir.x / len, uy = dir.y / len;
  const deg = (Math.atan2(uy, ux) * 180) / Math.PI;
  const m = POINTER_EDGE, minX = m, maxX = view.w - m - size.w, minY = m, maxY = view.h - m - size.h;
  /* the ray from the ball to the edge box the board's centre can take */
  const cx0 = minX + size.w / 2, cx1 = maxX + size.w / 2, cy0 = minY + size.h / 2, cy1 = maxY + size.h / 2;
  const fx = Math.min(Math.max(from.x, cx0), cx1), fy = Math.min(Math.max(from.y, cy0), cy1);
  const tx = ux > 0 ? (cx1 - fx) / ux : ux < 0 ? (cx0 - fx) / ux : Infinity;
  const ty = uy > 0 ? (cy1 - fy) / uy : uy < 0 ? (cy0 - fy) / uy : Infinity;
  const t = Math.max(0, Math.min(tx, ty));
  let x = Math.min(Math.max(fx + ux * t - size.w / 2, minX), Math.max(minX, maxX));
  let y = Math.min(Math.max(fy + uy * t - size.h / 2, minY), Math.max(minY, maxY));
  for (const a of avoid) {
    if (!boxesMeet({ x, y, w: size.w, h: size.h }, a)) continue;
    /* along the edge it sits on, past the button */
    if (y <= minY + 1 || y >= maxY - 1) x = a.x + a.w / 2 > view.w / 2 ? Math.max(minX, a.x - size.w - 4) : Math.min(Math.max(minX, maxX), a.x + a.w + 4);
    else y = a.y + a.h / 2 > view.h / 2 ? Math.max(minY, a.y - size.h - 4) : Math.min(Math.max(minY, maxY), a.y + a.h + 4);
  }
  return { x, y, deg };
}
