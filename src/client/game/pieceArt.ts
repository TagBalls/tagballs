/* Art for the motion pieces (shared/pieces.ts): the loop-de-loop's track, the cannon's base and turning barrel with its
   charge and aim guide, the spring and the fan. Static parts go in the map layer (render.ts drawStatic); the rest is
   drawn each frame. Loops, springs and fans are drawn on top-down maps too (faded), so the editor shows where they are. */
import { LOOP_BOOST_CHAR, LOOP_PLAIN_CHAR, CANNON_CHAR, SPRING_CHAR, FAN_CHAR, LOOP_SIZES, PIECE, aimVec, piecesOf, shotSpeed } from '../../shared/simData/pieces';
import { CANNON_STAY_LIVE } from '../../shared/cannonSpinLive';
import type { ParsedMap } from '../../shared/map';
import type { BallView } from './client';
import { drawGravityStatic, drawGravityUnder } from './gravityArt';
import { PIECE_BARREL, SMOKE, barrelFrame, barrelShadow, drawBarrel, drawMuzzleFlash, drawSmoke } from './cannonArt';

interface ArtLoop { x: number; y: number; cx: number; cy: number; R: number; boost: boolean }
interface ArtCannon { n: number; cx: number; cy: number; aim0: number }
/* springs and fans: x, y and their way (pieceOpts dir, eighths of a turn from →; 6 is up) */
interface Art { loops: ArtLoop[]; cannons: ArtCannon[]; springs: [number, number, number][]; fans: [number, number, number][] }
const cache = new WeakMap<ParsedMap, Art | null>();
/* the pieces as drawn: read from the chars, whatever the gravity (cannon numbers match pieces.ts) */
function artOf(m: ParsedMap): Art | null {
  if (cache.has(m)) return cache.get(m)!;
  const a: Art = { loops: [], cannons: [], springs: [], fans: [] };
  /* a layer of a multi-layer map: its cannons are numbered after the layers below it's (as pieces.ts numbers them) */
  const li = m.layers ? m.layers.indexOf(m) : 0;
  let n0 = 0;
  for (let i = 0; i < li; i++) n0 += artOf(m.layers![i])?.cannons.length ?? 0;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const c = m.grid[y][x];
    if (c !== LOOP_BOOST_CHAR && c !== LOOP_PLAIN_CHAR && c !== CANNON_CHAR && c !== SPRING_CHAR && c !== FAN_CHAR) continue;
    const o = m.def.pieceOpts?.[`${x},${y}`];
    if (c === CANNON_CHAR) a.cannons.push({ n: n0 + a.cannons.length + 1, cx: x + 0.5, cy: y + 0.5, aim0: ((o?.dir ?? 6) * PIECE.aimSteps) / 8 });
    else if (c === SPRING_CHAR) a.springs.push([x, y, o?.dir ?? 6]);
    else if (c === FAN_CHAR) a.fans.push([x, y, o?.dir ?? 6]);
    else {
      const size = o?.size && (LOOP_SIZES as readonly number[]).includes(o.size) ? o.size : LOOP_SIZES[0];
      a.loops.push({ x, y, cx: x + 0.5, cy: y + 1 - size / 2, R: size / 2, boost: c === LOOP_BOOST_CHAR });
    }
  }
  /* free cannons (shared/objects.ts), on this layer, numbered as pieces.ts numbers them */
  const root = m.layers?.[0] ?? m;
  for (const c of piecesOf(root)?.cannons ?? []) if (c.obj && (c.fl ?? 0) === li) a.cannons.push({ n: c.n, cx: c.cx, cy: c.cy, aim0: c.aim0 });
  const out = a.loops.length || a.cannons.length || a.springs.length || a.fans.length ? a : null;
  cache.set(m, out);
  return out;
}
/* a turned spring's or fan's art: the upright drawing turned about its tile's middle */
function turned(g: CanvasRenderingContext2D, x: number, y: number, dir: number) {
  if (dir === 6) return;
  g.translate(x + 0.5, y + 0.5);
  g.rotate(((dir - 6) * Math.PI) / 4);
  g.translate(-x - 0.5, -y - 0.5);
}
/* how far a fan's column runs (tiles, from its own tile up its way) */
function fanLen(m: ParsedMap, x: number, y: number) {
  const f = piecesOf(m)?.fans.find((q) => q.x === x && q.y === y);
  return f?.len !== undefined ? f.len : f ? y + 1 - f.top : PIECE.fanReach;
}
/* maps a game renderer draws: their barrels turn live, so the map layer leaves them out (previews and the editor
   draw each barrel at its first aim) */
const live = new WeakSet<ParsedMap>();
export const markLivePieces = (m: ParsedMap) => live.add(m);
/* cannon-keep: each cannon's kept aim by its number, from the latest snapshot's cannon aim block (protocol.ts
   SNAP_CANNON_AIM_MARK); a cannon not in it is on its first aim. One game draws at a time */
let keptAims: ReadonlyMap<number, number> = new Map();
export const setKeptAims = (m: ReadonlyMap<number, number>) => {
  keptAims = m;
};
export const keptAim = (n: number, aim0: number) => keptAims.get(n) ?? aim0;

const STEEL = '#3b4660', STEEL_HI = '#cfe0ff', BOOST = '#ff9a2e', FAN_C = '#7fd8ff';
const TAU = Math.PI * 2;

/* ---------- the map layer ---------- */
export function drawPiecesStatic(g: CanvasRenderingContext2D, m: ParsedMap, X0: number, Y0: number, X1: number, Y1: number, fine: boolean) {
  /* zones, rails, kickers and magnet walls (gravityArt.ts) */
  drawGravityStatic(g, m, X0, Y0, X1, Y1, fine);
  const a = artOf(m);
  if (!a) return;
  const faded = !m.gravity;
  /* a palette icon (a 3 × 3 map round one tile): the loop drawn small, inside its tile */
  if (m.w * m.h <= 9) for (const l of a.loops) {
    const cx = l.x + 0.5, cy = l.y + 0.48;
    g.lineWidth = 0.1;
    g.strokeStyle = STEEL;
    g.beginPath();
    g.arc(cx, cy, 0.36, 0, TAU);
    g.stroke();
    g.lineWidth = 0.05;
    g.strokeStyle = l.boost ? BOOST : STEEL_HI;
    g.beginPath();
    g.arc(cx, cy, 0.31, 0, TAU);
    g.stroke();
    return;
  }
  for (const l of a.loops) {
    if (l.cx + l.R + 1 < X0 || l.cx - l.R - 1 > X1 || l.cy + l.R + 1 < Y0 || l.cy - l.R - 1 > Y1) continue;
    g.save();
    if (faded) g.globalAlpha = 0.45;
    /* the inside, a touch darker so the loop reads as one thing */
    g.fillStyle = 'rgba(10,16,30,0.22)';
    g.beginPath();
    g.arc(l.cx, l.cy, l.R, 0, TAU);
    g.fill();
    /* the track: a steel band just outside the circle the ball rolls on */
    const W = 0.3;
    g.lineWidth = W;
    g.strokeStyle = STEEL;
    g.beginPath();
    g.arc(l.cx, l.cy, l.R + W / 2, 0, TAU);
    g.stroke();
    /* the crossing: the lower left quarter runs behind (darker), the lower right in front */
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.arc(l.cx, l.cy, l.R + W / 2, Math.PI / 2, Math.PI);
    g.stroke();
    if (fine) {
      /* rails' ties, every 12° */
      g.strokeStyle = 'rgba(255,255,255,0.14)';
      g.lineWidth = 0.035;
      g.beginPath();
      for (let k = 0; k < 30; k++) {
        const t = (k / 30) * TAU, c = Math.cos(t), s = Math.sin(t);
        g.moveTo(l.cx + c * (l.R + 0.04), l.cy + s * (l.R + 0.04));
        g.lineTo(l.cx + c * (l.R + W - 0.04), l.cy + s * (l.R + W - 0.04));
      }
      g.stroke();
    }
    /* the running surface: a bright rail, orange on a booster loop */
    g.strokeStyle = l.boost ? BOOST : STEEL_HI;
    g.lineWidth = 0.07;
    g.beginPath();
    g.arc(l.cx, l.cy, l.R + 0.035, 0, TAU);
    g.stroke();
    /* the outer rim */
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.lineWidth = 0.04;
    g.beginPath();
    g.arc(l.cx, l.cy, l.R + W, 0, TAU);
    g.stroke();
    g.restore();
  }
  for (const [x, y, dir] of a.springs) {
    if (x < X0 - 1 || x > X1 || y < Y0 - 1 || y > Y1) continue;
    g.save();
    /* (springs work on any map now, turned any of 8 ways) */
    turned(g, x, y, dir);
    /* the base; a game draws the coil and pad live (drawPiecesUnder), so they can boing */
    g.fillStyle = '#2b3245';
    g.fillRect(x + 0.12, y + 0.88, 0.76, 0.12);
    g.fillStyle = '#5d6984';
    g.fillRect(x + 0.12, y + 0.88, 0.76, 0.03);
    g.fillStyle = '#9aa6c0';
    for (const bx of [0.2, 0.8]) { g.beginPath(); g.arc(x + bx, y + 0.95, 0.025, 0, TAU); g.fill(); }
    if (!live.has(m)) springTop(g, x, y, 0);
    g.restore();
  }
  for (const [x, y, dir] of a.fans) {
    if (x < X0 - 7 || x > X1 + 7 || y < Y0 - 7 || y > Y1 + 7) continue;
    g.save();
    /* (fans work on any map, turned any of 8 ways: drawn upright, turned about the fan's tile) */
    turned(g, x, y, dir);
    /* the column it blows up: faint chevrons */
    const top = y + 1 - fanLen(m, x, y);
    g.fillStyle = 'rgba(127,216,255,0.07)';
    g.fillRect(x + 0.08, top, 0.84, y + 0.6 - top);
    g.strokeStyle = 'rgba(127,216,255,0.22)';
    g.lineWidth = 0.05;
    g.beginPath();
    for (let yy = y - 0.2; yy > top + 0.2; yy -= 0.9) {
      g.moveTo(x + 0.3, yy + 0.15); g.lineTo(x + 0.5, yy); g.lineTo(x + 0.7, yy + 0.15);
    }
    g.stroke();
    /* the housing (steel, lit on top), the blades' blur behind its grille, the hub */
    const hg = g.createLinearGradient(0, y + 0.6, 0, y + 1);
    hg.addColorStop(0, '#5d6984');
    hg.addColorStop(0.3, '#3b4560');
    hg.addColorStop(1, '#1d2332');
    g.fillStyle = hg;
    roundRect(g, x + 0.04, y + 0.6, 0.92, 0.4, 0.08);
    g.fill();
    g.strokeStyle = '#121620';
    g.lineWidth = 0.03;
    g.stroke();
    g.fillStyle = 'rgba(127,216,255,0.22)';
    g.beginPath();
    g.ellipse(x + 0.5, y + 0.66, 0.38, 0.06, 0, 0, TAU);
    g.fill();
    g.strokeStyle = FAN_C;
    g.lineWidth = 0.035;
    g.beginPath();
    for (let k = 0; k < 4; k++) { g.moveTo(x + 0.18 + k * 0.21, y + 0.68); g.lineTo(x + 0.18 + k * 0.21, y + 0.93); }
    g.stroke();
    g.fillStyle = '#9aa6c0';
    g.beginPath();
    g.arc(x + 0.5, y + 0.8, 0.06, 0, TAU);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.3)';
    g.fillRect(x + 0.12, y + 0.62, 0.76, 0.025);
    g.restore();
  }
  for (const c of a.cannons) {
    if (c.cx < X0 - 1 || c.cx > X1 + 1 || c.cy < Y0 - 1 || c.cy > Y1 + 1) continue;
    turret(g, c.cx, c.cy, !!m.gravity, fine);
    if (!live.has(m)) barrel(g, c.cx, c.cy, c.aim0, 0, null, { now: 0, quiet: true, you: -1, color: () => '', inView: () => true });
  }
}
/* a cannon's mount: on a gravity map a carriage down to the floor, then the turret ring the barrel turns on */
function turret(g: CanvasRenderingContext2D, cx: number, cy: number, gravity: boolean, fine: boolean) {
  const c = { cx, cy };
  if (gravity) {
    g.fillStyle = '#262d3f';
    g.strokeStyle = '#5d6984';
    g.lineWidth = 0.05;
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(c.cx - 0.62, c.cy + 0.5); g.lineTo(c.cx + 0.62, c.cy + 0.5);
    g.lineTo(c.cx + 0.4, c.cy + 0.02); g.lineTo(c.cx - 0.4, c.cy + 0.02);
    g.closePath();
    g.fill();
    g.stroke();
    g.fillStyle = '#3b4560';
    g.fillRect(c.cx - 0.62, c.cy + 0.42, 1.24, 0.08);
  }
  const ring = g.createRadialGradient(c.cx - 0.15, c.cy - 0.18, 0.05, c.cx, c.cy, 0.58);
  ring.addColorStop(0, '#4a5674');
  ring.addColorStop(1, '#1d2332');
  g.fillStyle = ring;
  g.beginPath();
  g.arc(c.cx, c.cy, 0.56, 0, TAU);
  g.fill();
  g.strokeStyle = '#7b87a4';
  g.lineWidth = 0.05;
  g.stroke();
  g.fillStyle = '#121620';
  g.beginPath();
  g.arc(c.cx, c.cy, 0.31, 0, TAU);
  g.fill();
  if (fine) {
    g.fillStyle = '#9aa6c0';
    for (let k = 0; k < 8; k++) {
    const t = (k / 8) * TAU + TAU / 16;
    g.beginPath();
    g.arc(c.cx + Math.cos(t) * 0.45, c.cy + Math.sin(t) * 0.45, 0.032, 0, TAU);
    g.fill();
    }
  }
}
/* a spring's coil and pad, the pad d tiles up from rest (below 0: squashed), wider as it squashes, narrower stretched */
function springTop(g: CanvasRenderingContext2D, x: number, y: number, d: number) {
  const top = 0.42 - d, coil = 0.88 - (top + 0.14);
  /* the coil: a dark wire under a bright one, so it reads as round steel on any floor */
  g.lineJoin = 'round';
  g.lineCap = 'round';
  for (const [w, c] of [[0.1, '#1c2230'], [0.055, '#d7dde8']] as const) {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x + 0.3, y + 0.88);
    for (let k = 0; k < 5; k++) g.lineTo(x + (k % 2 ? 0.3 : 0.7), y + 0.88 - ((k + 1) * coil) / 5);
    g.stroke();
  }
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  g.lineWidth = 0.02;
  g.beginPath();
  for (let k = 0; k < 5; k++) {
    const x0 = x + (k % 2 ? 0.7 : 0.3), y0 = y + 0.88 - (k * coil) / 5, x1 = x + (k % 2 ? 0.3 : 0.7), y1 = y + 0.88 - ((k + 1) * coil) / 5;
    g.moveTo(x0 + (x1 - x0) * 0.3, y0 + (y1 - y0) * 0.3 - 0.015);
    g.lineTo(x0 + (x1 - x0) * 0.7, y0 + (y1 - y0) * 0.7 - 0.015);
  }
  g.stroke();
  /* the pad: squashed wider, stretched narrower; lit on top, a dark rim */
  const w = 0.88 * (1 - d * 0.7), h = 0.14 * (1 + d * 0.8);
  const pg = g.createLinearGradient(0, y + top, 0, y + top + h);
  pg.addColorStop(0, '#ff8094');
  pg.addColorStop(0.5, '#ff4f6a');
  pg.addColorStop(1, '#b8243d');
  g.fillStyle = pg;
  roundRect(g, x + 0.5 - w / 2, y + top, w, h, 0.06);
  g.fill();
  g.strokeStyle = '#6e1424';
  g.lineWidth = 0.03;
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.5)';
  g.fillRect(x + 0.5 - w / 2 + 0.08, y + top + 0.025, w - 0.16, 0.025);
}
/* A spring's boing: squashed for a moment, then a stretch that wobbles out (tiles up from rest, s after it fired) */
const BOING = 0.5;
function boingAt(s: number) {
  if (s < 0 || s >= BOING) return 0;
  if (s < 0.04) return -0.2 * (s / 0.04);
  const t = s - 0.04;
  return -0.2 * Math.cos(24 * t) * Math.exp(-7 * t);
}
/* when each spring last fired (by tile), and the hook a game gives for its sound (x, y: the spring) */
const boings = new WeakMap<ParsedMap, Map<number, number>>();
export const springHooks: { onBoing: ((x: number, y: number) => void) | null } = { onBoing: null };

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/* ---------- each frame ---------- */
/* the last frame's occupant of each cannon, for the muzzle puff when it fires */
const lastIn = new WeakMap<ParsedMap, Map<number, { aim: number; chg: number }>>();
/* each cannon's last shot (when, which way, how charged): its barrel kicks back and its muzzle flashes */
const shots = new WeakMap<ParsedMap, Map<number, { at: number; aim: number; k: number }>>();
const RECOIL = 0.32, FLASH = 0.09;
/* a charge as a share of full, whatever arrives (a stale or odd value can't grow the art past the cannon) */
const share = (chg: number) => (chg > 0 ? Math.min(1, chg / PIECE.cannonCharge) : 0);

/* floor: a 3D view's floor picture (view3d/cannons3d.ts stands the barrels up, with their flash and smoke): only the
   aim guide and the charge gauge go on the floor */
export interface PieceLiveOpts { now: number; quiet: boolean; you: number; color: (id: number) => string; inView: (x: number, y: number, pad?: number) => boolean; floor?: boolean }

/* Under the balls: animated fan air and booster chevrons, and every empty cannon's barrel. */
export function drawPiecesUnder(g: CanvasRenderingContext2D, m: ParsedMap, balls: BallView[], o: PieceLiveOpts) {
  drawGravityUnder(g, m, balls, o);
  const a = artOf(m);
  if (!a) return;
  const t = o.now / 1000;
  /* (fans blow on any map; the loops' boosters only on gravity ones) */
  if (!o.quiet) {
    for (const [x, y, dir] of a.fans) {
      if (!o.inView(x + 0.5, y, 7)) continue;
      const top = y + 1 - fanLen(m, x, y), h = y + 0.6 - top;
      g.save();
      turned(g, x, y, dir);
      g.strokeStyle = 'rgba(190,240,255,0.35)';
      g.lineWidth = 0.035;
      g.beginPath();
      for (let k = 0; k < 4; k++) {
        const f = ((t * 1.6 + k / 4) % 1);
        const yy = y + 0.6 - f * h, xx = x + 0.2 + ((k * 37) % 10) / 16;
        g.moveTo(xx, yy); g.lineTo(xx, yy - 0.35);
      }
      g.stroke();
      g.restore();
    }
    if (m.gravity) for (const l of a.loops) {
      if (!l.boost || !o.inView(l.cx, l.cy + l.R, 2)) continue;
      /* the booster: chevrons both ways along the floor, pulsing */
      const fy = l.cy + l.R - 0.12, pulse = 0.55 + 0.45 * Math.sin(t * 8);
      g.strokeStyle = `rgba(255,154,46,${0.5 + 0.5 * pulse})`;
      g.lineWidth = 0.07;
      g.lineCap = 'round';
      g.beginPath();
      for (const s of [-1, 1]) for (let k = 0; k < 2; k++) {
        const x0 = l.cx + s * (0.12 + k * 0.22);
        g.moveTo(x0, fy - 0.1); g.lineTo(x0 + s * 0.12, fy); g.lineTo(x0, fy + 0.1);
      }
      g.stroke();
    }
  }
  /* springs: a ball shooting up off one sets it boinging (and its sound); the coil and pad, squashed or stretched */
  if (a.springs.length) {
    const fired = boings.get(m) ?? new Map<number, number>();
    boings.set(m, fired);
    for (const [x, y, dir] of a.springs) {
      const key = y * m.w + x;
      /* (its way: a ball leaving it fast along it) */
      const ux = Math.round(Math.cos((dir * Math.PI) / 4) * 1e6) / 1e6, uy = Math.round(Math.sin((dir * Math.PI) / 4) * 1e6) / 1e6;
      const up = m.gravity && dir === 6 ? PIECE.springSpeed : PIECE.springTop;
      for (const b of balls) {
        const ax = b.x - x - 0.5, ay = b.y - y - 0.5, al = ax * ux + ay * uy, ac = -ax * uy + ay * ux;
        if (Math.abs(ac) > 0.6 || al < -1 || al > 2 || b.vx * ux + b.vy * uy < up * 0.4) continue;
        if (o.now - (fired.get(key) ?? -1e9) > 400) {
          fired.set(key, o.now);
          springHooks.onBoing?.(x + 0.5, y + 0.5);
        }
      }
      if (!o.inView(x + 0.5, y + 0.5, 1)) continue;
      g.save();
      turned(g, x, y, dir);
      springTop(g, x, y, o.quiet ? 0 : boingAt((o.now - (fired.get(key) ?? -1e9)) / 1000));
      g.restore();
    }
  }
  const inside = new Map<number, BallView>();
  for (const b of balls) if (b.cannon) inside.set(b.cannon.n, b);
  const seen = lastIn.get(m) ?? new Map<number, { aim: number; chg: number }>();
  lastIn.set(m, seen);
  for (const c of a.cannons) {
    const b = inside.get(c.n), was = seen.get(c.n);
    /* it fired since the last frame: a puff out of the muzzle */
    const fired = shots.get(m) ?? new Map<number, { at: number; aim: number; k: number }>();
    shots.set(m, fired);
    if (was && !b) fired.set(c.n, { at: o.now, aim: was.aim, k: share(was.chg) });
    if (b) seen.set(c.n, { aim: b.cannon!.aim, chg: b.cannon!.chg });
    else seen.delete(c.n);
    if (b || o.floor || !o.inView(c.cx, c.cy)) continue;
    /* just fired: the barrel still points the way it shot, kicked back and easing home (a clock that went back, a
       replay seeking, forgets the shot) */
    const f = fired.get(c.n), age = f ? (o.now - f.at) / 1000 : 9;
    if (f && (age > 0.8 || age < 0)) fired.delete(c.n);
    const kick = !o.quiet && f && age >= 0 && age < RECOIL ? 0.24 * (0.5 + 0.5 * f.k) * (1 - age / RECOIL) ** 2 : 0;
    barrel(g, c.cx, c.cy, f && age >= 0 && age < 0.8 ? f.aim : keptAim(c.n, c.aim0), 0, null, o, kick);
  }
}

/* Over the balls: an occupied cannon's barrel, charge ring and aim guide; every cannon's muzzle flash and smoke. */
export function drawPiecesOver(g: CanvasRenderingContext2D, m: ParsedMap, balls: BallView[], o: PieceLiveOpts) {
  const a = artOf(m);
  if (!a) return;
  for (const b of balls) {
    if (!b.cannon) continue;
    const c = a.cannons.find((q) => q.n === b.cannon!.n);
    if (!c || !o.inView(c.cx, c.cy, 4)) continue;
    const k = share(b.cannon.chg);
    /* the aim guide: where the shot goes for the first moment (a parabola under gravity), longer with more charge */
    const [ux, uy] = aimVec(b.cannon.aim), sp = shotSpeed(b.cannon.chg);
    const mine = b.id === o.you;
    g.fillStyle = mine ? 'rgba(255,255,255,0.8)' : 'rgba(255,255,255,0.4)';
    const dots = mine ? 9 : 5;
    for (let i = 1; i <= dots; i++) {
      const tt = 1.3 / sp + (i / dots) * (0.18 + 0.22 * k);
      const x = c.cx + ux * sp * tt, y = c.cy + uy * sp * tt + 0.5 * m.gravity * tt * tt;
      g.beginPath();
      g.arc(x, y, 0.06 * (1 - i / (dots + 2)) + 0.02, 0, TAU);
      g.fill();
    }
    gauge(g, c.cx, c.cy, k, o.color(b.id));
    /* the last seconds before it fires you on its own (CANNON_STAY_LIVE): a countdown over the cannon */
    const left = PIECE.cannonMaxIn - (b.cannon.in ?? 0);
    /* (a 3D view's floor: drawn upright over the turret on its overlay instead, drawCannonCount3d) */
    if (!o.floor && CANNON_STAY_LIVE && b.cannon.in !== undefined && left <= PIECE.cannonWarn) countdown(g, c.cx, c.cy - 1.05, left);
    /* (a 3D view stands the turret and barrel up over the floor) */
    if (o.floor) continue;
    /* the turret over the ball inside, so only its peek out of the muzzle shows */
    turret(g, c.cx, c.cy, !!m.gravity, true);
    barrel(g, c.cx, c.cy, b.cannon.aim, k, o.color(b.id), o);
  }
  /* the shot: a muzzle flash for the first moment, then smoke puffing out (none with Reduce effects; a 3D view makes
     its own) */
  if (o.quiet || o.floor) return;
  for (const c of a.cannons) {
    const f = shots.get(m)?.get(c.n), age = f ? (o.now - f.at) / 1000 : 9;
    if (!f || age < 0 || age > SMOKE || !o.inView(c.cx, c.cy, 3)) continue;
    const [ux, uy] = aimVec(f.aim), ang = Math.atan2(uy, ux), mx = c.cx + ux * 1.3, my = c.cy + uy * 1.3;
    if (age < FLASH) drawMuzzleFlash(g, mx + ux * 0.05, my + uy * 0.05, ang, 0.3 + 0.16 * f.k, 1 - age / FLASH);
    drawSmoke(g, mx, my, ang, age, f.k, 0.85);
  }
}

/* A 3D view (view3d.ts overlay): the same countdown standing upright over the ball's cannon, rather than lying flat on
   the floor. at: the screen spot over the turret and pixels per tile there (null: off screen); nothing outside the
   last seconds. */
export function drawCannonCount3d(g: CanvasRenderingContext2D, b: BallView, at: () => { x: number; y: number; k: number } | null) {
  if (!CANNON_STAY_LIVE || !b.cannon || b.cannon.in === undefined) return;
  const left = PIECE.cannonMaxIn - b.cannon.in;
  if (left > PIECE.cannonWarn) return;
  const q = at();
  if (!q) return;
  g.setTransform(q.k, 0, 0, q.k, q.x, q.y);
  countdown(g, 0, 0, left);
}

/* the seconds left in a cannon: a dark disc with the number, a ring running down each second, a pulse on each new one */
function countdown(g: CanvasRenderingContext2D, x: number, y: number, ticks: number) {
  const secs = Math.max(1, Math.ceil(ticks / 60)), frac = Math.max(0, ticks / 60 - (secs - 1));
  const r = 0.3 + 0.045 * Math.max(0, frac - 0.85) / 0.15;
  g.save();
  g.fillStyle = 'rgba(8,10,16,0.78)';
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fill();
  g.strokeStyle = secs <= 1 ? '#ff6b5a' : '#ffd24a';
  g.lineWidth = 0.05;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(x, y, Math.max(0, r - 0.02), -Math.PI / 2, -Math.PI / 2 + TAU * frac);
  g.stroke();
  g.fillStyle = '#ffffff';
  g.font = '800 0.36px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(secs), x, y + 0.015);
  g.restore();
}

/* the charge gauge: three quarters of a ring round the turret, filling clockwise in the ball's color (white when full) */
function gauge(g: CanvasRenderingContext2D, cx: number, cy: number, k: number, color: string) {
  const a0 = Math.PI * 0.75, span = Math.PI * 1.5;
  g.lineCap = 'butt';
  g.strokeStyle = 'rgba(8,10,16,0.7)';
  g.lineWidth = 0.13;
  g.beginPath();
  g.arc(cx, cy, 0.7, a0, a0 + span);
  g.stroke();
  if (k > 0) {
    g.strokeStyle = k >= 1 ? '#ffffff' : color;
    g.lineWidth = 0.08;
    g.beginPath();
    g.arc(cx, cy, 0.7, a0, a0 + span * Math.min(1, k));
    g.stroke();
  }
}

/* The barrel turned to `aim` (aim steps): the cast barrel (cannonArt.ts) on the turret. With a ball in it (`color`,
   its team's): bands and lip in that color, the bore glowing brighter as it charges (k, 0 to 1, clamped), and the
   ball in the mouth. `kick`: how far it's thrown back by a shot (tiles). */
function barrel(g: CanvasRenderingContext2D, cx: number, cy: number, aim: number, k: number, color: string | null, o: PieceLiveOpts, kick = 0) {
  const ang = (aim / PIECE.aimSteps) * TAU;
  const kk = Math.max(0, Math.min(1, k));
  g.save();
  /* full charge: the barrel strains a little */
  const strain = kk >= 1 && !o.quiet ? Math.sin(o.now * 0.09) * 0.025 : 0;
  barrelFrame(g, cx, cy, ang);
  g.translate(strain - Math.max(0, Math.min(0.3, kick)), 0);
  barrelShadow(g, PIECE_BARREL, ang, 0.07);
  drawBarrel(g, PIECE_BARREL, color ? { tint: color, glow: kk, glowColor: kk >= 1 ? '#ffffff' : color, loaded: 1, ballColor: color } : {});
  g.restore();
  if (color) return;
  /* an empty cannon's hub cap */
  g.fillStyle = '#8a96b2';
  g.beginPath();
  g.arc(cx, cy, 0.14, 0, TAU);
  g.fill();
  g.fillStyle = '#2a3147';
  g.beginPath();
  g.arc(cx, cy, 0.05, 0, TAU);
  g.fill();
}

/* the cannon as an editor icon (the free objects' kind picker): turret and barrel aimed up and to the right, s tiles
   across about (x, y) */
export function drawCannonIcon(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.save();
  g.translate(x, y);
  g.scale(s / 2.2, s / 2.2);
  g.translate(-0.25, 0.3);
  turret(g, 0, 0, false, true);
  barrel(g, 0, 0, Math.round(PIECE.aimSteps * 0.875), 0, null, { now: 0, quiet: true, you: -1, color: () => '', inView: () => true });
  g.restore();
}
