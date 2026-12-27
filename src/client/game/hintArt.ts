/* Drawing map hints (shared/mapHints.ts): arrows, marks and guide lines, plain shapes with a dark outline so they read
   on light and dark floors. Everything is drawn in tile units (the caller's transform maps tiles to pixels).
   Cost (fxTiers.ts hints, hintBob): render.ts draws the still ones into the map's cached picture and its pieces, so a
   frame costs nothing for them; only pieces with Bob on, on Medium and High without Reduce motion or Fewer effects,
   are drawn each frame (a few small paths each, those in view). Loaded by render.ts and the editor only for a map with
   hints (a dynamic import). */
import { HINT_COLORS, HINT_DIRS, HINT_LINE_W, HINT_OUTLINE, HINT_SIZES, type HintLine, type HintPiece, type Hints } from '../../shared/mapHints';
/* (render.ts reads a map's hints through here, so the format comes with the drawing, not with the page) */
export { hintsOf } from '../../shared/mapHints';
import type { Pt } from '../../shared/mapArt';

type G = CanvasRenderingContext2D;
const ALPHA = 0.92;
const outlineW = (L: number) => Math.max(0.05, L * 0.07);

/* (unit arrow pointing up, centred, length 1) */
const ARROW: readonly Pt[] = [[0, -0.5], [0.4, -0.04], [0.16, -0.04], [0.16, 0.5], [-0.16, 0.5], [-0.16, -0.04], [-0.4, -0.04]];

/* how far a bobbing piece is nudged at time t (seconds): along its arrow, up for a mark */
function bobOffset(h: HintPiece, t: number): Pt {
  const L = HINT_SIZES[h.size], k = Math.sin(t * 2.6 + (h.x * 1.7 + h.y * 2.3)) * 0.09 * L, d = h.k === 'arrow' ? HINT_DIRS[h.dir] : HINT_DIRS[0];
  return [d[0] * k, d[1] * k];
}

/* strokes drawn twice: the dark outline, then the colour */
function twice(g: G, path: () => void, w: number, ol: number, col: string, dash?: number[]) {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (dash) g.setLineDash(dash);
  g.beginPath(); path();
  g.strokeStyle = HINT_OUTLINE; g.lineWidth = w + ol * 2; g.stroke();
  g.beginPath(); path();
  g.strokeStyle = col; g.lineWidth = w; g.stroke();
  if (dash) g.setLineDash([]);
}

export function drawHintPiece(g: G, h: HintPiece, t: number | null = null) {
  const L = HINT_SIZES[h.size], col = HINT_COLORS[h.col] ?? HINT_COLORS[0], ol = outlineW(L);
  const [ox, oy] = t === null || !h.bob ? [0, 0] : bobOffset(h, t);
  g.save();
  g.globalAlpha *= ALPHA;
  g.translate(h.x + ox, h.y + oy);
  if (h.k === 'arrow') {
    g.rotate((h.dir * Math.PI) / 4);
    g.beginPath();
    ARROW.forEach(([x, y], i) => (i ? g.lineTo(x * L, y * L) : g.moveTo(x * L, y * L)));
    g.closePath();
    g.lineJoin = 'round';
    g.strokeStyle = HINT_OUTLINE; g.lineWidth = ol * 2; g.stroke();
    g.fillStyle = col; g.fill();
  } else drawMark(g, h.s, L * 0.8, col, ol);
  g.restore();
}

/* a mark of height H, centred on (0, 0) */
function drawMark(g: G, s: string, H: number, col: string, ol: number) {
  const w = H * 0.2, dot = (y: number, r: number) => {
    g.beginPath(); g.arc(0, y * H, r * H + ol, 0, Math.PI * 2); g.fillStyle = HINT_OUTLINE; g.fill();
    g.beginPath(); g.arc(0, y * H, r * H, 0, Math.PI * 2); g.fillStyle = col; g.fill();
  };
  const line = (pts: Pt[]) => () => pts.forEach(([x, y], i) => (i ? g.lineTo(x * H, y * H) : g.moveTo(x * H, y * H)));
  if (s === '!') { twice(g, line([[0, -0.4], [0, 0.12]]), w, ol, col); dot(0.36, 0.11); }
  else if (s === '?') {
    twice(g, () => { g.arc(0, -0.17 * H, 0.21 * H, Math.PI * 1.08, Math.PI * 0.42 + Math.PI * 2, false); g.lineTo(0, 0.13 * H); }, w, ol, col);
    dot(0.37, 0.11);
  } else if (s === 'x') { twice(g, () => { line([[-0.3, -0.3], [0.3, 0.3]])(); line([[0.3, -0.3], [-0.3, 0.3]])(); }, w, ol, col); }
  else if (s === 'ok') twice(g, line([[-0.34, 0.02], [-0.1, 0.28], [0.36, -0.3]]), w, ol, col);
  else if (s === 'dot') dot(0, 0.26);
  else {
    /* a number: drawn at 100 times and scaled down, so the text is sharp at any zoom */
    const k = 100;
    g.save();
    g.scale(1 / k, 1 / k);
    g.font = `800 ${Math.round(H * k * 1.05)}px "Inter Variable", system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.strokeStyle = HINT_OUTLINE; g.lineWidth = ol * 2 * k; g.strokeText(s.slice(0, 1), 0, H * k * 0.06);
    g.fillStyle = col; g.fillText(s.slice(0, 1), 0, H * k * 0.06);
    g.restore();
  }
}

/* a smooth curve through the points (Catmull-Rom as Bézier pieces) */
function curve(g: G, p: readonly Pt[]) {
  g.moveTo(p[0][0], p[0][1]);
  if (p.length === 2) return void g.lineTo(p[1][0], p[1][1]);
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
    g.bezierCurveTo(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6, c[0], c[1]);
  }
}

export function drawHintLine(g: G, h: HintLine) {
  const w = HINT_LINE_W[h.size], col = HINT_COLORS[h.col] ?? HINT_COLORS[0], ol = Math.max(0.035, w * 0.32), p = h.pts;
  if (p.length < 2) return;
  g.save();
  g.globalAlpha *= ALPHA;
  /* (the line stops at the arrowhead's base) */
  const end = p[p.length - 1];
  let back = p[p.length - 2];
  for (let i = p.length - 2; i >= 0 && Math.hypot(end[0] - p[i][0], end[1] - p[i][1]) < w * 3; i--) back = p[i];
  const dx = end[0] - back[0], dy = end[1] - back[1], dl = Math.hypot(dx, dy) || 1, ux = dx / dl, uy = dy / dl, hl = w * 3.4;
  const body = h.head ? [...p.slice(0, -1), [end[0] - ux * hl * 0.6, end[1] - uy * hl * 0.6] as Pt] : p;
  const dash = h.dash === 'dots' ? [0.001, w * 2.4] : [w * 3, w * 2.4];
  twice(g, () => curve(g, body), w, ol, col, dash);
  if (h.head) {
    const bx = end[0] - ux * hl, by = end[1] - uy * hl, hw = w * 1.9;
    g.beginPath();
    g.moveTo(end[0], end[1]); g.lineTo(bx - uy * hw, by + ux * hw); g.lineTo(bx + uy * hw, by - ux * hw); g.closePath();
    g.lineJoin = 'round';
    g.strokeStyle = HINT_OUTLINE; g.lineWidth = ol * 2; g.stroke();
    g.fillStyle = col; g.fill();
  }
  g.restore();
}

interface HintDrawOpts {
  /* seconds, for the bob */
  t: number;
  /* bobbing on at this setting (fxTiers.ts hintBob, not with Reduce motion or Fewer effects) */
  bob: boolean;
  /* 'still': all but the bobbing pieces (the map's picture); 'moving': only those (each frame); 'all': both */
  part: 'all' | 'still' | 'moving';
  /* the view in tiles (culling); none: everything */
  view?: { x0: number; y0: number; x1: number; y1: number };
}
/* lines first, then arrows and marks over them; returns how many were drawn */
export function drawHints(g: G, H: Hints, o: HintDrawOpts): number {
  let n = 0;
  const v = o.view, near = (x: number, y: number, r: number) => !v || (x > v.x0 - r && x < v.x1 + r && y > v.y0 - r && y < v.y1 + r);
  if (o.part !== 'moving') for (const l of H.lines) {
    if (v && !l.pts.some(([x, y]) => near(x, y, 2))) continue;
    drawHintLine(g, l);
    n++;
  }
  for (const h of H.pieces) {
    const moving = o.bob && h.bob;
    if (o.part === 'still' ? moving : o.part === 'moving' ? !moving : false) continue;
    if (!near(h.x, h.y, HINT_SIZES[h.size])) continue;
    drawHintPiece(g, h, moving ? o.t : null);
    n++;
  }
  return n;
}
