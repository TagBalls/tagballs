/* Art for the hazards pack (shared/traps.ts): lasers, spike traps, saw blades, crushers, moving platforms and floors,
 crumbling floors, and the tracks things ride. Everything is drawn from the shared pure functions (laserBeam, trapLift,
 sawAt, moverAt, crumbleStage ...) at the tick your own ball is simulated at, so what you see is exactly what pops you.

 The map layer (render.ts drawStatic, also the editor's and the map previews') gets what never moves: tracks, spike trap
 plates, crusher slots, saw orbits, crumbling floor. A game renderer marks its map live (markLiveTraps) and draws the
 rest every frame (drawTrapsLive); anywhere else (the editor, previews, tile icons) the map layer shows it all at tick
 0, so a map maker sees where each piece starts. `quiet` (Fewer effects or Low quality): no glow, no shake, fewer bits
 of debris; every warning still shows (a steady dashed beam, peeking spikes, a red outline before a crusher slams). */
import type { ParsedMap } from '../../shared/map';
import {
  crumbleAge, crumbleStage, crusherDueIn, crusherOut, laserBeam, laserDir, laserStage, moverAt, posOf, sawAt, shockCharge, shockStage, trapLift, trapStage, trapsOf,
  TRAP_PEEK, type RCrumble, type RShock, type RLaser, type RMover, type RSaw, type RTrap, type StateFn, type TrapIx,
} from '../../shared/traps';
import { TICK_RATE } from '../../shared/constants';
import { SPIKE_PAL, drawSpikeLive, drawSpikeStatic } from './spikeArt';

/* the few theme colours this needs (render.ts COLORS) */
export interface TrapPal { red: string; blue: string; light: boolean; wall: string; wallTop: string; wallShade: string; team?: (t: number) => string }
const NEUTRAL = '#ff2448', NEUTRAL_GLOW = '255,36,72', WARN = '#ffb020', STEEL = '#c9d2e3', STEEL_DARK = '#5b6475', IRON = '#2c313c';
const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
};
/* the layer a parsed map's view is (0 on a map with one) */
const viewLayer = (m: ParsedMap) => (m.layers ? Math.max(0, m.layers.indexOf(m)) : 0);
const live = new WeakSet<ParsedMap>();
/* a game renderer draws this map's hazards every frame: the map layer keeps only what never moves */
export const markLiveTraps = (m: ParsedMap) => live.add(m);
/* into a box's frame: x along u, y across */
function frame(g: CanvasRenderingContext2D, x: number, y: number, ux: number, uy: number) {
  g.translate(x, y);
  g.transform(ux, uy, -uy, ux, 0, 0);
}
/* a small repeatable random number for cell k, draw n */
const hash = (k: number, n: number) => {
  let h = (k * 73856093) ^ (n * 19349663);
  h = (h * 1103515245 + 12345) & 0x7fffffff;
  return h / 0x7fffffff;
};
function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
const beamColor = (L: RLaser, pal: TrapPal) => (L.team === 1 ? pal.red : L.team === 2 ? pal.blue : L.team ? pal.team?.(L.team) ?? NEUTRAL : NEUTRAL);
/* a laser on the spike switch: its emitter's rim in the color it follows */
const rimColor = (L: RLaser, pal: TrapPal) => (L.mode === 'switch' ? SPIKE_PAL[L.o.col === 2 ? 2 : 1].body : L.team ? beamColor(L, pal) : '#4a505e');

/* ---------- the map layer ---------- */

export function drawTrapsStatic(g: CanvasRenderingContext2D, m: ParsedMap, X0: number, Y0: number, X1: number, Y1: number, fine: boolean, pal: TrapPal) {
  const ix = trapsOf(m);
  if (!ix) return;
  const l = viewLayer(m);
  const inR = (x: number, y: number, pad: number) => x > X0 - pad && x < X1 + pad && y > Y0 - pad && y < Y1 + pad;
  const W = ix.w;
  /* tracks: a faint dashed line through their points, a dot at each */
  for (const t of ix.tracks) {
    if (t.l !== l) continue;
    g.save();
    g.strokeStyle = pal.light ? 'rgba(40,50,70,0.32)' : 'rgba(200,215,240,0.22)';
    g.lineWidth = 0.07;
    g.setLineDash([0.18, 0.14]);
    g.lineCap = 'round';
    g.beginPath();
    for (let k = 0; k < t.xs.length; k++) (k ? g.lineTo : g.moveTo).call(g, t.xs[k], t.ys[k]);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = g.strokeStyle;
    for (const p of [0, t.xs.length - 1]) {
      g.beginPath();
      g.arc(t.xs[p], t.ys[p], 0.09, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }
  /* crumbling floor */
  for (const C of ix.crumbles) {
    if (C.l !== l) continue;
    for (const k of C.cells) {
      const x = k % W, y = (k / W) | 0;
      if (!inR(x, y, 1)) continue;
      if (ix.gravity && C.brittle) brittleSlab(g, x, y, k, 0);
      else crumbleTile(g, x, y, k, ix.gravity, 0, fine);
    }
  }
  /* spike trap plates */
  for (const P of ix.traps) if (P.l === l && !P.track && inR(P.x, P.y, 2)) trapPlate(g, P, P.x, P.y, fine);
  /* saws' orbits */
  for (const S of ix.saws) {
    if (S.l !== l || S.track || !(S.orbit > 0) || !inR(S.x, S.y, S.orbit + 1)) continue;
    g.save();
    g.strokeStyle = 'rgba(255,90,90,0.22)';
    g.lineWidth = 0.05;
    g.setLineDash([0.12, 0.12]);
    g.beginPath();
    g.arc(S.x, S.y, S.orbit, 0, Math.PI * 2);
    g.stroke();
    g.restore();
    /* its pivot */
    g.fillStyle = 'rgba(255,90,90,0.35)';
    g.beginPath();
    g.arc(S.x, S.y, 0.08, 0, Math.PI * 2);
    g.fill();
  }
  /* crusher slots: a dark track along the way it slams, and its home plate */
  for (const M of ix.movers) if (M.kind === 'crusher' && M.l === l && !M.track && inR(M.x, M.y, M.len + 2)) crusherSlot(g, M);
  /* laser emitters mounted in their wall tile */
  for (const L of ix.lasers) if (L.l === l && L.cell !== undefined && L.mode !== 'spin' && inR(L.x, L.y, 1)) emitterTile(g, L, pal, false, 0);
  /* spike blocks and switches (spikeArt.ts) */
  if (ix.spk) drawSpikeStatic(g, ix.spk, l, inR, pal.light);
  /* anywhere but a game: the rest too, as they are at the start */
  if (!live.has(m)) drawTrapsLive(g, m, 0, undefined, (x, y, pad = 1) => inR(x, y, pad), l, true, pal, null, 0);
}

function crumbleTile(g: CanvasRenderingContext2D, x: number, y: number, k: number, gravity: boolean, cracks: number, fine: boolean) {
  if (gravity) {
    /* a block of loose bricks you stand on */
    g.fillStyle = '#8b6b4a';
    g.fillRect(x, y, 1, 1);
    g.fillStyle = '#a5845d';
    g.fillRect(x, y, 1, 0.12);
    g.strokeStyle = 'rgba(40,25,10,0.55)';
    g.lineWidth = 0.04;
    g.beginPath();
    for (const r of [0.36, 0.68]) { g.moveTo(x, y + r); g.lineTo(x + 1, y + r); }
    g.moveTo(x + 0.5, y + 0.12); g.lineTo(x + 0.5, y + 0.36);
    g.moveTo(x + 0.25, y + 0.36); g.lineTo(x + 0.25, y + 0.68);
    g.moveTo(x + 0.75, y + 0.36); g.lineTo(x + 0.75, y + 0.68);
    g.moveTo(x + 0.5, y + 0.68); g.lineTo(x + 0.5, y + 1);
    g.stroke();
    g.strokeStyle = 'rgba(30,18,8,0.7)';
    g.lineWidth = 0.05;
    g.strokeRect(x + 0.025, y + 0.025, 0.95, 0.95);
  } else {
    /* sandstone slabs with seams, set a touch lower than the floor */
    g.fillStyle = 'rgba(205,168,112,0.62)';
    g.fillRect(x + 0.03, y + 0.03, 0.94, 0.94);
    g.fillStyle = 'rgba(70,45,15,0.28)';
    g.fillRect(x + 0.03, y + 0.88, 0.94, 0.09);
    g.fillRect(x + 0.88, y + 0.03, 0.09, 0.94);
    if (fine) {
      g.strokeStyle = 'rgba(80,52,20,0.55)';
      g.lineWidth = 0.035;
      g.beginPath();
      g.moveTo(x + 0.03, y + 0.5 + (hash(k, 1) - 0.5) * 0.2);
      g.lineTo(x + 0.5, y + 0.5);
      g.lineTo(x + 0.97, y + 0.5 + (hash(k, 2) - 0.5) * 0.2);
      g.moveTo(x + 0.5, y + 0.5);
      g.lineTo(x + 0.45 + hash(k, 3) * 0.1, y + 0.03);
      g.stroke();
    }
  }
  if (cracks > 0) crumbleCracks(g, x, y, k, cracks);
}
/* a brittle platform (gravity, TrapOpt.brittle): a pale thin slab, the top half of its tile, a few hairline cracks; `step`
   0 to 4 (cracking: more and longer cracks, four fixed looks, never animated in between). Shape and pattern, not hue:
   thin where every other block is a full tile, hairlines where the crumbling floor has bricks */
function brittleSlab(g: CanvasRenderingContext2D, x: number, y: number, k: number, step: number) {
  g.fillStyle = '#d9d2c3';
  g.fillRect(x, y, 1, 0.5);
  g.fillStyle = '#f2ede2';
  g.fillRect(x, y, 1, 0.07);
  g.fillStyle = 'rgba(60,50,35,0.45)';
  g.fillRect(x, y + 0.43, 1, 0.07);
  g.strokeStyle = 'rgba(40,32,22,0.8)';
  g.lineWidth = 0.035;
  g.strokeRect(x + 0.02, y + 0.02, 0.96, 0.46);
  /* hairlines: two at rest, then 3, 5, 7 and 9 as it gives, each a little longer */
  const n = step === 0 ? 2 : 1 + step * 2;
  g.strokeStyle = step === 0 ? 'rgba(70,58,40,0.55)' : 'rgba(25,18,10,0.9)';
  g.lineWidth = step === 0 ? 0.025 : 0.035 + step * 0.006;
  g.lineCap = 'round';
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const x0 = x + 0.1 + hash(k, i) * 0.8, len = 0.18 + (step / 4) * 0.22 + hash(k, i + 5) * 0.08;
    const up = i % 2 === 0;
    g.moveTo(x0, up ? y + 0.07 : y + 0.43);
    g.lineTo(x0 + (hash(k, i + 11) - 0.5) * 0.18, up ? y + 0.07 + len * 0.6 : y + 0.43 - len * 0.6);
    g.lineTo(x0 + (hash(k, i + 17) - 0.5) * 0.3, up ? y + 0.07 + Math.min(0.36, len) : y + 0.43 - Math.min(0.36, len));
  }
  g.stroke();
}
/* cracks spreading from the middle as it gives (a: 0 to 1) */
function crumbleCracks(g: CanvasRenderingContext2D, x: number, y: number, k: number, a: number) {
  g.save();
  g.strokeStyle = 'rgba(15,8,2,0.85)';
  g.lineWidth = 0.05;
  g.lineCap = 'round';
  g.beginPath();
  const n = 6;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + hash(k, i) * 0.9;
    const len = (0.25 + hash(k, i + 9) * 0.25) * Math.min(1, a * 1.4);
    let px = x + 0.5, py = y + 0.5;
    g.moveTo(px, py);
    for (let s = 1; s <= 3; s++) {
      const bend = (hash(k, i * 7 + s) - 0.5) * 0.8;
      px = x + 0.5 + Math.cos(ang + bend * 0.4) * len * (s / 3);
      py = y + 0.5 + Math.sin(ang + bend * 0.4) * len * (s / 3);
      g.lineTo(px, py);
    }
  }
  g.stroke();
  g.restore();
}

function trapPlate(g: CanvasRenderingContext2D, P: RTrap, x: number, y: number, fine: boolean) {
  g.save();
  frame(g, x, y, P.ux, P.uy);
  const hw = P.hw - 0.04, hh = P.hh - 0.04;
  g.fillStyle = IRON;
  roundRect(g, -hw, -hh, hw * 2, hh * 2, 0.08);
  g.fill();
  g.strokeStyle = STEEL_DARK;
  g.lineWidth = 0.05;
  g.stroke();
  /* holes the spikes come up through */
  g.fillStyle = '#0d0f14';
  for (const [hx, hy] of holes(P)) {
    g.beginPath();
    g.arc(hx, hy, 0.065, 0, Math.PI * 2);
    g.fill();
  }
  /* a triggered one: a pressure plate's yellow rim; a wired one: a small socket */
  if (P.mode === 'triggered') {
    g.strokeStyle = 'rgba(255,200,40,0.75)';
    g.lineWidth = 0.04;
    g.setLineDash([0.1, 0.08]);
    roundRect(g, -hw + 0.07, -hh + 0.07, hw * 2 - 0.14, hh * 2 - 0.14, 0.05);
    g.stroke();
    g.setLineDash([]);
  } else if (P.mode === 'wired' && fine) {
    g.fillStyle = '#7ce38b';
    g.fillRect(hw - 0.14, -hh + 0.06, 0.08, 0.08);
  } else if (P.mode === 'switch') {
    /* on the spike switch: a rim in the color it follows */
    g.strokeStyle = SPIKE_PAL[P.o.col === 2 ? 2 : 1].body;
    g.lineWidth = 0.06;
    roundRect(g, -hw + 0.05, -hh + 0.05, hw * 2 - 0.1, hh * 2 - 0.1, 0.06);
    g.stroke();
  }
  g.restore();
}
/* where a trap's spikes are, in its frame: a grid about 3 a tile */
const holeCache = new WeakMap<RTrap, [number, number][]>();
function holes(P: RTrap): [number, number][] {
  let h = holeCache.get(P);
  if (h) return h;
  h = [];
  const nx = Math.max(2, Math.round(P.hw * 2 * 3)), ny = Math.max(2, Math.round(P.hh * 2 * 3));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h.push([-P.hw + ((i + 0.5) * 2 * P.hw) / nx, -P.hh + ((j + 0.5) * 2 * P.hh) / ny]);
  holeCache.set(P, h);
  return h;
}

function crusherSlot(g: CanvasRenderingContext2D, M: RMover) {
  g.save();
  frame(g, M.x, M.y, M.ux, M.uy);
  /* the way it slams: a dark worn groove with hazard ticks at its far end */
  g.fillStyle = 'rgba(0,0,0,0.22)';
  g.fillRect(-M.hw, -M.hh * 0.45, M.len + M.hw * 2, M.hh * 0.9);
  g.fillStyle = 'rgba(255,190,40,0.35)';
  for (let k = 0; k < 4; k++) g.fillRect(M.len + M.hw - 0.08, -M.hh + (k * 2 * M.hh) / 4, 0.06, M.hh / 4);
  /* its home plate */
  g.strokeStyle = 'rgba(0,0,0,0.5)';
  g.lineWidth = 0.06;
  g.strokeRect(-M.hw + 0.03, -M.hh + 0.03, M.hw * 2 - 0.06, M.hh * 2 - 0.06);
  g.restore();
}

/* a laser emitter in its wall tile: a dark plate with the lens on its facing side. on: the lens glows */
function emitterTile(g: CanvasRenderingContext2D, L: RLaser, pal: TrapPal, on: boolean, t: number) {
  const col = beamColor(L, pal);
  g.save();
  g.fillStyle = '#20232b';
  roundRect(g, L.x - 0.4, L.y - 0.4, 0.8, 0.8, 0.12);
  g.fill();
  g.strokeStyle = rimColor(L, pal);
  g.lineWidth = L.team || L.mode === 'switch' ? 0.08 : 0.05;
  g.stroke();
  const [ux, uy] = laserDir(L, t);
  if (L.mode === 'spin') {
    /* a turret: a round head that turns, its lens on the rim */
    g.fillStyle = '#33384a';
    g.beginPath();
    g.arc(L.x, L.y, 0.3, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#6d7488';
    g.lineWidth = 0.04;
    g.stroke();
  }
  lens(g, L.x + ux * 0.3, L.y + uy * 0.3, col, on);
  g.restore();
}
function lens(g: CanvasRenderingContext2D, x: number, y: number, col: string, on: boolean) {
  g.fillStyle = '#0b0c10';
  g.beginPath();
  g.arc(x, y, 0.14, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = on ? col : `rgba(${rgb(col)},0.45)`;
  g.beginPath();
  g.arc(x, y, 0.09, 0, Math.PI * 2);
  g.fill();
  if (on) {
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(x, y, 0.04, 0, Math.PI * 2);
    g.fill();
  }
}

/* ---------- every frame ---------- */

/* floor(x, y): paint plain floor over a tile (a gravity map's broken block is gone); null where there's no game */
export function drawTrapsLive(g: CanvasRenderingContext2D, m: ParsedMap, t: number, st: StateFn | undefined, inView: (x: number, y: number, pad?: number) => boolean,
  layer: number, quiet: boolean, pal: TrapPal, floor: ((x: number, y: number) => void) | null, now: number) {
  const ix = trapsOf(m);
  if (!ix) return;
  const views = m.layers ?? [m];
  const preview = !live.has(m) && floor === null;
  /* moving floors, under everything */
  for (const M of ix.movers) if (M.kind === 'mfloor' && M.l === layer) movingFloor(g, M, t, st, inView, pal);
  for (const C of ix.crumbles) if (C.l === layer) crumbleLive(g, ix, C, t, st, inView, quiet, floor, now);
  for (const S of ix.shocks) if (S.l === layer && S.timed && inView(S.x + 0.5, S.y + 0.5)) shockLive(g, S, t, quiet, now);
  for (const P of ix.traps) {
    if (P.l !== layer) continue;
    const [x, y] = posOf(P, t, st);
    if (!inView(x, y, Math.max(P.hw, P.hh) + 1)) continue;
    if (P.track) trapPlate(g, P, x, y, true);
    /* (outside a game, one on the switch shows as it is with blue out, past its warning) */
    const tp = preview && P.mode === 'switch' ? 9999 : t;
    spikes(g, P, x, y, trapLift(P, tp, st), trapStage(P, tp, st), quiet, now);
  }
  for (const M of ix.movers) if (M.kind !== 'mfloor' && M.l === layer) moverLive(g, M, t, st, inView, quiet, pal, now, preview);
  for (const S of ix.saws) if (S.l === layer) sawLive(g, S, t, st, inView, quiet, preview);
  for (const L of ix.lasers) if (L.l === layer) laserLive(g, ix, views, L, t, st, inView, quiet, pal, now, preview);
  if (ix.spk) drawSpikeLive(g, ix.spk, (views[layer] ?? views[0]).grid, t, st, inView, layer, quiet, now, preview, pal.light);
}

/* A timed shock floor over its tile's art (render.ts drawShockFloor, drawn as if on): off, the tile goes dark; over
   its charge-up a bright edge closes in and the tile lights back up, flickering faster as it comes; on, it crackles.
   The warning always shows (quiet keeps it steady). */
function shockLive(g: CanvasRenderingContext2D, S: RShock, t: number, quiet: boolean, now: number) {
  const stage = shockStage(S, t), x = S.x, y = S.y;
  const col = S.pop ? NEUTRAL_GLOW : '255,225,74';
  g.save();
  if (stage === 0) {
    g.fillStyle = 'rgba(8,8,24,0.72)';
    g.fillRect(x, y, 1, 1);
  } else if (stage === 1) {
    const c = shockCharge(S, t);
    /* dark fading out, and a flicker that speeds up toward the shock */
    const flick = quiet ? 1 : 0.6 + 0.4 * Math.abs(Math.sin(now / (90 - 60 * c)));
    g.fillStyle = `rgba(8,8,24,${(0.72 * (1 - c)).toFixed(3)})`;
    g.fillRect(x, y, 1, 1);
    const inset = 0.45 * (1 - c);
    g.strokeStyle = `rgba(${col},${(0.35 + 0.6 * c * flick).toFixed(3)})`;
    g.lineWidth = 0.06 + 0.06 * c;
    g.strokeRect(x + inset + 0.03, y + inset + 0.03, 1 - 2 * inset - 0.06, 1 - 2 * inset - 0.06);
  } else if (!quiet) {
    g.fillStyle = `rgba(${col},${(0.1 + 0.08 * Math.abs(Math.sin(now / 40 + x * 3 + y))).toFixed(3)})`;
    g.fillRect(x, y, 1, 1);
  }
  g.restore();
}

function spikes(g: CanvasRenderingContext2D, P: RTrap, x: number, y: number, lift: number, stage: number, quiet: boolean, now: number) {
  if (lift <= 0) return;
  g.save();
  frame(g, x, y, P.ux, P.uy);
  const hw = P.hw - 0.04, hh = P.hh - 0.04;
  if (stage === 1) {
    /* the warning: the plate's rim lights up amber (pulsing, or steady with fewer effects) */
    const k = quiet ? 0.8 : 0.55 + 0.45 * Math.sin(now / 70);
    g.strokeStyle = `rgba(255,176,32,${k})`;
    g.lineWidth = 0.08;
    roundRect(g, -hw, -hh, hw * 2, hh * 2, 0.08);
    g.stroke();
  } else if (stage === 2) {
    g.fillStyle = 'rgba(255,40,60,0.22)';
    roundRect(g, -hw, -hh, hw * 2, hh * 2, 0.08);
    g.fill();
  }
  /* each spike seen from above: a steel point, bigger the higher it stands, its tip red when it's up */
  const s = 0.05 + 0.15 * lift;
  for (const [hx, hy] of holes(P)) {
    g.fillStyle = STEEL_DARK;
    g.beginPath();
    g.moveTo(hx, hy - s); g.lineTo(hx + s * 0.8, hy + s * 0.55); g.lineTo(hx - s * 0.8, hy + s * 0.55);
    g.closePath();
    g.fill();
    g.fillStyle = STEEL;
    g.beginPath();
    g.moveTo(hx, hy - s); g.lineTo(hx + s * 0.8, hy + s * 0.55); g.lineTo(hx, hy + s * 0.15);
    g.closePath();
    g.fill();
    g.fillStyle = stage === 1 ? WARN : lift > TRAP_PEEK + 0.05 ? '#ff3b4e' : '#e8eef7';
    g.beginPath();
    g.arc(hx, hy - s * 0.6, 0.025 + 0.02 * lift, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/* a brittle platform set off (stage 1 cracking, 2 gone, 3 coming back). Cracking: the cracks in four fixed steps, and a
   short shake in its last quarter (not with fewer effects); gone: a faint dashed outline of the slab where it comes back;
   its last 0.8 s (and while something is in its way) the outline goes solid and the slab fills in from its ends */
function brittleLive(g: CanvasRenderingContext2D, C: RCrumble, stage: number, age: number, x: number, y: number, k: number, quiet: boolean, floor: ((x: number, y: number) => void) | null, now: number) {
  if (floor) floor(x, y);
  if (stage === 1) {
    const a = age / C.warn, step = Math.min(4, 1 + Math.floor(a * 4));
    const sh = !quiet && a > 0.75 ? Math.sin(now / 21 + k) * 0.03 : 0;
    g.save();
    g.translate(sh, 0);
    brittleSlab(g, x, y, k, step);
    g.restore();
    return;
  }
  const back = stage === 3 ? Math.min(1, (age - C.warn - C.off) / Math.max(1, C.regrow)) : 0;
  g.strokeStyle = back > 0 ? `rgba(242,237,226,${0.35 + back * 0.6})` : 'rgba(217,210,195,0.4)';
  g.lineWidth = 0.035;
  if (back === 0) g.setLineDash([0.12, 0.1]);
  g.strokeRect(x + 0.03, y + 0.03, 0.94, 0.44);
  g.setLineDash([]);
  if (back > 0) {
    /* filling in from both ends toward the middle */
    g.fillStyle = `rgba(217,210,195,${0.25 + back * 0.4})`;
    const wd = back * 0.47;
    g.fillRect(x + 0.03, y + 0.03, wd, 0.44);
    g.fillRect(x + 0.97 - wd, y + 0.03, wd, 0.44);
  }
}

function crumbleLive(g: CanvasRenderingContext2D, ix: TrapIx, C: RCrumble, t: number, st: StateFn | undefined, inView: (x: number, y: number, pad?: number) => boolean, quiet: boolean, floor: ((x: number, y: number) => void) | null, now: number) {
  const stage = crumbleStage(C, t, st);
  if (stage === 0) return;
  const age = crumbleAge(C, t, st);
  const W = ix.w;
  for (const k of C.cells) {
    const x = k % W, y = (k / W) | 0;
    if (!inView(x + 0.5, y + 0.5)) continue;
    if (ix.gravity && C.brittle) {
      brittleLive(g, C, stage, age, x, y, k, quiet, floor, now);
      continue;
    }
    if (stage === 1) {
      /* cracking: it shakes (not with fewer effects) and the cracks spread */
      const a = age / C.warn;
      const jx = quiet ? 0 : Math.sin(now / 23 + k) * 0.035 * a, jy = quiet ? 0 : Math.cos(now / 19 + k * 3) * 0.035 * a;
      if (ix.gravity && floor) floor(x, y);
      g.save();
      g.translate(jx, jy);
      if (ix.gravity) crumbleTile(g, x, y, k, true, a, true);
      else crumbleCracks(g, x, y, k, a);
      g.restore();
      /* and goes amber at its edge as it's about to give */
      g.strokeStyle = `rgba(255,176,32,${0.35 + 0.5 * a})`;
      g.lineWidth = 0.05;
      g.strokeRect(x + 0.04, y + 0.04, 0.92, 0.92);
      continue;
    }
    /* broken, or growing back (k: how far back, 0 to 1) */
    const back = stage === 3 ? Math.min(1, (age - C.warn - C.off) / Math.max(1, C.regrow)) : 0;
    if (ix.gravity) {
      if (floor) floor(x, y);
      /* where the block was, faint, coming back */
      g.strokeStyle = `rgba(165,132,93,${0.25 + back * 0.55})`;
      g.lineWidth = 0.04;
      g.setLineDash([0.1, 0.1]);
      g.strokeRect(x + 0.05, y + 0.05, 0.9, 0.9);
      g.setLineDash([]);
      if (back > 0) {
        g.fillStyle = `rgba(165,132,93,${back * 0.5})`;
        g.fillRect(x + 0.5 - back * 0.5, y + 0.5 - back * 0.5, back, back);
      }
    } else {
      /* a pit: dark, deeper in the middle, lit at its far rim */
      const gr = g.createRadialGradient(x + 0.5, y + 0.5, 0.05, x + 0.5, y + 0.5, 0.72);
      gr.addColorStop(0, '#000000');
      gr.addColorStop(1, '#1d1712');
      g.fillStyle = gr;
      g.fillRect(x, y, 1, 1);
      /* (its rims only at the patch's edge) */
      const inPatch = (dy: number) => ix.crumbleAt.get(C.l * ix.w * ix.h + k + dy * W) === C.n;
      g.fillStyle = 'rgba(0,0,0,0.55)';
      if (!inPatch(-1)) g.fillRect(x, y, 1, 0.14);
      g.fillStyle = 'rgba(255,220,170,0.12)';
      if (!inPatch(1)) g.fillRect(x, y + 0.92, 1, 0.08);
      if (back > 0) {
        /* growing back: the slab rising from the dark, edged in a shimmer */
        g.globalAlpha = back * 0.85;
        crumbleTile(g, x, y, k, false, 0, true);
        g.globalAlpha = 1;
        g.strokeStyle = `rgba(255,240,200,${0.4 + 0.4 * (quiet ? 1 : Math.sin(now / 60 + k))})`;
        g.lineWidth = 0.04;
        g.strokeRect(x + 0.06, y + 0.06, 0.88, 0.88);
      }
    }
    if (back > 0 && !quiet) {
      /* a regrow shimmer: a few sparks */
      for (let i = 0; i < 3; i++) {
        const f = (now / 700 + hash(k, i)) % 1;
        g.fillStyle = `rgba(255,245,210,${0.7 * (1 - f)})`;
        g.fillRect(x + 0.15 + hash(k, i + 4) * 0.7, y + 0.85 - f * 0.7, 0.05, 0.05);
      }
    }
    /* debris at the break: chunks thrown out (and falling, on a gravity map), gone in half a second */
    const since = age - C.warn;
    if (since >= 0 && since < 30) {
      const f = since / 30, n = quiet ? 2 : 6;
      for (let i = 0; i < n; i++) {
        const ang = hash(k, i + 20) * Math.PI * 2, sp = 0.4 + hash(k, i + 30) * 0.5;
        const dx = Math.cos(ang) * sp * f, dy = ix.gravity ? Math.sin(ang) * sp * f * 0.5 + 2.2 * f * f : Math.sin(ang) * sp * f;
        const sz = (0.1 + hash(k, i + 40) * 0.1) * (ix.gravity ? 1 : 1 - f * 0.7);
        g.fillStyle = `rgba(150,112,72,${1 - f})`;
        g.fillRect(x + 0.5 + dx - sz / 2, y + 0.5 + dy - sz / 2, sz, sz);
      }
    }
  }
}

function sawLive(g: CanvasRenderingContext2D, S: RSaw, t: number, st: StateFn | undefined, inView: (x: number, y: number, pad?: number) => boolean, quiet: boolean, preview: boolean) {
  /* (outside a game an orbiting saw is shown at its pivot, its orbit round it) */
  const [x, y] = preview && !S.track ? [S.x, S.y] : sawAt(S, t, st);
  if (!inView(x, y, S.r + 1)) return;
  /* the blade turns twice a second, the way it travels */
  const turn = ((t / TICK_RATE) * Math.PI * 4 * (S.spin < 0 ? -1 : 1)) % (Math.PI * 2);
  drawBlade(g, x, y, S.r, turn, quiet);
}
function drawBlade(g: CanvasRenderingContext2D, x: number, y: number, r: number, turn: number, quiet: boolean) {
  g.save();
  g.translate(x, y);
  if (!quiet) {
    /* a blur ring where the teeth sweep */
    g.fillStyle = 'rgba(255,70,70,0.16)';
    g.beginPath();
    g.arc(0, 0, r + 0.06, 0, Math.PI * 2);
    g.fill();
  }
  g.rotate(turn);
  const n = 14;
  g.fillStyle = STEEL;
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 0.6) / n) * Math.PI * 2;
    g.lineTo(Math.cos(a0) * r * 0.78, Math.sin(a0) * r * 0.78);
    g.lineTo(Math.cos(a1) * r, Math.sin(a1) * r);
  }
  g.closePath();
  g.fill();
  g.strokeStyle = '#3a4150';
  g.lineWidth = 0.03;
  g.stroke();
  g.fillStyle = '#8a94a8';
  g.beginPath();
  g.arc(0, 0, r * 0.62, 0, Math.PI * 2);
  g.fill();
  /* a red danger stripe round the face, and the hub */
  g.strokeStyle = '#d8283c';
  g.lineWidth = r * 0.12;
  g.beginPath();
  g.arc(0, 0, r * 0.46, 0, Math.PI * 1.3);
  g.stroke();
  g.fillStyle = '#232733';
  g.beginPath();
  g.arc(0, 0, r * 0.2, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#c9d2e3';
  g.fillRect(-r * 0.05, -r * 0.18, r * 0.1, r * 0.36);
  g.restore();
}

function moverLive(g: CanvasRenderingContext2D, M: RMover, t: number, st: StateFn | undefined, inView: (x: number, y: number, pad?: number) => boolean, quiet: boolean, pal: TrapPal, now: number, preview: boolean) {
  const [x, y] = moverAt(M, t, st);
  if (!inView(x, y, Math.max(M.hw, M.hh) + 1) && !(M.kind === 'crusher' && inView(M.x, M.y, M.len + 2))) return;
  if (M.kind === 'crusher') {
    const due = crusherDueIn(M, t), out = crusherOut(M, t);
    const [hx, hy] = posOf(M, t, st);
    const warn = due > 0 && due <= 18;
    /* about to slam: a red outline where it will land (whatever the effects setting) */
    if (warn || preview) {
      g.save();
      frame(g, hx + M.ux * M.len, hy + M.uy * M.len, M.ux, M.uy);
      if (!preview) {
        g.fillStyle = `rgba(255,50,50,${quiet ? 0.22 : 0.12 + 0.12 * Math.sin(now / 45)})`;
        g.fillRect(-M.hw, -M.hh, M.hw * 2, M.hh * 2);
      }
      g.strokeStyle = preview ? 'rgba(255,90,60,0.4)' : `rgba(255,60,60,${quiet ? 0.9 : 0.6 + 0.35 * Math.sin(now / 45)})`;
      g.lineWidth = 0.07;
      g.setLineDash([0.12, 0.1]);
      g.strokeRect(-M.hw + 0.05, -M.hh + 0.05, M.hw * 2 - 0.1, M.hh * 2 - 0.1);
      g.restore();
    }
    /* its rod, from home to the block */
    if (out > 0.001) {
      g.save();
      g.strokeStyle = '#3d4352';
      g.lineWidth = Math.min(0.3, M.hh * 0.6);
      g.beginPath();
      g.moveTo(hx, hy);
      g.lineTo(x, y);
      g.stroke();
      g.strokeStyle = '#9aa3b6';
      g.lineWidth = Math.min(0.08, M.hh * 0.16);
      g.stroke();
      g.restore();
    }
    const shake = warn && !quiet ? Math.sin(now / 17) * 0.03 : 0;
    g.save();
    frame(g, x + shake * -M.uy, y + shake * M.ux, M.ux, M.uy);
    crusherBlock(g, M.hw, M.hh, warn);
    g.restore();
    return;
  }
  /* a platform (gravity) or a moving wall (top-down) */
  g.save();
  frame(g, x, y, M.ux, M.uy);
  const hw = M.hw, hh = M.hh;
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.fillRect(-hw + 0.06, -hh + 0.1, hw * 2, hh * 2);
  g.fillStyle = '#56637d';
  roundRect(g, -hw, -hh, hw * 2, hh * 2, Math.min(0.1, hh * 0.5));
  g.fill();
  g.fillStyle = '#7e8daa';
  g.fillRect(-hw + 0.04, -hh + 0.03, hw * 2 - 0.08, Math.min(0.12, hh * 0.5));
  g.strokeStyle = '#2b3242';
  g.lineWidth = 0.05;
  roundRect(g, -hw, -hh, hw * 2, hh * 2, Math.min(0.1, hh * 0.5));
  g.stroke();
  /* bolts at its ends, and amber caps so it never reads as plain wall */
  g.fillStyle = WARN;
  g.fillRect(-hw, -hh, Math.min(0.14, hw * 0.3), hh * 2);
  g.fillRect(hw - Math.min(0.14, hw * 0.3), -hh, Math.min(0.14, hw * 0.3), hh * 2);
  g.fillStyle = '#c9d2e3';
  for (const bx of [-hw + 0.28, hw - 0.28]) if (hw > 0.4) {
    g.beginPath();
    g.arc(bx, 0, Math.min(0.06, hh * 0.3), 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}
function crusherBlock(g: CanvasRenderingContext2D, hw: number, hh: number, warn: boolean) {
  const gr = g.createLinearGradient(0, -hh, 0, hh);
  gr.addColorStop(0, '#5d6577');
  gr.addColorStop(1, '#30353f');
  g.fillStyle = gr;
  g.fillRect(-hw, -hh, hw * 2, hh * 2);
  /* hazard stripes across its striking face */
  const fw = Math.min(0.24, hw * 0.5);
  g.save();
  g.beginPath();
  g.rect(hw - fw, -hh, fw, hh * 2);
  g.clip();
  g.fillStyle = warn ? '#ff3344' : '#f4c430';
  g.fillRect(hw - fw, -hh, fw, hh * 2);
  g.fillStyle = '#16181d';
  for (let k = -6; k < 6; k++) {
    g.beginPath();
    const y0 = k * 0.22;
    g.moveTo(hw - fw, y0); g.lineTo(hw, y0 + 0.11); g.lineTo(hw, y0 + 0.22); g.lineTo(hw - fw, y0 + 0.11);
    g.closePath();
    g.fill();
  }
  g.restore();
  g.strokeStyle = '#15171c';
  g.lineWidth = 0.05;
  g.strokeRect(-hw, -hh, hw * 2, hh * 2);
  g.fillStyle = '#a9b2c4';
  for (const [rx, ry] of [[-hw + 0.13, -hh + 0.13], [-hw + 0.13, hh - 0.13]]) if (hw > 0.25 && hh > 0.25) {
    g.beginPath();
    g.arc(rx, ry, 0.045, 0, Math.PI * 2);
    g.fill();
  }
}

function movingFloor(g: CanvasRenderingContext2D, M: RMover, t: number, st: StateFn | undefined, inView: (x: number, y: number, pad?: number) => boolean, pal: TrapPal) {
  const [x, y] = moverAt(M, t, st);
  if (!inView(x, y, Math.max(M.hw, M.hh) + 1)) return;
  const [x2, y2] = moverAt(M, t + 1, st);
  const vx = x2 - x, vy = y2 - y, sp = Math.hypot(vx, vy);
  g.save();
  frame(g, x, y, M.ux, M.uy);
  g.fillStyle = pal.light ? 'rgba(40,140,150,0.35)' : 'rgba(60,170,180,0.3)';
  g.fillRect(-M.hw, -M.hh, M.hw * 2, M.hh * 2);
  g.strokeStyle = 'rgba(120,230,235,0.7)';
  g.lineWidth = 0.05;
  g.strokeRect(-M.hw + 0.025, -M.hh + 0.025, M.hw * 2 - 0.05, M.hh * 2 - 0.05);
  /* rivets in its corners */
  g.fillStyle = 'rgba(200,250,250,0.7)';
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    g.beginPath();
    g.arc(a * (M.hw - 0.14), b * (M.hh - 0.14), 0.04, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  if (sp < 1e-6) return;
  /* chevrons the way it's going (they ride with it) */
  g.save();
  g.beginPath();
  const cs = [[-M.hw, -M.hh], [M.hw, -M.hh], [M.hw, M.hh], [-M.hw, M.hh]].map(([a, b]) => [x + M.ux * a - M.uy * b, y + M.uy * a + M.ux * b]);
  g.moveTo(cs[0][0], cs[0][1]);
  for (const c of cs.slice(1)) g.lineTo(c[0], c[1]);
  g.closePath();
  g.clip();
  frame(g, x, y, vx / sp, vy / sp);
  g.strokeStyle = 'rgba(200,250,250,0.55)';
  g.lineWidth = 0.07;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const R = Math.hypot(M.hw, M.hh);
  for (let a = -R; a < R; a += 0.6) for (let b = -R; b < R; b += 0.9) {
    g.beginPath();
    g.moveTo(a - 0.12, b - 0.18); g.lineTo(a + 0.06, b); g.lineTo(a - 0.12, b + 0.18);
    g.stroke();
  }
  g.restore();
}

function laserLive(g: CanvasRenderingContext2D, ix: TrapIx, views: ParsedMap[], L: RLaser, t: number, st: StateFn | undefined, inView: (x: number, y: number, pad?: number) => boolean, quiet: boolean, pal: TrapPal, now: number, preview: boolean) {
  const stage = preview ? (L.mode === 'timed' || L.mode === 'switch' ? laserStage(L, L.mode === 'switch' ? 9999 : 0, st) : 2) : laserStage(L, t, st);
  const [x0, y0, x1, y1] = laserBeam(ix, views, L, t, st);
  const [ex, ey] = posOf(L, t, st);
  const near = inView(ex, ey, 1) || inView(x1, y1, 1) || segInView(inView, x0, y0, x1, y1);
  if (!near) return;
  const col = beamColor(L, pal), c3 = L.team ? rgb(col) : NEUTRAL_GLOW;
  g.save();
  g.lineCap = 'round';
  if (stage === 2) {
    if (!quiet) {
      g.strokeStyle = `rgba(${c3},0.16)`;
      g.lineWidth = 0.42;
      line(g, x0, y0, x1, y1);
      g.strokeStyle = `rgba(${c3},0.32)`;
      g.lineWidth = 0.22;
      line(g, x0, y0, x1, y1);
    }
    g.strokeStyle = col;
    g.lineWidth = 0.13;
    line(g, x0, y0, x1, y1);
    if (L.team) {
      /* a team laser: dark stripes running along it, so it never reads as the plain red one */
      g.strokeStyle = 'rgba(10,10,20,0.45)';
      g.lineWidth = 0.13;
      g.setLineDash([0.16, 0.16]);
      g.lineDashOffset = -((now / 400) % 0.32);
      line(g, x0, y0, x1, y1);
      g.setLineDash([]);
    }
    g.strokeStyle = L.team ? `rgba(255,255,255,0.75)` : '#ffffff';
    g.lineWidth = 0.045;
    line(g, x0, y0, x1, y1);
    /* where it hits the wall: a hot spot */
    const r = 0.1 + (quiet ? 0 : 0.03 * Math.sin(now / 30));
    g.fillStyle = `rgba(${c3},0.5)`;
    g.beginPath();
    g.arc(x1, y1, r * 1.8, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(x1, y1, r * 0.6, 0, Math.PI * 2);
    g.fill();
  } else if (stage === 1) {
    /* about to come on: a dashed line, flickering (steady with fewer effects), the lens and the far end blinking amber */
    const hi = quiet || Math.floor(now / 60) % 2 === 1;
    g.globalAlpha = hi ? 1 : 0.55;
    g.strokeStyle = `rgba(${c3},0.35)`;
    g.lineWidth = 0.16;
    line(g, x0, y0, x1, y1);
    g.strokeStyle = col;
    g.lineWidth = 0.07;
    g.setLineDash([0.26, 0.12]);
    g.lineDashOffset = quiet ? 0 : -((now / 300) % 0.38);
    line(g, x0, y0, x1, y1);
    g.setLineDash([]);
    g.globalAlpha = 1;
    g.fillStyle = hi ? WARN : 'rgba(255,176,32,0.4)';
    for (const [px, py] of [[x0, y0], [x1, y1]]) {
      g.beginPath();
      g.arc(px, py, 0.1, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    /* off: a faint dotted aim line */
    g.strokeStyle = `rgba(${c3},0.2)`;
    g.lineWidth = 0.035;
    g.setLineDash([0.04, 0.2]);
    line(g, x0, y0, x1, y1);
    g.setLineDash([]);
  }
  g.restore();
  /* the emitter: a tile one's plate is in the map layer (but a turning one's head turns); a free one is drawn here */
  if (L.cell !== undefined) {
    if (L.mode === 'spin' || preview) emitterTile(g, L, pal, stage === 2, t);
    else {
      const [ux, uy] = laserDir(L, t);
      lens(g, L.x + ux * 0.3, L.y + uy * 0.3, col, stage === 2);
    }
    return;
  }
  const [ux, uy] = laserDir(L, t);
  g.save();
  g.fillStyle = '#20232b';
  g.beginPath();
  g.arc(ex, ey, 0.27, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = rimColor(L, pal);
  g.lineWidth = L.team || L.mode === 'switch' ? 0.07 : 0.045;
  g.stroke();
  /* a short barrel the way it fires */
  g.strokeStyle = '#4a505e';
  g.lineWidth = 0.16;
  g.lineCap = 'butt';
  line(g, ex, ey, ex + ux * 0.3, ey + uy * 0.3);
  g.restore();
  lens(g, ex + ux * 0.2, ey + uy * 0.2, col, stage === 2);
}
function line(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}
/* does a beam cross the view? (checked at a few points: beams are long and straight) */
function segInView(inView: (x: number, y: number, pad?: number) => boolean, x0: number, y0: number, x1: number, y1: number) {
  const n = Math.min(24, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 4));
  for (let i = 1; i < n; i++) if (inView(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, 4)) return true;
  return false;
}

/* ---------- icons (the editor's object palette) ---------- */
export function drawTrapIcon(g: CanvasRenderingContext2D, kind: string, x: number, y: number) {
  const pal: TrapPal = { red: '#e8394d', blue: '#3a8cff', light: false, wall: '#555', wallTop: '#777', wallShade: '#333' };
  g.save();
  switch (kind) {
    case 'laser': {
      g.strokeStyle = 'rgba(255,36,72,0.4)';
      g.lineWidth = 0.18;
      line(g, x, y, x + 0.48, y);
      g.strokeStyle = NEUTRAL;
      g.lineWidth = 0.08;
      line(g, x, y, x + 0.48, y);
      g.strokeStyle = '#fff';
      g.lineWidth = 0.03;
      line(g, x, y, x + 0.48, y);
      g.fillStyle = '#20232b';
      g.beginPath();
      g.arc(x - 0.12, y, 0.24, 0, Math.PI * 2);
      g.fill();
      lens(g, x + 0.05, y, NEUTRAL, true);
      break;
    }
    case 'trap': {
      const P = { hw: 0.42, hh: 0.42, ux: 1, uy: 0, mode: 'timed' } as unknown as RTrap;
      trapPlate(g, P, x, y, true);
      spikes(g, P, x, y, 1, 2, true, 0);
      break;
    }
    case 'saw': drawBlade(g, x, y, 0.4, 0.3, true); break;
    case 'crusher':
      g.translate(x, y);
      crusherBlock(g, 0.36, 0.36, false);
      break;
    case 'platform':
    case 'mfloor': {
      const M = { kind, hw: 0.45, hh: kind === 'platform' ? 0.16 : 0.32, ux: 1, uy: 0, x, y, len: 0 } as unknown as RMover;
      if (kind === 'mfloor') {
        g.fillStyle = 'rgba(60,170,180,0.45)';
        g.fillRect(x - 0.45, y - 0.32, 0.9, 0.64);
        g.strokeStyle = 'rgba(200,250,250,0.8)';
        g.lineWidth = 0.06;
        for (const a of [-0.15, 0.15]) {
          g.beginPath();
          g.moveTo(x + a - 0.1, y - 0.15); g.lineTo(x + a + 0.05, y); g.lineTo(x + a - 0.1, y + 0.15);
          g.stroke();
        }
      } else moverLive(g, M, 0, undefined, () => true, true, pal, 0, false);
      break;
    }
  }
  g.restore();
}
