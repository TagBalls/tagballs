/* Art for contraptions (shared/contraptions.ts), drawn each frame at their pose (render.ts passes the poses: the
   game's prediction, or the map alone in the editor and replays). The canvas is in tiles.

   Motors read as the map's own walls (they are walls) with a steel hub at the anchor and a faint dashed ring where
   they sweep, so you see the danger before you meet it; a deadly one has a red edge. Free props are lighter, warmer
   materials so they read as "things you can push": wood for crates, planks and bridges, brass pins on hinges, a
   rail for a slider, a sprung pad for a trampoline, see-through glass that shatters. */
import { ANVIL_FALL, CT, ctLim, bodyOf, contraptionsOf, ctMapPoses, outlineAt, partsOf, reachOf, solidPartsOf, turnOf, type Contraption, type CtBody, type Part, type CtPose, type Outline } from '../../shared/simData/contraptions';
import type { ParsedMap } from '../../shared/map';
import { CT_CULL } from '../../shared/clientPerfLive';
import { restBuild, restGet, restStore, tileScale } from './restPic';
import { LAUNCH_BARREL, barrelFrame, barrelShadow, drawBarrel, drawCannonball, drawMuzzleFlash, drawSmoke, drawSpark } from './cannonArt';

interface CtColors { wall: string; wallTop: string; wallEdge: string; light: boolean; red: string }
const WOOD = '#b07a45', WOOD_HI = '#d7a46a', WOOD_LO = '#6e4626', BRASS = '#e2b85a', STEEL = '#c9d2e3', STEEL_LO = '#59627a';
const GLASS = 'rgba(160,225,255,0.32)', GLASS_EDGE = 'rgba(200,240,255,0.9)';

function path(g: CanvasRenderingContext2D, o: Outline) {
  g.beginPath();
  for (const r of o.rings) {
    g.moveTo(r[0][0], r[0][1]);
    for (let i = 1; i < r.length; i++) g.lineTo(r[i][0], r[i][1]);
    g.closePath();
  }
  for (const [x, y, r] of o.circles) {
    g.moveTo(x + r, y);
    g.arc(x, y, r, 0, Math.PI * 2);
  }
}
function lines(g: CanvasRenderingContext2D, o: Outline, w: number, color: string) {
  if (!o.lines.length) return;
  g.strokeStyle = color;
  g.lineWidth = w;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  for (const l of o.lines) {
    g.moveTo(l[0][0], l[0][1]);
    for (let i = 1; i < l.length; i++) g.lineTo(l[i][0], l[i][1]);
  }
  g.stroke();
}
function pin(g: CanvasRenderingContext2D, x: number, y: number, r: number, c: string, lo: string) {
  g.fillStyle = lo;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = c;
  g.beginPath();
  g.arc(x - r * 0.15, y - r * 0.15, r * 0.7, 0, Math.PI * 2);
  g.fill();
}

/* Materials' looks (walls, wall blocks, contraptions and movable props): base fill, edge and a highlight. A plain
   fixed block is the map's wall; a movable plain one is wood, heavy steel or a light pale wood. */
export const MAT_LOOK: Record<string, { fill: string; edge: string; hi: string }> = {
  rubber: { fill: '#6d3fc4', edge: '#3d1d7a', hi: '#a78bfa' },
  cushion: { fill: '#2f7f73', edge: '#1b4a43', hi: '#57b8a5' },
  sticky: { fill: '#b9861c', edge: '#6e4c0c', hi: '#f0c24a' },
  slick: { fill: '#c9a24a', edge: '#7a5f22', hi: '#f6dc8c' },
  ice: { fill: 'rgba(170,222,250,0.85)', edge: '#6fb6dc', hi: '#f2fbff' },
  wood: { fill: WOOD, edge: WOOD_LO, hi: WOOD_HI },
  lightwood: { fill: '#d2a671', edge: '#8a6034', hi: '#f0cf9f' },
  steel: { fill: '#7d8799', edge: '#3c4352', hi: '#d5dbe6' },
  metal: { fill: '#8e98a8', edge: '#2f3540', hi: '#eef2f7' },
};
/* the look of a movable prop: its material, else by weight (light pale wood, normal wood, heavy steel) */
const propLook = (mat: string | undefined, mass: number | undefined) => MAT_LOOK[mat ?? ''] ?? (mass !== undefined && mass >= 2 ? MAT_LOOK.steel : mass !== undefined && mass < 0.7 ? MAT_LOOK.lightwood : MAT_LOOK.wood);
/* a box w × h centred on the origin (already turned): material fill, a lit inner rim, a dark edge, and a material's
   pattern (sticky dots, ice glints, rubber bands) */
export function drawMatBox(g: CanvasRenderingContext2D, w: number, h: number, look: { fill: string; edge: string; hi: string }, mat?: string) {
  g.fillStyle = look.fill;
  g.fillRect(-w / 2, -h / 2, w, h);
  g.strokeStyle = look.hi;
  g.lineWidth = Math.min(0.08, Math.min(w, h) * 0.12);
  g.strokeRect(-w / 2 + 0.06, -h / 2 + 0.06, w - 0.12, h - 0.12);
  matPattern(g, w, h, mat);
  g.strokeStyle = look.edge;
  g.lineWidth = 0.05;
  g.strokeRect(-w / 2, -h / 2, w, h);
}
/* a material's pattern over any outline (clipped to it already) */
function matRings(g: CanvasRenderingContext2D, o: Outline, mat: string) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of o.rings) for (const p of r) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  for (const [x, y, rr] of o.circles) { x0 = Math.min(x0, x - rr); y0 = Math.min(y0, y - rr); x1 = Math.max(x1, x + rr); y1 = Math.max(y1, y + rr); }
  if (!(x1 > x0)) return;
  g.save();
  g.translate((x0 + x1) / 2, (y0 + y1) / 2);
  matPattern(g, x1 - x0, y1 - y0, mat);
  g.restore();
}
function matPattern(g: CanvasRenderingContext2D, w: number, h: number, mat?: string) {
  g.save();
  g.beginPath();
  g.rect(-w / 2, -h / 2, w, h);
  g.clip();
  if (mat === 'sticky' || mat === 'slick') {
    g.fillStyle = 'rgba(255,240,180,0.35)';
    for (let x = -w / 2 + 0.25; x < w / 2; x += 0.45) for (let y = -h / 2 + 0.25; y < h / 2; y += 0.45) { g.beginPath(); g.arc(x, y, 0.06, 0, Math.PI * 2); g.fill(); }
  } else if (mat === 'ice') {
    g.strokeStyle = 'rgba(255,255,255,0.7)';
    g.lineWidth = 0.05;
    g.beginPath();
    for (let x = -w / 2 - h; x < w / 2; x += 0.9) { g.moveTo(x, h / 2); g.lineTo(x + h * 0.6, -h / 2); }
    g.stroke();
  } else if (mat === 'metal') {
    brushed(g, -w / 2, -h / 2, w, h);
  } else if (mat === 'rubber') {
    g.strokeStyle = 'rgba(200,180,255,0.45)';
    g.lineWidth = 0.06;
    g.beginPath();
    for (let x = -w / 2 + 0.3; x < w / 2; x += 0.5) { g.moveTo(x, -h / 2); g.lineTo(x, h / 2); }
    g.stroke();
  }
  g.restore();
}

/* Brushed steel's grain over a rect (clipped already): fine streaks along x, light and dark by a fixed pattern (so
   every frame and both views draw the same), and a soft sheen band across. Also render.ts's metal walls. */
export function brushed(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const sh = g.createLinearGradient(x, y, x + w, y + h);
  sh.addColorStop(0, 'rgba(255,255,255,0)');
  sh.addColorStop(0.45, 'rgba(255,255,255,0.16)');
  sh.addColorStop(0.55, 'rgba(255,255,255,0.22)');
  sh.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = sh;
  g.fillRect(x, y, w, h);
  g.lineWidth = 0.018;
  const y0 = Math.floor(y * 18) / 18;
  for (let k = 0, yy = y0; yy < y + h; k++, yy += 1 / 18) {
    /* (a hash of the row, so streaks vary but never flicker) */
    const r = Math.abs(Math.sin(Math.round(yy * 18) * 12.9898) * 43758.5453) % 1;
    g.strokeStyle = r < 0.5 ? `rgba(255,255,255,${(0.07 + r * 0.16).toFixed(3)})` : `rgba(20,26,36,${(0.05 + (r - 0.5) * 0.14).toFixed(3)})`;
    const a = x + ((r * 7.3) % 1) * w * 0.3;
    g.beginPath();
    g.moveTo(a, yy);
    g.lineTo(Math.min(x + w, a + w * (0.5 + r * 0.6)), yy);
    g.stroke();
  }
}

/* a Grapple hook on a crate ([x, y, len, end, crate index + 1, lx, ly]): that point of the crate as drawn now */
export function crateHookAt(poses: CtPose[] | undefined, h: readonly number[]): [number, number] | null {
  const p = poses?.[h[4] - 1];
  if (!p) return null;
  const [co, si] = turnOf(p.a);
  return [p.x + h[5] * co - h[6] * si, p.y + h[5] * si + h[6] * co];
}

/* A game frame's effects for contraptions (render.ts): quiet (Reduce effects, Low quality or Fast mode: nothing
   kicks, flashes or smokes) and floor (a 3D view's floor picture: view3d/cannons3d.ts stands launchers and their
   cannonballs up, so only their shadows go on the floor). Missing (the editor, icons, previews): still pictures. */
/* (pics: clientPerfLive.ts REST_PICS, a prop or motor at rest drawn from its picture, restPic.ts) */
interface CtFx { quiet: boolean; floor?: boolean; pics?: boolean }
/* (REST_PICS) the pictures, kept per contraption; a new set when the colors they were painted in change */
let ctPics = restStore();
const ctPicCol: CtColors = { wall: '', wallTop: '', wallEdge: '', light: false, red: '' };
function ctPicsFor(col: CtColors) {
  const k = ctPicCol;
  if (k.wall !== col.wall || k.wallTop !== col.wallTop || k.wallEdge !== col.wallEdge || k.light !== col.light || k.red !== col.red) {
    ctPics = restStore();
    k.wall = col.wall;
    k.wallTop = col.wallTop;
    k.wallEdge = col.wallEdge;
    k.light = col.light;
    k.red = col.red;
  }
  return ctPics;
}
/* (REST_PICS) the box in tiles a prop's or motor's drawing stays inside: round its pose and its anchor (a trampoline's
   springs and base, a seesaw's stand, a hinge's limits), and a slider's track to its far end */
const CT_BOX: [number, number, number, number] = [0, 0, 0, 0];
function ctBox(c: Contraption, p: CtPose, reach: number) {
  const r1 = reach + 0.35;
  let r2 = reach + 0.7;
  if (c.kind === 'tramp') {
    const b = bodyOf(c);
    r2 = Math.max(r2, (b.k === 'bar' ? (b as { w: number }).w : 2) / 2 + (c.travel ?? CT.tramp.dflt.travel!) + 0.8);
  }
  let x0 = Math.min(p.x - r1, c.x - r2), y0 = Math.min(p.y - r1, c.y - r2), x1 = Math.max(p.x + r1, c.x + r2), y1 = Math.max(p.y + r1, c.y + r2);
  if (c.kind === 'slider') {
    const [co, si] = turnOf(c.angle), L = c.len ?? CT.slider.dflt.len!, ex = c.x + co * L, ey = c.y + si * L;
    x0 = Math.min(x0, ex - 0.6);
    y0 = Math.min(y0, ey - 0.6);
    x1 = Math.max(x1, ex + 0.6);
    y1 = Math.max(y1, ey + 0.6);
  }
  CT_BOX[0] = x0;
  CT_BOX[1] = y0;
  CT_BOX[2] = x1;
  CT_BOX[3] = y1;
  return CT_BOX;
}

/* every contraption of the map at its pose (poses: the game's; missing: from the map at tick t) */
/* (m: the map, or a list already read; layer: a multi-layer map's floor drawn, only what's on it now) */
export function drawContraptions(g: CanvasRenderingContext2D, m: ParsedMap | Contraption[], poses: CtPose[] | undefined, t: number, col: CtColors, inView: (x: number, y: number, pad?: number) => boolean, nowSec: number, layer?: number, fx?: CtFx) {
  const list = Array.isArray(m) ? m : contraptionsOf(m);
  if (!list.length) return;
  const ps = poses && poses.length === list.length ? poses : ctMapPoses(list, t);
  const S = fx?.pics && !fx.floor ? tileScale(g) : 0, pics = S > 0 ? ctPicsFor(col) : null;
  list.forEach((c, i) => {
    const p = ps[i];
    if (!p) return;
    if (layer !== undefined && (p.l ?? c.layer ?? 0) !== layer) return;
    const fam = CT[c.kind].fam;
    /* (CT_CULL) a body out of view is passed over before any canvas state is set (it drew nothing either way) */
    const pr = CT_CULL_ON.on && fam !== 'bridge' && fam !== 'launch' ? partsReach(c) : null;
    if (pr && !inView(p.x, p.y, pr.reach + 1)) return;
    g.save();
    resetLine(g);
    if (fam === 'bridge') drawBridge(g, c, p, col);
    else if (fam === 'launch') drawLauncher(g, c, p, t, nowSec, gravityOf(m) > 0, inView, fx);
    else {
      const parts = pr ? pr.parts : partsOf(bodyOf(c));
      const reach = pr ? pr.reach : reachOf(parts);
      if (inView(p.x, p.y, reach + 1)) {
        /* (REST_PICS: a prop or motor at rest from its picture; glass cracks and droppers fall on the clock, so stay live) */
        const rp = pics && fam !== 'glass' && fam !== 'drop' ? restGet(g, pics, c, S, p.x, p.y, p.a, p.l ?? 0) : 0;
        if (rp !== 1 && !(rp === 2 && restBuild(g, pics!, c, ...ctBox(c, p, reach), (cg) => {
          resetLine(cg);
          drawCt(cg, c, p, parts, reach, col, fam, m, t, nowSec);
        }))) drawCt(g, c, p, parts, reach, col, fam, m, t, nowSec);
      }
    }
    g.restore();
  });
}
/* one contraption that is not a bridge or launcher, at its pose */
function drawCt(g: CanvasRenderingContext2D, c: Contraption, p: CtPose, parts: Part[], reach: number, col: CtColors, fam: string, m: ParsedMap | Contraption[], t: number, nowSec: number) {
  /* (a pass-through arm: only the weight is drawn solid, the arm as a see-through chain) */
  const o = outlineAt(fam === 'motor' && c.pass ? solidPartsOf(c) : parts, p.x, p.y, p.a);
  if (fam === 'motor') drawMotor(g, c, p, o, reach, col);
  else if (fam === 'glass') drawGlass(g, c, p, o, nowSec, col.light);
  else if (fam === 'drop') drawDropper(g, c, p, t, gravityOf(m));
  else if (c.look === 'anvil') drawAnvilProp(g, c, p, o, gravityOf(m) > 0);
  else drawProp(g, c, p, o, col);
}
/* (CT_CULL) the switch as the loop reads it: scripts/bench/switch-pixels.mjs turns it off and on in one page */
const CT_CULL_ON = { on: CT_CULL };
/* (CT_CULL) a body's parts and reach, kept per body object (a map's or a kind's, never changed in place): partsOf keys its
   own cache by the body's JSON text, which each frame on a map with many contraptions was most of their cost */
const bodyReach = new WeakMap<CtBody, { parts: Part[]; reach: number }>();
function partsReach(c: Contraption) {
  const b = bodyOf(c);
  let e = bodyReach.get(b);
  if (!e) {
    const parts = partsOf(b);
    e = { parts, reach: reachOf(parts) };
    bodyReach.set(b, e);
  }
  return e;
}
function resetLine(g: CanvasRenderingContext2D) {
  g.lineWidth = 0.05;
  g.setLineDash([]);
  g.lineCap = 'butt';
  g.lineJoin = 'miter';
  g.globalAlpha = 1;
}

/* a pass-through arm: a thin see-through chain from the anchor to the weight, so it reads as something you go through */
function drawChain(g: CanvasRenderingContext2D, c: Contraption, p: CtPose, col: CtColors) {
  const b = bodyOf(c);
  if (b.k !== 'arm') return;
  const [co, si] = turnOf(p.a);
  const at = (lx: number, ly: number): [number, number] => [p.x + lx * co - ly * si, p.y + lx * si + ly * co];
  const ox = b.ox ?? 0, oy = b.oy ?? 0, a = at(ox, oy), e = at(ox + b.len - b.r * 0.9, oy);
  const len = Math.hypot(e[0] - a[0], e[1] - a[1]);
  if (len < 0.05) return;
  const ux = (e[0] - a[0]) / len, uy = (e[1] - a[1]) / len, n = Math.max(2, Math.round(len / 0.32));
  g.save();
  g.globalAlpha = 0.55;
  g.lineCap = 'round';
  g.strokeStyle = col.light ? 'rgba(40,50,70,0.5)' : 'rgba(200,210,230,0.45)';
  g.lineWidth = 0.04;
  g.beginPath();
  g.moveTo(a[0], a[1]);
  g.lineTo(e[0], e[1]);
  g.stroke();
  /* links, alternately face on and edge on */
  g.strokeStyle = col.light ? '#59647a' : STEEL;
  for (let k = 0; k < n; k++) {
    const m = (k + 0.5) / n, cx = a[0] + (e[0] - a[0]) * m, cy = a[1] + (e[1] - a[1]) * m;
    g.beginPath();
    if (k % 2) {
      g.lineWidth = 0.05;
      g.moveTo(cx - ux * 0.14, cy - uy * 0.14);
      g.lineTo(cx + ux * 0.14, cy + uy * 0.14);
    } else {
      g.lineWidth = 0.035;
      g.ellipse(cx, cy, 0.17, 0.08, Math.atan2(uy, ux), 0, Math.PI * 2);
    }
    g.stroke();
  }
  g.restore();
}

function drawMotor(g: CanvasRenderingContext2D, c: Contraption, p: CtPose, o: Outline, reach: number, col: CtColors) {
  /* where it sweeps: a faint dashed ring (a swing: just its arc) */
  g.save();
  g.strokeStyle = c.deadly ? 'rgba(255,80,90,0.28)' : col.light ? 'rgba(20,30,50,0.16)' : 'rgba(220,230,255,0.13)';
  g.lineWidth = 0.05;
  g.setLineDash([0.18, 0.16]);
  g.beginPath();
  if (c.kind === 'pendulum' || c.mode === 'swing') {
    const amp = c.kind === 'pendulum' ? c.amp ?? 60 : 0;
    const a0 = c.kind === 'pendulum' ? c.angle - amp : c.angle + (c.a0 ?? -45), a1 = c.kind === 'pendulum' ? c.angle + amp : c.angle + (c.a1 ?? 45);
    g.arc(p.x, p.y, reach, (Math.min(a0, a1) * Math.PI) / 180, (Math.max(a0, a1) * Math.PI) / 180);
  } else g.arc(p.x, p.y, reach, 0, Math.PI * 2);
  g.stroke();
  g.restore();
  if (c.pass) drawChain(g, c, p, col);
  /* the body: the map's wall, a lit top and a dark rim */
  path(g, o);
  g.fillStyle = c.mat ? MAT_LOOK[c.mat].fill : col.wall;
  g.fill('evenodd');
  g.save();
  g.clip('evenodd');
  g.strokeStyle = col.wallTop;
  g.lineWidth = 0.16;
  path(g, o);
  g.stroke();
  g.restore();
  g.strokeStyle = c.deadly ? col.red : col.wallEdge;
  g.lineWidth = c.deadly ? 0.09 : 0.05;
  path(g, o);
  g.stroke();
  lines(g, o, 0.12, col.wall);
  if (c.kind === 'pendulum' || (c.pass && bodyOf(c).k === 'arm')) {
    /* the weight gets a steel shine */
    const w = o.circles[0];
    if (w) {
      const gr = g.createRadialGradient(w[0] - w[2] * 0.35, w[1] - w[2] * 0.35, w[2] * 0.1, w[0], w[1], w[2]);
      gr.addColorStop(0, c.deadly ? '#ff9aa2' : '#eef2fa');
      gr.addColorStop(1, c.deadly ? '#8a1020' : STEEL_LO);
      g.fillStyle = gr;
      g.beginPath();
      g.arc(w[0], w[1], w[2], 0, Math.PI * 2);
      g.fill();
      if (c.deadly) {
        /* studs */
        g.fillStyle = '#ffd1d5';
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + (p.a * Math.PI) / 180;
          g.beginPath();
          g.arc(w[0] + Math.cos(a) * w[2] * 0.82, w[1] + Math.sin(a) * w[2] * 0.82, w[2] * 0.1, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
  }
  /* the hub at the anchor (it turns with the body: a slot shows the motion) */
  pin(g, p.x, p.y, 0.2, STEEL, STEEL_LO);
  const [co, si] = turnOf(p.a);
  g.strokeStyle = STEEL_LO;
  g.lineWidth = 0.05;
  g.beginPath();
  g.moveTo(p.x - co * 0.12, p.y - si * 0.12);
  g.lineTo(p.x + co * 0.12, p.y + si * 0.12);
  g.stroke();
}

function drawProp(g: CanvasRenderingContext2D, c: Contraption, p: CtPose, o: Outline, col: CtColors) {
  const fam = CT[c.kind].fam;
  if (c.kind === 'slider') {
    /* the track under it, from the anchor out its length: two steel rails on sleepers, stops at both ends */
    const [co, si] = turnOf(c.angle);
    const L = c.len ?? CT.slider.dflt.len!;
    const nx = -si, ny = co, half = 0.22;
    g.lineCap = 'butt';
    g.strokeStyle = col.light ? 'rgba(90,70,50,0.45)' : 'rgba(120,90,60,0.55)';
    g.lineWidth = 0.09;
    g.beginPath();
    for (let e = 0.2; e < L; e += 0.45) {
      g.moveTo(c.x + co * e - nx * 0.34, c.y + si * e - ny * 0.34);
      g.lineTo(c.x + co * e + nx * 0.34, c.y + si * e + ny * 0.34);
    }
    g.stroke();
    for (const [w, st] of [[0.075, col.light ? 'rgba(30,36,50,0.55)' : 'rgba(10,12,18,0.7)'], [0.04, col.light ? '#8e98ab' : '#b9c3d6']] as const) {
      g.strokeStyle = st;
      g.lineWidth = w;
      g.beginPath();
      for (const sd of [-half, half]) {
        g.moveTo(c.x + nx * sd, c.y + ny * sd);
        g.lineTo(c.x + co * L + nx * sd, c.y + si * L + ny * sd);
      }
      g.stroke();
    }
    g.fillStyle = IRON;
    for (const e of [0, L]) {
      g.save();
      g.translate(c.x + co * e, c.y + si * e);
      g.rotate((c.angle * Math.PI) / 180);
      g.fillRect(-0.06, -0.38, 0.12, 0.76);
      g.restore();
    }
  }
  if (c.kind === 'tramp') {
    /* coil springs from the pad down to its base (where it rests, plus its travel) */
    const [co, si] = turnOf(c.angle);
    const nx = si, ny = -co;
    const tr = (c.travel ?? CT.tramp.dflt.travel!) + 0.25;
    const w = bodyOf(c).k === 'bar' ? (bodyOf(c) as { w: number }).w : 2;
    for (const s of [-0.32, 0, 0.32]) {
      const bx = c.x + co * w * s - nx * tr, by = c.y + si * w * s - ny * tr;
      const tx = p.x + co * w * s, ty = p.y + si * w * s;
      for (const [lw, st] of [[0.07, 'rgba(10,12,18,0.6)'], [0.04, STEEL]] as const) {
        g.strokeStyle = st;
        g.lineWidth = lw;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(bx, by);
        for (let k = 1; k <= 7; k++) {
          const f = k / 7, side = k % 2 ? 0.13 : -0.13;
          g.lineTo(bx + (tx - bx) * f + co * side, by + (ty - by) * f + si * side);
        }
        g.stroke();
      }
    }
    g.save();
    g.translate(c.x - nx * tr, c.y - ny * tr);
    g.rotate((c.angle * Math.PI) / 180);
    g.fillStyle = STEEL_LO;
    g.fillRect(-w / 2, -0.07, w, 0.14);
    g.fillStyle = 'rgba(255,255,255,0.3)';
    g.fillRect(-w / 2 + 0.04, -0.06, w - 0.08, 0.035);
    g.fillStyle = IRON_HI;
    for (const s of [-0.45, 0.45]) { g.beginPath(); g.arc(w * s, 0, 0.035, 0, Math.PI * 2); g.fill(); }
    g.restore();
  }
  if (c.kind === 'seesaw' || c.kind === 'catapult') {
    /* the fulcrum: a steel stand under the pivot (they're gravity map pieces) */
    g.beginPath();
    g.moveTo(c.x - 0.36, c.y + 0.55); g.lineTo(c.x - 0.1, c.y); g.lineTo(c.x + 0.1, c.y); g.lineTo(c.x + 0.36, c.y + 0.55);
    g.closePath();
    const fg = g.createLinearGradient(c.x - 0.36, 0, c.x + 0.36, 0);
    fg.addColorStop(0, '#9aa5bb');
    fg.addColorStop(1, '#3c4352');
    g.fillStyle = fg;
    g.fill();
    g.strokeStyle = '#1e232d';
    g.lineWidth = 0.04;
    g.stroke();
    g.fillStyle = '#2b303b';
    g.fillRect(c.x - 0.44, c.y + 0.5, 0.88, 0.08);
  }
  const crate = c.kind === 'crate';
  /* a material shows (rubber purple, ice frost, sticky amber); a crate or movable prop without one goes by its weight */
  const look = c.mat ? MAT_LOOK[c.mat] : crate ? propLook(undefined, c.mass) : null;
  const b = bodyOf(c);
  /* a soft shadow under it (like the anvil's), so it reads as a thing on the floor */
  g.save();
  g.translate(0.06, 0.09);
  g.fillStyle = 'rgba(0,0,0,0.28)';
  path(g, o);
  g.fill('evenodd');
  g.restore();
  /* a crate without a material: boards, a barrel, or a riveted steel box (by its weight) */
  if ((crate || c.kind === 'slider') && !c.mat && (b.k === 'bar' || (crate && b.k === 'disc'))) {
    g.save();
    g.translate(p.x, p.y);
    g.rotate((p.a * Math.PI) / 180);
    g.translate(b.ox ?? 0, b.oy ?? 0);
    if (b.k === 'disc') drawBarrelTop(g, b.r, look!);
    else if (look === MAT_LOOK.steel) drawSteelCrate(g, b.w, b.h);
    else drawWoodCrate(g, b.w, b.h, look ?? MAT_LOOK.wood);
    g.restore();
    return;
  }
  /* the body */
  path(g, o);
  g.fillStyle = look ? look.fill : c.kind === 'tramp' ? '#2f8f6a' : fam === 'hinge' && c.kind === 'turnstile' ? '#8a6a4a' : WOOD;
  g.fill('evenodd');
  g.save();
  g.clip('evenodd');
  /* wood grain along a plank (a bar or drawn body; a cross's arms meet at the hub, so no grain there) */
  if (!look && c.kind !== 'tramp' && b.k !== 'cross') {
    g.save();
    g.translate(p.x, p.y);
    g.rotate((p.a * Math.PI) / 180);
    const R = reachOf(partsOf(b)) + 0.5;
    g.lineWidth = 0.025;
    for (let k = 0, y = -R; y < R; k++, y += 0.11) {
      const h = Math.abs(Math.sin(k * 12.9898) * 43758.5453) % 1;
      g.strokeStyle = h < 0.5 ? 'rgba(60,32,12,0.28)' : 'rgba(255,225,180,0.16)';
      g.beginPath();
      g.moveTo(-R, y);
      g.bezierCurveTo(-R / 3, y + (h - 0.5) * 0.06, R / 3, y - (h - 0.5) * 0.06, R, y);
      g.stroke();
    }
    g.restore();
  }
  /* the lit rim */
  g.strokeStyle = look ? look.hi : c.kind === 'tramp' ? '#6fd6ac' : WOOD_HI;
  g.lineWidth = 0.06;
  path(g, o);
  g.stroke();
  if (c.mat) matRings(g, o, c.mat);
  if (c.kind === 'tramp') {
    /* the pad: a stitched seam round it and a sheen */
    g.save();
    g.translate(p.x, p.y);
    g.rotate((p.a * Math.PI) / 180);
    const w = b.k === 'bar' ? b.w : 2, h = b.k === 'bar' ? b.h : 0.35;
    g.setLineDash([0.07, 0.06]);
    g.strokeStyle = 'rgba(230,255,240,0.7)';
    g.lineWidth = 0.025;
    g.strokeRect(-w / 2 + 0.09, -h / 2 + 0.08, w - 0.18, h - 0.16);
    g.setLineDash([]);
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.fillRect(-w / 2, -h / 2, w, h * 0.35);
    g.restore();
  }
  g.restore();
  g.strokeStyle = look ? look.edge : 'rgba(40,24,10,0.85)';
  g.lineWidth = 0.05;
  path(g, o);
  g.stroke();
  lines(g, o, 0.12, WOOD);
  /* a hinge's pin */
  if (fam === 'hinge') {
    pin(g, c.x, c.y, 0.16, BRASS, '#7a5a1c');
    const lim = ctLim(c);
    if (lim) {
      /* its limits: two ticks at the arc's ends */
      const r = 0.42;
      g.strokeStyle = 'rgba(226,184,90,0.55)';
      g.lineWidth = 0.04;
      g.beginPath();
      g.arc(c.x, c.y, r, ((c.angle + lim[0]) * Math.PI) / 180, ((c.angle + lim[1]) * Math.PI) / 180);
      g.stroke();
    }
  }
}

/* A wooden crate w × h centred on 0, 0 (already turned): boards across, a frame round them, a brace corner to corner,
   nails at the corners, lit from the top left. look: normal or light wood. */
function drawWoodCrate(g: CanvasRenderingContext2D, w: number, h: number, look: { fill: string; edge: string; hi: string }) {
  const x0 = -w / 2, y0 = -h / 2, f = Math.min(w, h) * 0.16;
  g.fillStyle = look.fill;
  g.fillRect(x0, y0, w, h);
  /* the boards: alternate shades, a seam between */
  const n = Math.max(2, Math.round(h / 0.3));
  for (let k = 0; k < n; k++) {
    const by = y0 + (h * k) / n;
    g.fillStyle = k % 2 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)';
    g.fillRect(x0, by, w, h / n);
    if (k) {
      g.fillStyle = 'rgba(40,22,8,0.45)';
      g.fillRect(x0, by - 0.012, w, 0.024);
    }
  }
  /* the brace, under the frame */
  g.save();
  g.beginPath();
  g.rect(x0 + f, y0 + f, w - 2 * f, h - 2 * f);
  g.clip();
  g.strokeStyle = look.edge;
  g.lineWidth = f * 1.15;
  g.lineCap = 'butt';
  g.beginPath();
  g.moveTo(x0 + f * 0.6, y0 + h - f * 0.6);
  g.lineTo(x0 + w - f * 0.6, y0 + f * 0.6);
  g.stroke();
  g.strokeStyle = look.fill;
  g.lineWidth = f * 0.85;
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = f * 0.2;
  g.stroke();
  g.restore();
  /* the frame: four boards round the edge, lit on the top and left */
  g.strokeStyle = look.fill;
  g.lineWidth = f;
  g.strokeRect(x0 + f / 2, y0 + f / 2, w - f, h - f);
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.fillRect(x0, y0, w, f * 0.35);
  g.fillRect(x0, y0, f * 0.35, h);
  g.fillStyle = 'rgba(0,0,0,0.2)';
  g.fillRect(x0, y0 + h - f * 0.35, w, f * 0.35);
  g.fillRect(x0 + w - f * 0.35, y0, f * 0.35, h);
  g.strokeStyle = look.edge;
  g.lineWidth = 0.025;
  g.strokeRect(x0 + f, y0 + f, w - 2 * f, h - 2 * f);
  /* nails */
  g.fillStyle = '#3a3026';
  for (const [nx, ny] of [[x0 + f / 2, y0 + f / 2], [x0 + w - f / 2, y0 + f / 2], [x0 + f / 2, y0 + h - f / 2], [x0 + w - f / 2, y0 + h - f / 2]]) {
    g.beginPath();
    g.arc(nx, ny, f * 0.17, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = look.edge;
  g.lineWidth = 0.05;
  g.strokeRect(x0, y0, w, h);
}
/* A heavy crate: a steel box with corner plates, rivets and a pressed X, brushed */
function drawSteelCrate(g: CanvasRenderingContext2D, w: number, h: number) {
  const x0 = -w / 2, y0 = -h / 2, f = Math.min(w, h) * 0.17;
  const gr = g.createLinearGradient(x0, y0, x0 + w, y0 + h);
  gr.addColorStop(0, '#aab3c2');
  gr.addColorStop(0.5, '#7d8799');
  gr.addColorStop(1, '#4d5566');
  g.fillStyle = gr;
  g.fillRect(x0, y0, w, h);
  g.save();
  g.beginPath();
  g.rect(x0, y0, w, h);
  g.clip();
  brushed(g, x0, y0, w, h);
  /* the pressed X */
  g.lineCap = 'butt';
  for (const [lw, st] of [[f * 0.7, 'rgba(20,24,32,0.35)'], [f * 0.35, 'rgba(255,255,255,0.22)']] as const) {
    g.strokeStyle = st;
    g.lineWidth = lw;
    g.beginPath();
    g.moveTo(x0 + f, y0 + f); g.lineTo(x0 + w - f, y0 + h - f);
    g.moveTo(x0 + w - f, y0 + f); g.lineTo(x0 + f, y0 + h - f);
    g.stroke();
  }
  g.restore();
  /* corner plates and rivets */
  for (const [sx, sy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const cx = x0 + sx * (w - f * 1.6), cy = y0 + sy * (h - f * 1.6);
    g.fillStyle = '#3c4352';
    g.fillRect(cx, cy, f * 1.6, f * 1.6);
    g.fillStyle = '#d5dbe6';
    g.beginPath();
    g.arc(cx + f * 0.8, cy + f * 0.8, f * 0.28, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = '#2b303b';
  g.lineWidth = 0.05;
  g.strokeRect(x0, y0, w, h);
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = 0.03;
  g.beginPath();
  g.moveTo(x0 + 0.04, y0 + h - 0.04); g.lineTo(x0 + 0.04, y0 + 0.04); g.lineTo(x0 + w - 0.04, y0 + 0.04);
  g.stroke();
}
/* A round crate seen from above: a barrel's lid, staves round the rim, two iron hoops, a bung */
function drawBarrelTop(g: CanvasRenderingContext2D, r: number, look: { fill: string; edge: string; hi: string }) {
  const steel = look === MAT_LOOK.steel;
  const gr = g.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
  gr.addColorStop(0, steel ? '#c3cad6' : look.hi);
  gr.addColorStop(1, look.fill);
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  /* staves: short lines round the rim */
  g.strokeStyle = steel ? 'rgba(20,26,36,0.3)' : 'rgba(60,32,12,0.4)';
  g.lineWidth = 0.025;
  g.beginPath();
  const n = Math.max(10, Math.round(r * 18));
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    g.moveTo(Math.cos(a) * r * 0.8, Math.sin(a) * r * 0.8);
    g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  g.stroke();
  /* the lid's boards */
  g.save();
  g.beginPath();
  g.arc(0, 0, r * 0.74, 0, Math.PI * 2);
  g.clip();
  g.strokeStyle = steel ? 'rgba(20,26,36,0.25)' : 'rgba(60,32,12,0.35)';
  g.lineWidth = 0.022;
  g.beginPath();
  for (let y = -r; y < r; y += r * 0.36) { g.moveTo(-r, y); g.lineTo(r, y); }
  g.stroke();
  g.restore();
  /* the hoops */
  for (const [rr, lw] of [[r * 0.97, 0.06], [r * 0.76, 0.045]] as const) {
    g.strokeStyle = IRON;
    g.lineWidth = lw;
    g.beginPath();
    g.arc(0, 0, rr - lw / 2, 0, Math.PI * 2);
    g.stroke();
  }
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = 0.025;
  g.beginPath();
  g.arc(0, 0, r * 0.95, Math.PI * 1.05, Math.PI * 1.55);
  g.stroke();
  /* the bung */
  g.fillStyle = steel ? '#3c4352' : WOOD_LO;
  g.beginPath();
  g.arc(r * 0.3, r * 0.2, r * 0.1, 0, Math.PI * 2);
  g.fill();
}

const gravityOf = (m: ParsedMap | Contraption[]) => (Array.isArray(m) ? 0 : m.gravity);
const IRON = '#2b303b', IRON_HI = '#8e98ab', IRON_LO = '#161a22';
/* an anvil in its own frame (w × h, the top up): a broad face with a horn, a waist, a foot */
function anvilPath(g: CanvasRenderingContext2D, w: number, h: number) {
  const x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h / 2, face = h * 0.36;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y0);
  g.lineTo(x1, y0 + face);
  g.lineTo(x1 - w * 0.22, y0 + face * 1.15);
  g.lineTo(x1 - w * 0.3, y1 - h * 0.22);
  g.lineTo(x1 - w * 0.12, y1);
  g.lineTo(x0 + w * 0.2, y1);
  g.lineTo(x0 + w * 0.36, y1 - h * 0.22);
  g.lineTo(x0 + w * 0.3, y0 + face * 1.15);
  g.quadraticCurveTo(x0 + w * 0.05, y0 + face * 1.1, x0, y0 + face * 0.3);
  g.closePath();
}
function drawAnvil(g: CanvasRenderingContext2D, c: Contraption, x: number, y: number, a: number, alpha = 1) {
  const b = c.body?.k === 'bar' ? c.body : { w: 1.4, h: 0.9 };
  g.save();
  g.globalAlpha *= alpha;
  g.translate(x, y);
  g.rotate((a * Math.PI) / 180);
  anvilPath(g, b.w, b.h);
  const gr = g.createLinearGradient(0, -b.h / 2, 0, b.h / 2);
  gr.addColorStop(0, c.deadly ? '#5a2a30' : '#4a5263');
  gr.addColorStop(1, IRON_LO);
  g.fillStyle = gr;
  g.fill();
  g.strokeStyle = c.deadly ? '#ff5a68' : IRON_HI;
  g.lineWidth = 0.05;
  g.stroke();
  /* the face's shine */
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = 0.06;
  g.beginPath();
  g.moveTo(-b.w / 2 + 0.12, -b.h / 2 + 0.08);
  g.lineTo(b.w / 2 - 0.12, -b.h / 2 + 0.08);
  g.stroke();
  g.restore();
}
/* An anvil object (objects.ts 'anvil', a heavy metal prop). Top-down, seen from above: the broad base and its four
   feet under the face, the face with its hardy hole and the horn tapering to its point, all brushed steel. Side on
   (a gravity map): its profile, the shape it plays as. o: its outline where it is now. */
function drawAnvilProp(g: CanvasRenderingContext2D, c: Contraption, p: CtPose, o: Outline, side: boolean) {
  const b = c.body?.k === 'cad' ? c.body.node.path ?? [] : [];
  let w = 0, h = 0;
  for (const cmd of b) if (cmd[0] === 'L' || cmd[0] === 'M') { w = Math.max(w, Math.abs(cmd[1]) * 2); h = Math.max(h, Math.abs(cmd[2]) * 2); }
  if (!w || !h) return;
  /* a soft shadow under it */
  g.save();
  g.translate(0.06, 0.08);
  g.fillStyle = 'rgba(0,0,0,0.32)';
  path(g, o);
  g.fill();
  g.restore();
  drawAnvilAt(g, p.x, p.y, p.a, w, h, side);
}
/* an anvil w × h at (x, y), turned a degrees (the editor's palette icon too) */
export function drawAnvilAt(g: CanvasRenderingContext2D, x: number, y: number, a: number, w: number, h: number, side: boolean) {
  g.save();
  g.translate(x, y);
  g.rotate((a * Math.PI) / 180);
  const L = MAT_LOOK.metal;
  const poly = (pts: [number, number][]) => {
    g.beginPath();
    g.moveTo(pts[0][0] * w, pts[0][1] * h);
    for (const q of pts.slice(1)) g.lineTo(q[0] * w, q[1] * h);
    g.closePath();
  };
  if (side) {
    /* the profile, lit from above: face bright, body darker toward the foot */
    poly([[-0.5, -0.5], [0.5, -0.5], [0.5, -0.32], [0.28, -0.26], [0.2, 0.28], [0.38, 0.5], [-0.3, 0.5], [-0.14, 0.28], [-0.2, -0.26], [-0.4, -0.3], [-0.5, -0.4]]);
    const gr = g.createLinearGradient(0, -h / 2, 0, h / 2);
    gr.addColorStop(0, '#a9b2c0');
    gr.addColorStop(0.35, '#6c7586');
    gr.addColorStop(1, '#3b414d');
    g.fillStyle = gr;
    g.fill();
    g.save();
    g.clip();
    brushed(g, -w / 2, -h / 2, w, h);
    g.restore();
    g.strokeStyle = L.edge;
    g.lineWidth = 0.05;
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.lineWidth = 0.05;
    g.beginPath();
    g.moveTo(-w * 0.46, -h * 0.47);
    g.lineTo(w * 0.47, -h * 0.47);
    g.stroke();
  } else {
    /* the base under the face: four splayed feet at its corners, the waist between them, shaded darker than the face */
    poly([[-0.5, -0.5], [-0.3, -0.5], [-0.22, -0.38], [-0.02, -0.38], [0.06, -0.5], [0.16, -0.5], [0.16, 0.5], [0.06, 0.5], [-0.02, 0.38], [-0.22, 0.38], [-0.3, 0.5], [-0.5, 0.5]]);
    const bg = g.createLinearGradient(0, -h / 2, 0, h / 2);
    bg.addColorStop(0, '#6d7686');
    bg.addColorStop(0.5, '#4a5261');
    bg.addColorStop(1, '#3a414e');
    g.fillStyle = bg;
    g.fill();
    g.strokeStyle = L.edge;
    g.lineWidth = 0.045;
    g.stroke();
    /* the face and the horn, narrower than the base: brushed steel, lit toward the top left */
    poly([[-0.46, -0.3], [0.16, -0.3], [0.27, -0.24], [0.5, -0.04], [0.5, 0.04], [0.27, 0.24], [0.16, 0.3], [-0.46, 0.3]]);
    const gr = g.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
    gr.addColorStop(0, '#c3cad6');
    gr.addColorStop(0.5, L.fill);
    gr.addColorStop(1, '#5f6878');
    g.fillStyle = gr;
    g.fill();
    g.save();
    g.clip();
    brushed(g, -w / 2, -h / 2, w, h);
    /* the step where the horn starts, and the hardy and pritchel holes in the heel */
    g.strokeStyle = 'rgba(20,26,36,0.45)';
    g.lineWidth = 0.03;
    g.beginPath();
    g.moveTo(0.16 * w, -0.3 * h);
    g.lineTo(0.16 * w, 0.3 * h);
    g.stroke();
    g.fillStyle = '#1d222b';
    const s = Math.min(w, h) * 0.13;
    g.fillRect(-0.38 * w - s / 2, -s / 2, s, s);
    g.beginPath();
    g.arc(-0.24 * w, 0, s * 0.32, 0, Math.PI * 2);
    g.fill();
    g.restore();
    g.strokeStyle = L.edge;
    g.lineWidth = 0.045;
    g.stroke();
    /* the face's lit rim */
    g.strokeStyle = 'rgba(255,255,255,0.5)';
    g.lineWidth = 0.035;
    g.beginPath();
    g.moveTo(-0.44 * w, -0.27 * h);
    g.lineTo(0.15 * w, -0.27 * h);
    g.lineTo(0.26 * w, -0.22 * h);
    g.stroke();
  }
  g.restore();
}

/* An anvil dropper: its clamp at the anchor, and the anvil (held in it, falling, or down). Top-down the anvil is above
   the map until it drops: a shadow grows where it will land, then it slams down and sits there as a block. */
function drawDropper(g: CanvasRenderingContext2D, c: Contraption, p: CtPose, t: number, gravity: number) {
  const [ph, t0] = p.drop ?? [0, 0];
  const b = c.body?.k === 'bar' ? c.body : { w: 1.4, h: 0.9 };
  /* the clamp: two jaws on a bar */
  g.save();
  g.translate(c.x, c.y);
  g.fillStyle = IRON;
  g.strokeStyle = IRON_HI;
  g.lineWidth = 0.04;
  const jw = b.w / 2 + 0.18, top = -b.h / 2 - 0.22;
  g.fillRect(-jw, top, jw * 2, 0.16);
  g.strokeRect(-jw, top, jw * 2, 0.16);
  const open = ph ? 0.18 : 0;
  for (const s of [-1, 1]) {
    g.save();
    g.translate(s * (jw - 0.06), top + 0.16);
    g.rotate(s * open * 2);
    g.fillRect(-0.06, 0, 0.12, 0.34);
    g.strokeRect(-0.06, 0, 0.12, 0.34);
    g.restore();
  }
  g.restore();
  if (gravity) {
    drawAnvil(g, c, p.x, p.y, p.a);
    return;
  }
  if (ph === 0) {
    /* above the map: a faint anvil in the clamp, and a dashed ring where it'll come down */
    drawAnvil(g, c, c.x, c.y, c.angle, 0.35);
    g.save();
    g.strokeStyle = c.deadly ? 'rgba(255,90,104,0.5)' : 'rgba(220,230,255,0.35)';
    g.setLineDash([0.12, 0.12]);
    g.lineWidth = 0.04;
    g.beginPath();
    g.arc(c.x, c.y, Math.hypot(b.w, b.h) / 2 + 0.1, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  } else if (ph === 1) {
    /* falling: its shadow grows and darkens until it lands */
    const k = Math.max(0, Math.min(1, (t - t0) / ANVIL_FALL));
    g.save();
    g.fillStyle = `rgba(0,0,0,${0.15 + 0.45 * k})`;
    g.beginPath();
    g.ellipse(c.x, c.y, (b.w / 2 + 0.1) * (0.4 + 0.6 * k), (b.h / 2 + 0.1) * (0.4 + 0.6 * k), (c.angle * Math.PI) / 180, 0, Math.PI * 2);
    g.fill();
    g.restore();
    /* the anvil itself, coming down: big and faint far up, its true size as it lands */
    drawAnvil(g, c, c.x, c.y - (1 - k) * 2.2, c.angle, 0.3 + 0.7 * k);
  } else drawAnvil(g, c, p.x, p.y, p.a);
}
/* ---------- the cannonball launcher ---------- */
/* Each launcher's last frame (by its contraption): where its cannonballs were, and when it last fired (a cannonball
   that wasn't out, or that jumped back to the muzzle, is a new shot). Client looks only. */
const guns = new WeakMap<Contraption, { prev: [number, number][]; at: number }>();
const KICK = 0.36, FLASH_S = 0.1, RELOAD = 0.45;
/* the gun's size for its cannonball (r 0.45 is 1), clamped so no setting draws a gun that covers the floor */
export const launcherScale = (c: Contraption) => Math.max(0.6, Math.min(2.5, (c.body?.k === 'disc' ? c.body.r : 0.45) / 0.45));
/* A launcher's moment: s since it last fired (Infinity: not lately) and, on a timer, s until the next shot (Infinity
   on a button). Shared with the 3D view (view3d/cannons3d.ts), which calls it on the same frame's poses. */
export function launcherState(c: Contraption, p: CtPose, t: number, nowSec: number, live: boolean): { since: number; until: number } {
  const r = c.body?.k === 'disc' ? c.body.r : 0.45, go = r + 0.6;
  const st = guns.get(c) ?? { prev: [], at: -1e9 };
  guns.set(c, st);
  const shots = p.shots ?? [];
  if (live) {
    for (let k = 0; k < shots.length; k++) {
      const [x, y] = shots[k], q = st.prev[k];
      if (x !== x) continue;
      const near = Math.hypot(x - c.x, y - c.y) < go + 0.9;
      if (near && (!q || q[0] !== q[0] || Math.hypot(q[0] - x, q[1] - y) > 1.2)) st.at = nowSec;
    }
    st.prev = shots.map((s) => [s[0], s[1]]);
  }
  /* (the clock went back, a replay seeking: forget it) */
  if (st.at > nowSec + 0.05) st.at = -1e9;
  const trig = c.trig ?? (c.wire ? 'button' : 'timer');
  let until = Infinity;
  if (trig === 'timer') {
    const P = Math.max(1, Math.round((c.period ?? CT.launcher.dflt.period!) * 60));
    const since = (((t - Math.round((c.phase ?? 0) * 60)) % P) + P) % P;
    until = (P - since) / 60;
  }
  return { since: nowSec - st.at, until };
}
/* A cannonball launcher: a field gun on a wooden carriage (top-down: cheeks, wheels on an axle, the trail behind;
   side on, on a gravity map: the carriage and a wheel under the trunnions) with a cast barrel along its angle and a
   cannonball sitting in its mouth while loaded. In a game (fx): on a timer, the fuse fizzes for the last moment
   before a shot and the bore glows; firing, the gun kicks back and rolls home, the muzzle flashes and smoke puffs
   out, the mouth stays empty until it reloads. Then its cannonballs in flight. */
function drawLauncher(g: CanvasRenderingContext2D, c: Contraption, p: CtPose, t: number, nowSec: number, side: boolean, inView: (x: number, y: number, pad?: number) => boolean, fx?: CtFx) {
  const r = c.body?.k === 'disc' ? c.body.r : 0.45, S = launcherScale(c);
  const ang = (c.angle * Math.PI) / 180, ux = Math.cos(ang), uy = Math.sin(ang);
  const live = !!fx, quiet = !fx || fx.quiet;
  const { since, until } = launcherState(c, p, t, nowSec, live);
  /* cannonballs in flight, under the gun so a fresh one comes out of its mouth (a 3D view: their shadows; the balls
     stand up there) */
  for (const [x, y] of p.shots ?? []) {
    if (x !== x || !inView(x, y, r + 0.5)) continue;
    drawCannonball(g, x, y, r, !!fx?.floor);
  }
  if (inView(c.x, c.y, 2.5 * S)) {
    const kickK = !quiet && since >= 0 && since < KICK ? (1 - since / KICK) ** 2 : 0;
    const kick = 0.24 * S * kickK;
    const warm = live && until < 0.7 ? 1 - until / 0.7 : 0;
    const shiver = !quiet && until < 0.14 ? Math.sin(nowSec * 95) * 0.018 * S : 0;
    const loaded = !live ? 1 : since < 0.12 ? 0 : since < RELOAD ? Math.min(1, (since - 0.12) / (RELOAD - 0.12)) : 1;
    if (fx?.floor) {
      /* a 3D view stands the gun up (view3d/cannons3d.ts): its shadow only */
      g.save();
      g.translate(c.x - ux * kick * 0.6 + 0.08 * S, c.y - uy * kick * 0.6 + 0.12 * S);
      g.scale(S, S);
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.beginPath();
      g.ellipse(0, 0, 1.0, 0.85, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    } else {
      g.save();
      g.translate(c.x, c.y);
      g.scale(S, S);
      if (side) carriageSide(g, ang, -kick * 0.6 / S);
      else carriageTop(g, ang, -kick * 0.6 / S);
      /* the barrel, kicked back further than the carriage */
      g.save();
      barrelFrame(g, (-ux * kick) / S + shiver, (-uy * kick) / S, ang);
      barrelShadow(g, LAUNCH_BARREL, ang, side ? 0.05 : 0.1);
      drawBarrel(g, LAUNCH_BARREL, { glow: warm > 0.6 ? (warm - 0.6) / 0.4 : 0, loaded });
      /* the fuse at the touch hole, fizzing before a shot */
      if (warm > 0) drawSpark(g, LAUNCH_BARREL.x0 + 0.16, 0, 0.34, warm, quiet ? 0.7 : 0.5 + 0.5 * Math.abs(Math.sin(nowSec * 41 + c.x)));
      g.restore();
      g.restore();
    }
    if (!quiet && !fx?.floor && since >= 0) {
      const mx = c.x + ux * LAUNCH_BARREL.x1 * S, my = c.y + uy * LAUNCH_BARREL.x1 * S;
      if (since < FLASH_S) drawMuzzleFlash(g, mx + ux * 0.05 * S, my + uy * 0.05 * S, ang, 0.6 * S, 1 - since / FLASH_S);
      drawSmoke(g, mx, my, ang, since, 1, S);
    }
  }
}
/* the top-down carriage, in the gun's frame (1 = a gun for r 0.45), slid back by `back` tiles: the trail behind, the
   axle and two wheels under two wooden cheeks, trunnion caps holding the barrel */
function carriageTop(g: CanvasRenderingContext2D, ang: number, back: number) {
  g.save();
  g.rotate(ang);
  if (Math.cos(ang) < -0.02) g.scale(1, -1);
  g.translate(back, 0);
  /* its shadow: under the wheels and the trail */
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (const s of [-1, 1]) {
    roundedRect(g, -0.36 + 0.07, s * 0.68 - 0.11 + 0.1, 0.8, 0.22, 0.1);
    g.fill();
  }
  g.beginPath();
  g.moveTo(-0.3 + 0.07, -0.3 + 0.1); g.lineTo(-1.36 + 0.07, -0.13 + 0.1); g.lineTo(-1.36 + 0.07, 0.13 + 0.1); g.lineTo(-0.3 + 0.07, 0.3 + 0.1);
  g.closePath();
  g.fill();
  /* the trail: a tapered wooden beam back to an iron shoe */
  g.beginPath();
  g.moveTo(-0.3, -0.3); g.lineTo(-1.28, -0.14); g.quadraticCurveTo(-1.4, 0, -1.28, 0.14); g.lineTo(-0.3, 0.3);
  g.closePath();
  g.fillStyle = WOOD;
  g.fill();
  g.strokeStyle = WOOD_LO;
  g.lineWidth = 0.045;
  g.stroke();
  g.strokeStyle = 'rgba(255,230,190,0.4)';
  g.lineWidth = 0.03;
  g.beginPath();
  g.moveTo(-0.9, -0.17); g.lineTo(-1.24, -0.1);
  g.moveTo(-0.9, 0.09); g.lineTo(-1.24, 0.05);
  g.stroke();
  g.fillStyle = IRON;
  g.beginPath();
  g.moveTo(-1.22, -0.13); g.quadraticCurveTo(-1.42, 0, -1.22, 0.13);
  g.closePath();
  g.fill();
  /* the handspike ring at the trail's end */
  g.strokeStyle = IRON_HI;
  g.lineWidth = 0.035;
  g.beginPath();
  g.arc(-1.1, 0, 0.06, 0, Math.PI * 2);
  g.stroke();
  /* the axle */
  g.fillStyle = IRON_LO;
  g.fillRect(-0.06, -0.72, 0.12, 1.44);
  /* the wheels (seen from above: an iron tire, the wooden wheel's rim and spokes between) */
  for (const s of [-1, 1]) {
    const y0 = s * 0.68;
    g.fillStyle = IRON;
    roundedRect(g, -0.4, y0 - 0.11, 0.8, 0.22, 0.1);
    g.fill();
    g.fillStyle = WOOD;
    roundedRect(g, -0.34, y0 - 0.07, 0.68, 0.14, 0.05);
    g.fill();
    g.strokeStyle = WOOD_LO;
    g.lineWidth = 0.035;
    g.beginPath();
    for (const x of [-0.2, 0, 0.2]) { g.moveTo(x, y0 - 0.065); g.lineTo(x, y0 + 0.065); }
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.3)';
    g.fillRect(-0.32, y0 - 0.095, 0.64, 0.03);
    g.strokeStyle = '#0c0f14';
    g.lineWidth = 0.03;
    roundedRect(g, -0.4, y0 - 0.11, 0.8, 0.22, 0.1);
    g.stroke();
    pin(g, 0, y0 + s * 0.13, 0.05, IRON_HI, IRON);
  }
  /* the cheeks: two wooden sides the barrel rests between, bolted */
  for (const s of [-1, 1]) {
    const y0 = s > 0 ? 0.38 : -0.53;
    g.fillStyle = WOOD;
    roundedRect(g, -0.5, y0, 0.98, 0.15, 0.05);
    g.fill();
    g.fillStyle = 'rgba(255,230,190,0.35)';
    g.fillRect(-0.46, y0 + 0.022, 0.9, 0.035);
    g.strokeStyle = WOOD_LO;
    g.lineWidth = 0.035;
    roundedRect(g, -0.5, y0, 0.98, 0.15, 0.05);
    g.stroke();
    g.fillStyle = IRON_HI;
    for (const x of [-0.4, 0.38]) { g.beginPath(); g.arc(x, y0 + 0.075, 0.028, 0, Math.PI * 2); g.fill(); }
  }
  g.restore();
}
/* side on (a gravity map): the carriage stays upright under the trunnions whichever way the barrel points */
function carriageSide(g: CanvasRenderingContext2D, ang: number, back: number) {
  g.save();
  const dir = Math.cos(ang) < -0.02 ? -1 : 1;
  g.scale(dir, 1);
  g.translate(back * Math.abs(Math.cos(ang)), 0);
  /* the cheek: a stepped wooden side from the trunnions down and back to the trail on the floor */
  g.beginPath();
  g.moveTo(0.32, -0.08); g.lineTo(0.42, 0.42); g.lineTo(-1.0, 0.62); g.lineTo(-1.04, 0.5); g.lineTo(-0.5, 0.22); g.lineTo(-0.3, -0.12);
  g.closePath();
  const wg = g.createLinearGradient(0, -0.1, 0, 0.62);
  wg.addColorStop(0, WOOD_HI);
  wg.addColorStop(1, WOOD_LO);
  g.fillStyle = wg;
  g.fill();
  g.strokeStyle = '#3e2714';
  g.lineWidth = 0.04;
  g.stroke();
  /* the wheel: iron tire, wooden spokes, hub */
  const wy = 0.4, wr = 0.36;
  g.fillStyle = IRON;
  g.beginPath();
  g.arc(0.05, wy, wr, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = WOOD_LO;
  g.beginPath();
  g.arc(0.05, wy, wr - 0.07, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = WOOD_HI;
  g.lineWidth = 0.05;
  g.beginPath();
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    g.moveTo(0.05 + Math.cos(a) * 0.08, wy + Math.sin(a) * 0.08);
    g.lineTo(0.05 + Math.cos(a) * (wr - 0.08), wy + Math.sin(a) * (wr - 0.08));
  }
  g.stroke();
  pin(g, 0.05, wy, 0.08, IRON_HI, IRON);
  g.restore();
}
function roundedRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function drawGlass(g: CanvasRenderingContext2D, c: Contraption, p: CtPose, o: Outline, nowSec: number, light = false) {
  if (p.broken) {
    /* shards' ghost: a faint dashed outline where it will regrow */
    g.strokeStyle = light ? 'rgba(40,120,170,0.45)' : 'rgba(200,240,255,0.35)';
    g.lineWidth = 0.04;
    g.setLineDash([0.08, 0.12]);
    path(g, o);
    g.stroke();
    return;
  }
  path(g, o);
  /* (a light floor: a deeper tint and a blue edge, or it would vanish) */
  g.fillStyle = light ? 'rgba(90,175,225,0.38)' : GLASS;
  g.fill('evenodd');
  g.save();
  g.clip('evenodd');
  /* a glint sliding across now and then */
  const ph = ((nowSec * 0.35 + c.x * 0.07) % 1) * 6 - 1.5;
  const [co, si] = turnOf(c.angle);
  g.strokeStyle = 'rgba(255,255,255,0.45)';
  g.lineWidth = 0.12;
  g.beginPath();
  g.moveTo(c.x + co * ph - si * 1.2 + co * 0.6, c.y + si * ph + co * 1.2 + si * 0.6);
  g.lineTo(c.x + co * ph + si * 1.2 - co * 0.6, c.y + si * ph - co * 1.2 - si * 0.6);
  g.stroke();
  g.restore();
  g.strokeStyle = light ? 'rgba(30,110,160,0.9)' : GLASS_EDGE;
  g.lineWidth = 0.05;
  path(g, o);
  g.stroke();
}

function drawBridge(g: CanvasRenderingContext2D, c: Contraption, p: CtPose, col: CtColors) {
  const planks = p.planks;
  if (!planks?.length) return;
  const th = bodyOf(c).k === 'bar' ? (bodyOf(c) as { h: number }).h : 0.3;
  /* the ropes along the top, end to end through every joint */
  g.save();
  g.strokeStyle = '#d8c39a';
  g.lineWidth = 0.06;
  g.beginPath();
  g.moveTo(planks[0][0], planks[0][1]);
  for (const [x, y, a, L] of planks) {
    const [co, si] = turnOf(a);
    g.lineTo(x + co * L, y + si * L);
  }
  g.stroke();
  for (const [x, y, a, L] of planks) {
    g.save();
    g.translate(x, y);
    g.rotate((a * Math.PI) / 180);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0.06, -th / 2 + 0.07, L - 0.06, th);
    g.fillStyle = WOOD;
    g.fillRect(0.03, -th / 2, L - 0.06, th);
    g.fillStyle = 'rgba(255,230,190,0.35)';
    g.fillRect(0.05, -th / 2 + 0.02, L - 0.1, th * 0.22);
    g.fillStyle = 'rgba(60,32,12,0.3)';
    g.fillRect(0.05, th * 0.12, L - 0.1, 0.02);
    g.strokeStyle = WOOD_LO;
    g.lineWidth = 0.04;
    g.strokeRect(0.03, -th / 2, L - 0.06, th);
    g.fillStyle = '#3a3026';
    for (const nx of [0.12, L - 0.12]) { g.beginPath(); g.arc(nx, 0, 0.025, 0, Math.PI * 2); g.fill(); }
    g.restore();
  }
  /* posts at both ends */
  for (const [x, y] of [[c.x, c.y], [c.ex ?? c.x, c.ey ?? c.y]]) pin(g, x, y, 0.16, BRASS, '#7a5a1c');
  g.restore();
  void col;
}
