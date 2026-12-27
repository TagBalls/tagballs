/* Art for free objects (shared/objects.ts): pieces placed anywhere, at any angle. Each is drawn in its own frame
   (x along its arrow, y across), so one drawing serves every angle. The features they add (boosts, bumpers, holes,
   spikes, powerups, portals) are drawn by render.ts like the tile ones; cannons by pieceArt.ts. Static parts go in the
   map layer (render.ts drawStatic, also the editor's), the motion (belts running, wind) each frame. */
import { objIndexOf, objTeam, type RObj } from '../../shared/objects';
import { teamColor } from './render';
import { MAT_LOOK, drawAnvilAt, drawMatBox } from './contraptionArt';
/* a plain wall block: the arcade pack's wall */
const BLOCK_PLAIN = { fill: '#4b5878', edge: '#2c3449', hi: '#6a7aa0' };
import { objKickerPts } from '../../shared/simData/pieces';
import { railPoints } from '../../shared/objects';
import { isSolidChar } from '../../shared/map';
import type { ParsedMap } from '../../shared/map';
import { drawTrapIcon } from './trapArt';
import { drawBandIcon, drawBandStatic } from './stretchArt';
import { drawItemPad } from './itemArt';
import { ITEM_UNLIMITED, itemCode, padSettings } from '../../shared/simData/items';
import { drawTiltPad } from './tiltArt';

/* an item pad with no item yet (editor): a dashed empty dish */
function emptyPad(g: CanvasRenderingContext2D, x: number, y: number) {
  g.fillStyle = 'rgba(18,23,37,0.85)';
  g.strokeStyle = '#9aa3b5';
  g.lineWidth = 0.04;
  g.setLineDash([0.08, 0.06]);
  g.beginPath();
  g.arc(x, y, 0.4, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.setLineDash([]);
}

const LOW = '150,125,255', FLIP = '255,85,170', FLIP_HI = '255,170,215', WIND = '127,216,255', GATE = '#5fd4ff';
const MAG = '#2a3144', MAG_RED = '#e8394d', MAG_STEEL = '#c9d2e3';
/* the layer a parsed map's view is (0 on a map with one) */
const viewLayer = (m: ParsedMap) => (m.layers ? Math.max(0, m.layers.indexOf(m)) : 0);
/* into an object's frame: x along its arrow, y across (turned clockwise from it) */
function frame(g: CanvasRenderingContext2D, r: RObj) {
  g.translate(r.x, r.y);
  g.transform(r.ux, r.uy, -r.uy, r.ux, 0, 0);
}
const near = (r: RObj, X0: number, Y0: number, X1: number, Y1: number, pad: number) => r.x > X0 - pad && r.x < X1 + pad && r.y > Y0 - pad && r.y < Y1 + pad;

/* maps a game renderer draws: their belts run live, so the map layer leaves out the chevrons */
const live = new WeakSet<ParsedMap>();
export const markLiveObjects = (m: ParsedMap) => live.add(m);
const FLOOR = new Set<RObj['kind']>(['conveyor', 'fan', 'lowg', 'flip', 'water']);

/* ---------- the map layer ---------- */
/* pass 'floor': what lies on the floor (belts, wind, zones, a top-down kicker's ramp), under the spikes and pieces;
   'top': the rest (springs, gates, magnets, kickers, signs, boost arrows) */
export function drawObjectsStatic(g: CanvasRenderingContext2D, m: ParsedMap, X0: number, Y0: number, X1: number, Y1: number, fine: boolean, light: boolean, pass: 'floor' | 'top') {
  const ix = objIndexOf(m);
  if (!ix) return;
  const l = viewLayer(m);
  const gravity = m.gravity > 0;
  for (const r of ix.list) {
    if (r.l !== l) continue;
    if ((FLOOR.has(r.kind) || (r.kind === 'kicker' && !gravity)) !== (pass === 'floor')) continue;
    /* (a drawn rail or band: as far as its line goes) */
    const reach = (r.kind === 'rail' || r.kind === 'band' ? railPoints(r).reduce((mx, p) => Math.max(mx, Math.abs(p[0] - r.x), Math.abs(p[1] - r.y)), 0) + 2 : Math.max(r.w, r.h, 1)) + 1;
    if (!near(r, X0, Y0, X1, Y1, reach)) continue;
    g.save();
    switch (r.kind) {
      case 'conveyor': belt(g, r, fine, light, live.has(m) ? -1 : 0); break;
      case 'fan': fan(g, r, fine); break;
      case 'lowg': case 'flip': zone(g, r, fine); break;
      case 'water': pool(g, r, light, fine); break;
      case 'spring': spring(g, r); break;
      case 'gate': gate(g, r); break;
      case 'magnet': magnet(g, r, fine); break;
      /* a wall block (shared/objects.ts): its material; a movable one is drawn where it is by contraptionArt.ts */
      case 'block': if (!r.o.params?.mov) { frame(g, r); drawMatBox(g, r.w, r.h, MAT_LOOK[String(r.o.params?.mat ?? '')] ?? BLOCK_PLAIN, String(r.o.params?.mat ?? '')); } break;
      case 'kicker': if (gravity) kicker(g, r, fine); else ramp(g, r); break;
      case 'sign': sign(g, r.x, r.y, !!r.o.params?.text); break;
      case 'boost': if (r.o.params?.aim) boostArrow(g, r); break;
      /* a grind rail: thin, posts only when asked for (faded on a top-down map, where it does nothing) */
      case 'rail': if (!gravity) g.globalAlpha = 0.45; railLine(g, m, railPoints(r), !!r.o.params?.post); break;
      /* an elastic band (stretchArt.ts): its posts and a one-sided one's frame; the band itself live in a game */
      case 'band': drawBandStatic(g, r, live.has(m)); break;
      /* a map ball (shared/spares.ts): drawn here in the editor only; in a game it's a real ball, drawn as one */
      case 'ball': if (!live.has(m)) mapBall(g, r.x, r.y, ballTeam(r)); break;
      /* an item pad (shared/items.ts): drawn here in the editor only; a game draws it live, up or coming back */
      case 'item': if (!live.has(m)) { const ps = padSettings(r.o.params); if (ps.it) drawItemPad(g, { x: r.x, y: r.y, k: itemCode(ps.it), n: ps.n || ITEM_UNLIMITED, up: true, fill: 1, station: !ps.re }, 0, true); else emptyPad(g, r.x, r.y); } break;
      /* a tilt switch (shared/tiltSwitch.ts): the plate; a game lights the one whose tilt is on (tiltArt.ts) */
      case 'tilt': drawTiltPad(g, r.x, r.y, r.ux, r.uy); break;
    }
    g.restore();
  }
}

/* a conveyor strip: dark belt, rails along its sides, orange chevrons pointing the way it pushes (a row per tile across).
   phase: how far the chevrons have run (below 0: none, a game draws them live); chevronsOnly: just them (each frame).
   A team strip (params.team) is washed in its team's color, with chevrons and rails in it. */
function belt(g: CanvasRenderingContext2D, r: RObj, fine: boolean, light: boolean, phase = 0, chevronsOnly = false) {
  frame(g, r);
  const hw = r.w / 2, hh = r.h / 2;
  const team = objTeam(r.o), tc = team ? teamColor(team) : '';
  g.beginPath();
  g.rect(-hw, -hh, r.w, r.h);
  g.clip();
  if (!chevronsOnly) g.fillStyle = light ? '#3b4252' : '#171c26';
  if (!chevronsOnly) g.fillRect(-hw, -hh, r.w, r.h);
  if (!chevronsOnly && team) {
    const a = g.globalAlpha;
    g.globalAlpha = a * 0.18;
    g.fillStyle = tc;
    g.fillRect(-hw, -hh, r.w, r.h);
    g.globalAlpha = a;
  }
  if (fine && !chevronsOnly) {
    g.strokeStyle = 'rgba(255,255,255,0.07)';
    g.lineWidth = 0.035;
    g.beginPath();
    for (let k = -hw; k <= hw; k += 0.25) { g.moveTo(k, -hh); g.lineTo(k, hh); }
    g.stroke();
  }
  const rows = Math.max(1, Math.round(r.h));
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (phase >= 0) for (const [col, w] of [['rgba(0,0,0,0.45)', 0.15], [tc || '#f5b041', 0.085]] as const) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    for (let j = 0; j < rows; j++) {
      const cy = -hh + (r.h / rows) * (j + 0.5), s = Math.min(0.19, (r.h / rows) * 0.3);
      for (let k = -hw + 0.25 + (((phase % 0.5) + 0.5) % 0.5); k < hw; k += 0.5) {
        g.moveTo(k - 0.11, cy - s);
        g.lineTo(k + 0.07, cy);
        g.lineTo(k - 0.11, cy + s);
      }
    }
    g.stroke();
  }
  if (chevronsOnly) return;
  g.fillStyle = tc || (light ? '#9aa3b5' : '#7d879c');
  g.fillRect(-hw, -hh, r.w, 0.08);
  g.fillRect(-hw, hh - 0.08, r.w, 0.08);
}
/* a fan: the housing and grille at its foot, and its wind zone, a soft blue wash with chevrons the way it blows */
function fan(g: CanvasRenderingContext2D, r: RObj, fine: boolean) {
  frame(g, r);
  const hh = r.h / 2, len = r.w;
  const grad = g.createLinearGradient(-0.5, 0, len - 0.5, 0);
  grad.addColorStop(0, `rgba(${WIND},${(0.14 * Math.min(2, r.k)).toFixed(3)})`);
  grad.addColorStop(1, `rgba(${WIND},0.03)`);
  g.fillStyle = grad;
  g.fillRect(-0.5, -hh, len, r.h);
  g.strokeStyle = `rgba(${WIND},0.35)`;
  g.lineWidth = 0.03;
  g.setLineDash([0.12, 0.1]);
  g.strokeRect(-0.5, -hh, len, r.h);
  g.setLineDash([]);
  if (fine) {
    g.strokeStyle = `rgba(${WIND},0.25)`;
    g.lineWidth = 0.05;
    g.beginPath();
    const rows = Math.max(1, Math.round(r.h));
    for (let j = 0; j < rows; j++) {
      const cy = -hh + (r.h / rows) * (j + 0.5);
      for (let a = 0.5; a < len - 0.6; a += 0.9) { g.moveTo(a - 0.15, cy - 0.2); g.lineTo(a, cy); g.lineTo(a - 0.15, cy + 0.2); }
    }
    g.stroke();
  }
  /* the housing: across the zone's foot, its grille facing the way it blows */
  g.fillStyle = '#2b3245';
  g.beginPath();
  g.roundRect(-0.5, -hh, 0.42, r.h, 0.08);
  g.fill();
  g.strokeStyle = `rgb(${WIND})`;
  g.lineWidth = 0.04;
  g.beginPath();
  for (let b = -hh + 0.16; b < hh - 0.08; b += 0.21) { g.moveTo(-0.44, b); g.lineTo(-0.14, b); }
  g.stroke();
}
/* low gravity: violet; gravity flip: pink with arrows pointing up the map (the way you fall in it) */
/* a water pool (water.ts): the water tile's blue, a shade deeper for deeper water, a pale rim and a few still ripples */
function pool(g: CanvasRenderingContext2D, r: RObj, light: boolean, fine: boolean) {
  g.save();
  frame(g, r);
  const hw = r.w / 2, hh = r.h / 2;
  const a = Math.min(0.95, 0.8 * (r.k < 0.8 ? 0.72 : r.k > 1.2 ? 1.25 : 1));
  g.fillStyle = light ? `rgba(58,150,225,${a})` : `rgba(36,120,210,${a})`;
  g.fillRect(-hw, -hh, r.w, r.h);
  g.strokeStyle = light ? 'rgba(255,255,255,0.75)' : 'rgba(170,220,255,0.55)';
  g.lineWidth = 0.06;
  g.strokeRect(-hw + 0.03, -hh + 0.03, r.w - 0.06, r.h - 0.06);
  if (fine) {
    g.beginPath();
    g.rect(-hw, -hh, r.w, r.h);
    g.clip();
    g.strokeStyle = light ? 'rgba(255,255,255,0.3)' : 'rgba(190,225,255,0.18)';
    g.lineWidth = 0.035;
    g.lineCap = 'round';
    for (let i = 0; i < Math.min(40, Math.ceil(r.w * r.h / 3)); i++) {
      const px = -hw + (((i * 0.618034) % 1) * 0.8 + 0.1) * r.w, py = -hh + (((i * 0.381966 + 0.3) % 1) * 0.8 + 0.1) * r.h;
      g.beginPath();
      g.arc(px, py, 0.18, Math.PI * 1.2, Math.PI * 1.8);
      g.stroke();
    }
  }
  g.restore();
}
function zone(g: CanvasRenderingContext2D, r: RObj, fine: boolean) {
  const flip = r.kind === 'flip';
  g.save();
  frame(g, r);
  const hw = r.w / 2, hh = r.h / 2;
  g.fillStyle = flip ? `rgba(${FLIP},0.14)` : `rgba(${LOW},${(0.1 + (1 - r.k) * 0.12).toFixed(3)})`;
  g.fillRect(-hw, -hh, r.w, r.h);
  g.strokeStyle = flip ? `rgba(${FLIP},0.65)` : `rgba(${LOW},0.6)`;
  g.lineWidth = 0.05;
  g.strokeRect(-hw, -hh, r.w, r.h);
  g.beginPath();
  g.rect(-hw, -hh, r.w, r.h);
  g.restore();
  if (!flip || !fine) return;
  /* (clipped to the zone, the arrows stay upright) */
  g.save();
  frame(g, r);
  g.beginPath();
  g.rect(-hw, -hh, r.w, r.h);
  g.restore();
  g.clip();
  g.strokeStyle = `rgba(${FLIP_HI},0.5)`;
  g.lineWidth = 0.07;
  g.lineCap = 'round';
  const R = Math.hypot(hw, hh);
  for (let y = Math.floor(r.y - R); y <= r.y + R; y++) for (let x = Math.floor(r.x - R); x <= r.x + R; x++) {
    g.beginPath();
    g.moveTo(x + 0.5, y + 0.78); g.lineTo(x + 0.5, y + 0.24);
    g.moveTo(x + 0.3, y + 0.44); g.lineTo(x + 0.5, y + 0.24); g.lineTo(x + 0.7, y + 0.44);
    g.stroke();
  }
}
/* a spring: the tile spring's base, coil and red pad, its pad facing the way it launches */
function spring(g: CanvasRenderingContext2D, r: Pick<RObj, 'x' | 'y' | 'ux' | 'uy'>, d = 0) {
  frame(g, r as RObj);
  /* (drawn as the tile one standing up: x across it, -y the way it launches) */
  g.transform(0, 1, -1, 0, 0, 0);
  g.translate(-0.5, -0.5);
  g.fillStyle = '#2b3245';
  g.fillRect(0.12, 0.88, 0.76, 0.12);
  const top = 0.42 - d, coil = 0.88 - (top + 0.14);
  g.strokeStyle = '#d7dde8';
  g.lineWidth = 0.06;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(0.3, 0.88);
  for (let k = 0; k < 5; k++) g.lineTo(k % 2 ? 0.3 : 0.7, 0.88 - ((k + 1) * coil) / 5);
  g.stroke();
  const w = 0.88 * (1 - d * 0.7), h = 0.14 * (1 + d * 0.8);
  g.fillStyle = '#ff4f6a';
  g.beginPath();
  g.roundRect(0.5 - w / 2, top, w, h, 0.06);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.45)';
  g.fillRect(0.5 - w / 2 + 0.08, top + 0.02, w - 0.16, 0.03);
}
/* a one-way gate: a cyan bar across its arrow, chevrons through it the way you may pass, a dark edge on its far side */
function gate(g: CanvasRenderingContext2D, r: RObj) {
  frame(g, r);
  const hh = r.h / 2;
  g.fillStyle = 'rgba(95,212,255,0.16)';
  g.fillRect(-0.35, -hh, 0.35, r.h);
  g.strokeStyle = 'rgba(0,0,0,0.55)';
  g.lineWidth = 0.1;
  g.beginPath();
  g.moveTo(0.04, -hh); g.lineTo(0.04, hh);
  g.stroke();
  g.strokeStyle = GATE;
  g.lineWidth = 0.07;
  g.beginPath();
  g.moveTo(0, -hh); g.lineTo(0, hh);
  g.stroke();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = 0.06;
  g.beginPath();
  for (let b = -hh + 0.5; b <= hh - 0.4 + 1e-6; b += 1) { g.moveTo(-0.32, b - 0.16); g.lineTo(-0.14, b); g.lineTo(-0.32, b + 0.16); }
  if (r.h < 1) { g.moveTo(-0.32, -0.16); g.lineTo(-0.14, 0); g.lineTo(-0.32, 0.16); }
  g.stroke();
}
/* a magnet block: dark steel with the magnet wall's red and steel bands along its faces */
function magnet(g: CanvasRenderingContext2D, r: RObj, fine: boolean) {
  frame(g, r);
  const hw = r.w / 2, hh = r.h / 2;
  g.fillStyle = MAG;
  g.fillRect(-hw, -hh, r.w, r.h);
  const t = Math.min(0.12, Math.min(r.w, r.h) * 0.2);
  g.fillStyle = MAG_RED;
  g.fillRect(-hw, -hh, r.w, t);
  g.fillRect(-hw, hh - t, r.w, t);
  g.fillStyle = MAG_STEEL;
  g.fillRect(-hw, -hh, t, r.h);
  g.fillRect(hw - t, -hh, t, r.h);
  if (fine) {
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = 0.03;
    g.strokeRect(-hw + t, -hh + t, r.w - 2 * t, r.h - 2 * t);
  }
  g.strokeStyle = 'rgba(0,0,0,0.6)';
  g.lineWidth = 0.04;
  g.strokeRect(-hw, -hh, r.w, r.h);
}
/* a kicker on a gravity map: the tile kicker's orange wedge, turned */
function kicker(g: CanvasRenderingContext2D, r: RObj, fine: boolean) {
  const { pts } = objKickerPts(r, 12);
  const foot = pts[0], back = pts[pts.length - 1];
  g.beginPath();
  g.moveTo(foot[0], foot[1]);
  for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
  g.closePath();
  const grad = g.createLinearGradient(foot[0], foot[1], pts[pts.length - 2][0], pts[pts.length - 2][1]);
  grad.addColorStop(0, '#c8610f');
  grad.addColorStop(1, '#ffab40');
  g.fillStyle = grad;
  g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = 0.04;
  g.stroke();
  g.strokeStyle = '#ffe2b0';
  g.lineWidth = fine ? 0.05 : 0.07;
  g.beginPath();
  g.moveTo(foot[0], foot[1]);
  for (const p of pts.slice(1, -1)) g.lineTo(p[0], p[1]);
  g.stroke();
  void back;
}

/* a kicker on a top-down map: a ramp tile rising along its arrow, its crest at the far edge */
function ramp(g: CanvasRenderingContext2D, r: RObj) {
  frame(g, r);
  const grad = g.createLinearGradient(-0.5, 0, 0.5, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.25)');
  grad.addColorStop(1, 'rgba(255,190,90,0.35)');
  g.fillStyle = grad;
  g.fillRect(-0.5, -0.5, 1, 1);
  g.fillStyle = 'rgba(0,0,0,0.2)';
  g.fillRect(-0.5, -0.5, 1, 0.07);
  g.fillRect(-0.5, 0.43, 1, 0.07);
  g.fillStyle = 'rgba(255,226,170,0.6)';
  g.fillRect(0.42, -0.5, 0.08, 1);
  g.strokeStyle = '#ffb347';
  g.lineWidth = 0.08;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const ox of [-0.22, 0.08]) {
    g.beginPath();
    g.moveTo(ox - 0.1, -0.2); g.lineTo(ox + 0.1, 0); g.lineTo(ox - 0.1, 0.2);
    g.stroke();
  }
}
/* A rail (free, any shape): the tile rail's look as a line through its points: a faint shadow, the bar and its bright
   top, end caps; posts (every two tiles, down to whatever is below) only when it asks for them */
function railLine(g: CanvasRenderingContext2D, m: ParsedMap | null, pts: [number, number][], post: boolean) {
  if (pts.length < 2) return;
  const line = (dy: number) => {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y + dy) : g.moveTo(x, y + dy)));
  };
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(0,0,0,0.32)';
  g.lineWidth = 0.14;
  line(0.1);
  g.stroke();
  if (post && m) {
    g.strokeStyle = '#5a6684';
    g.lineWidth = 0.07;
    g.beginPath();
    let run = 1;
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1], L = Math.hypot(bx - ax, by - ay);
      for (; run < L; run += 2) {
        const px = ax + ((bx - ax) * run) / L, py = ay + ((by - ay) * run) / L;
        let fy = -1;
        for (let yy = Math.floor(py + 0.1); yy <= py + 4; yy++) if (isSolidChar(m.grid[yy]?.[Math.floor(px)] ?? '#')) { fy = yy; break; }
        g.moveTo(px, py + 0.05);
        g.lineTo(px, fy > 0 ? fy : py + 0.35);
      }
      run -= L;
    }
    g.stroke();
  }
  g.strokeStyle = '#6f7c9c';
  g.lineWidth = 0.16;
  line(0.06);
  g.stroke();
  g.strokeStyle = '#f2f6ff';
  g.lineWidth = 0.06;
  line(0);
  g.stroke();
  g.fillStyle = '#2a3245';
  for (const [ex, ey] of [pts[0], pts[pts.length - 1]]) {
    g.beginPath();
    g.arc(ex, ey + 0.03, 0.07, 0, Math.PI * 2);
    g.fill();
  }
}
/* a sign: the tile sign's board on a post, standing at its point (dimmed while it says nothing) */
function sign(g: CanvasRenderingContext2D, x: number, y: number, said: boolean) {
  g.globalAlpha = said ? 1 : 0.5;
  g.fillStyle = '#6b4a2b';
  g.fillRect(x - 0.03, y - 0.12, 0.06, 0.5);
  g.fillStyle = '#f3e3b5';
  g.strokeStyle = '#6b4a2b';
  g.lineWidth = 0.04;
  g.beginPath();
  g.roundRect(x - 0.24, y - 0.38, 0.48, 0.32, 0.06);
  g.fill();
  g.stroke();
  g.fillStyle = '#6b4a2b';
  g.fillRect(x - 0.17, y - 0.29, 0.34, 0.04);
  g.fillRect(x - 0.17, y - 0.19, 0.22, 0.04);
}
/* a boost with an arrow: a ring of chevrons round the pad pointing its way */
function boostArrow(g: CanvasRenderingContext2D, r: RObj) {
  frame(g, r);
  g.strokeStyle = 'rgba(0,0,0,0.5)';
  g.lineWidth = 0.13;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const tip = () => { g.beginPath(); g.moveTo(0.42, -0.2); g.lineTo(0.62, 0); g.lineTo(0.42, 0.2); g.stroke(); };
  tip();
  g.strokeStyle = '#ffd34d';
  g.lineWidth = 0.07;
  tip();
}

/* ---------- each frame ---------- */
/* Belts running (with Fewer effects too: their motion is how they read, as render.ts's conveyor tiles) and wind blowing
   (still with Fewer effects: quiet). */
export function drawObjectsLive(g: CanvasRenderingContext2D, m: ParsedMap, t: number, inView: (x: number, y: number, pad?: number) => boolean, layer = 0, quiet = false) {
  const ix = objIndexOf(m);
  if (!ix) return;
  for (const r of ix.conv) {
    if (r.l !== layer || !inView(r.x, r.y, Math.max(r.w, r.h))) continue;
    g.save();
    /* the chevrons move along at the belt's speed (the static belt is under them) */
    belt(g, r, true, false, (t * 1.1 * r.k) % 0.5, true);
    g.restore();
  }
  if (quiet) return;
  for (const r of ix.wind) {
    if (r.l !== layer || !inView(r.x, r.y, r.w + 1)) continue;
    g.save();
    frame(g, r);
    g.strokeStyle = 'rgba(190,240,255,0.35)';
    g.lineWidth = 0.035;
    g.beginPath();
    const n = Math.max(3, Math.round(r.h * 3));
    for (let k = 0; k < n; k++) {
      const f = (t * 1.6 * r.k + k / n) % 1;
      const a = -0.1 + f * (r.w - 0.6), b = -r.h / 2 + ((k * 37) % 100) / 100 * r.h;
      g.moveTo(a, b); g.lineTo(a + 0.35, b);
    }
    g.stroke();
    g.restore();
  }
}

/* ---------- icons (the editor's palette and list) ---------- */
/* An object kind drawn small at (x, y) in a box `s` tiles across, at angle 0 (or its natural way). */
export function drawObjectIcon(g: CanvasRenderingContext2D, kind: RObj['kind'], x: number, y: number) {
  const r = (o: Partial<RObj>): RObj => ({ i: 0, o: { id: 'i', kind, x, y, angle: 0 }, kind, x, y, ux: 1, uy: 0, w: 1, h: 1, l: 0, k: 1, ...o });
  g.save();
  switch (kind) {
    case 'conveyor': belt(g, r({ w: 0.9, h: 0.9 }), true, false); break;
    case 'fan': fan(g, r({ w: 1.2, h: 0.8, x: x - 0.1 }), false); break;
    case 'lowg': zone(g, r({ w: 0.8, h: 0.8, k: 0.35 }), false); break;
    case 'flip': zone(g, r({ w: 0.8, h: 0.8, k: -1 }), true); break;
    case 'water': pool(g, r({ w: 0.8, h: 0.8 }), false, false); break;
    case 'spring': spring(g, { x, y, ux: 0, uy: -1 }); break;
    case 'gate': gate(g, r({ h: 0.9 })); break;
    case 'magnet': magnet(g, r({ w: 0.7, h: 0.7 }), false); break;
    case 'block': { const q = r({ w: 0.9, h: 0.55 }); frame(g, q); drawMatBox(g, q.w, q.h, BLOCK_PLAIN); break; }
    case 'kicker': ramp(g, r({})); break;
    case 'sign': sign(g, x, y + 0.1, true); break;
    case 'rail': railLine(g, null, [[x - 0.4, y + 0.25], [x - 0.1, y - 0.05], [x + 0.15, y + 0.1], [x + 0.4, y - 0.25]], false); break;
    case 'band': drawBandIcon(g, x, y); break;
    case 'ball': mapBall(g, x, y, 0, 0.36); break;
    case 'item': drawItemPad(g, { x, y, k: itemCode('dash'), n: 3, up: true, fill: 1, station: false }, 0, true); break;
    case 'anvil': drawAnvilAt(g, x, y, 0, 0.92, 0.52, false); break;
    case 'tilt': drawTiltPad(g, x, y, 1, 0); break;
    /* the hazards pack (trapArt.ts) */
    case 'laser': case 'trap': case 'saw': case 'crusher': case 'platform': case 'mfloor': drawTrapIcon(g, kind, x, y); break;
  }
  g.restore();
}

/* a map ball (shared/spares.ts mapBallsOf) in the editor: a ball of its team's color (neutral yellow), a little
   see-through as spare balls are in a game, with a dashed ring for "nobody drives it" */
const BALL_LOOK: Record<number, [string, string]> = { 0: ['#ffd23f', '#b8901a'], 1: ['#ff3b55', '#a3142c'], 2: ['#2f8cff', '#1350a6'] };
const ballTeam = (r: RObj) => (r.o.params?.team === 1 || r.o.params?.team === 2 ? r.o.params.team : 0);
function mapBall(g: CanvasRenderingContext2D, x: number, y: number, team: number, R = 0.475) {
  const [c, d] = BALL_LOOK[team] ?? BALL_LOOK[0];
  g.save();
  g.globalAlpha *= 0.75;
  const gr = g.createRadialGradient(x - R * 0.35, y - R * 0.4, R * 0.1, x, y, R);
  gr.addColorStop(0, '#ffffff');
  gr.addColorStop(0.25, c);
  gr.addColorStop(1, d);
  g.fillStyle = gr;
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.fill();
  g.globalAlpha /= 0.75;
  g.strokeStyle = 'rgba(255,255,255,0.85)';
  g.lineWidth = R * 0.1;
  g.setLineDash([R * 0.3, R * 0.22]);
  g.beginPath();
  g.arc(x, y, R * 1.12, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}
