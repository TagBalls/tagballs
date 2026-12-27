/* Art for spike blocks and on/off switches (shared/spikeBlocks.ts), called by trapArt.ts: the block bodies and the
 switches' plates in the map layer (so previews, the minimap and the 3D walls' tops have them), and every frame the
 spikes, the flicker before they come out, the dimmed look of a block whose spikes are in, the switches' state and a
 press. Everything from the shared pure functions at the tick your own ball is simulated at, like the other hazards.
 Colors are fixed (not the team colors) and each has its own emblem, so they read without color too: yellow a star,
 blue a circle, green a diamond. */
import { isDiagChar, isSolidChar } from '../../shared/map';
import { SPIKE_OUT, blockLift, blockStage, lastSwap, spikeColor, type RSpikeBlock, type RSwitch, type SpikeSys } from '../../shared/spikeBlocks';
import type { StateFn } from '../../shared/traps';

/* body, dark edge, light top, by color (0 yellow, 1 blue, 2 green) */
export const SPIKE_PAL = [
  { body: '#f2b705', dark: '#a87700', light: '#ffe37a', glow: '255,196,20' },
  { body: '#2f7dff', dark: '#1a47a8', light: '#9cc4ff', glow: '60,140,255' },
  { body: '#21b35c', dark: '#127038', light: '#8fe8b2', glow: '40,200,110' },
] as const;
const STEEL = '#d5dceb', STEEL_DARK = '#5b6475', WARN = '#ffb020';

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
/* the color's emblem, centred on (x, y), size s */
function emblem(g: CanvasRenderingContext2D, col: number, x: number, y: number, s: number, fill: string) {
  g.fillStyle = fill;
  g.beginPath();
  if (col === 0) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 - Math.PI / 2, r = i % 2 ? s * 0.42 : s;
      (i ? g.lineTo : g.moveTo).call(g, x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  } else if (col === 1) {
    g.arc(x, y, s * 0.8, 0, Math.PI * 2);
    g.arc(x, y, s * 0.4, 0, Math.PI * 2, true);
    g.fill();
  } else {
    g.moveTo(x, y - s); g.lineTo(x + s * 0.8, y); g.lineTo(x, y + s); g.lineTo(x - s * 0.8, y);
    g.closePath();
    g.fill();
  }
}

/* ---------- the map layer ---------- */

function spikeBlockBody(g: CanvasRenderingContext2D, B: { x: number; y: number; col: number; mode?: RSpikeBlock['mode'] }) {
  const P = SPIKE_PAL[B.col];
  g.save();
  g.fillStyle = P.dark;
  rr(g, B.x + 0.04, B.y + 0.04, 0.92, 0.92, 0.12);
  g.fill();
  g.fillStyle = P.body;
  rr(g, B.x + 0.08, B.y + 0.07, 0.84, 0.8, 0.1);
  g.fill();
  /* a bevel: lit top edge */
  g.fillStyle = P.light;
  g.globalAlpha = 0.55;
  rr(g, B.x + 0.12, B.y + 0.1, 0.76, 0.12, 0.05);
  g.fill();
  g.globalAlpha = 1;
  /* rivets in the corners, and the emblem */
  g.fillStyle = P.dark;
  for (const [dx, dy] of [[0.2, 0.22], [0.8, 0.22], [0.2, 0.76], [0.8, 0.76]]) {
    g.beginPath();
    g.arc(B.x + dx, B.y + dy, 0.035, 0, Math.PI * 2);
    g.fill();
  }
  emblem(g, B.col, B.x + 0.5, B.y + 0.49, 0.2, P.dark);
  /* a yellow block that moves says how: a clock ring (timed), a plug under the star (wired) */
  if (B.mode?.k === 'timed') {
    g.strokeStyle = P.dark;
    g.lineWidth = 0.045;
    g.beginPath();
    g.arc(B.x + 0.5, B.y + 0.49, 0.29, -Math.PI / 2, Math.PI * 1.2);
    g.stroke();
  } else if (B.mode?.k === 'wired') {
    g.fillStyle = P.dark;
    rr(g, B.x + 0.43, B.y + 0.72, 0.14, 0.1, 0.03);
    g.fill();
  }
  g.restore();
}
function switchBody(g: CanvasRenderingContext2D, S: { x: number; y: number; kind: RSwitch['kind']; hit?: boolean }, light: boolean) {
  g.save();
  const cx = S.x + 0.5, cy = S.y + 0.5;
  if (S.kind === 'floor') {
    /* a round plate set in the floor */
    g.fillStyle = light ? 'rgba(40,50,70,0.22)' : 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.arc(cx, cy + 0.03, 0.42, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#3a4052';
    g.beginPath();
    g.arc(cx, cy, 0.4, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#8a93a8';
    g.lineWidth = 0.04;
    g.stroke();
  } else {
    /* a block: dark steel with a frame */
    g.fillStyle = '#232733';
    rr(g, S.x + 0.04, S.y + 0.04, 0.92, 0.92, 0.12);
    g.fill();
    g.strokeStyle = '#6d7488';
    g.lineWidth = 0.05;
    rr(g, S.x + 0.09, S.y + 0.09, 0.82, 0.82, 0.1);
    g.stroke();
    /* a hard-hit switch: a chevron on each side pointing in, hit it from anywhere */
    if (S.hit) {
      g.strokeStyle = '#c3cad9';
      g.lineWidth = 0.045;
      g.lineCap = 'round';
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2, ux = Math.cos(a), uy = Math.sin(a);
        const px = cx + ux * 0.4, py = cy + uy * 0.4, tx = cx + ux * 0.34, ty = cy + uy * 0.34;
        g.beginPath();
        g.moveTo(px - uy * 0.06, py + ux * 0.06);
        g.lineTo(tx, ty);
        g.lineTo(px + uy * 0.06, py - ux * 0.06);
        g.stroke();
      }
    }
    /* what it is, in the still picture too (3D walls' tops show only that): half blue, half green */
    g.save();
    if (S.kind === 'timer') {
      g.lineWidth = 0.1;
      g.strokeStyle = SPIKE_PAL[1].body;
      g.beginPath();
      g.arc(cx, cy, 0.3, -Math.PI / 2, Math.PI / 2);
      g.stroke();
      g.strokeStyle = SPIKE_PAL[2].body;
      g.beginPath();
      g.arc(cx, cy, 0.3, Math.PI / 2, Math.PI * 1.5);
      g.stroke();
      g.strokeStyle = '#e8eef7';
      g.lineWidth = 0.05;
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx, cy - 0.2);
      g.stroke();
    } else {
      rr(g, cx - 0.3, cy - 0.3, 0.6, 0.6, 0.08);
      g.clip();
      g.fillStyle = SPIKE_PAL[1].body;
      g.fillRect(cx - 0.3, cy - 0.3, 0.3, 0.6);
      g.fillStyle = SPIKE_PAL[2].body;
      g.fillRect(cx, cy - 0.3, 0.3, 0.6);
      emblem(g, 1, cx - 0.14, cy, 0.09, '#ffffff');
      emblem(g, 2, cx + 0.14, cy, 0.09, '#ffffff');
    }
    g.restore();
  }
  g.restore();
}
export function drawSpikeStatic(g: CanvasRenderingContext2D, sys: SpikeSys, l: number, inR: (x: number, y: number, pad: number) => boolean, light: boolean) {
  for (const B of sys.blocks) if (B.l === l && inR(B.x + 0.5, B.y + 0.5, 1)) spikeBlockBody(g, B);
  for (const S of sys.switches) if (S.l === l && inR(S.x + 0.5, S.y + 0.5, 1)) switchBody(g, S, light);
}

/* ---------- every frame ---------- */

/* the sides of a block that face open floor (1 up, 2 right, 4 down, 8 left), found once */
const openSides = new WeakMap<RSpikeBlock, number>();
function sidesOf(B: RSpikeBlock, grid: string[][]): number {
  let m = openSides.get(B);
  if (m !== undefined) return m;
  m = 0;
  const open = (x: number, y: number) => {
    const c = grid[y]?.[x];
    return c !== undefined && !isSolidChar(c) && !isDiagChar(c);
  };
  if (open(B.x, B.y - 1)) m |= 1;
  if (open(B.x + 1, B.y)) m |= 2;
  if (open(B.x, B.y + 1)) m |= 4;
  if (open(B.x - 1, B.y)) m |= 8;
  openSides.set(B, m);
  return m;
}
/* spikes along a block's open sides, standing out `len` */
function spikeRow(g: CanvasRenderingContext2D, B: RSpikeBlock, sides: number, len: number, tip: string) {
  if (len <= 0.005) return;
  const x0 = B.x, y0 = B.y;
  const N = 3, half = 0.13;
  /* each side: along its edge from a to b, outward (nx, ny) */
  const S: [number, number, number, number, number, number, number][] = [
    [1, x0, y0, x0 + 1, y0, 0, -1], [2, x0 + 1, y0, x0 + 1, y0 + 1, 1, 0], [4, x0 + 1, y0 + 1, x0, y0 + 1, 0, 1], [8, x0, y0 + 1, x0, y0, -1, 0],
  ];
  for (const [bit, ax, ay, bx, by, nx, ny] of S) {
    if (!(sides & bit)) continue;
    for (let i = 0; i < N; i++) {
      const k = (i + 0.5) / N, mx = ax + (bx - ax) * k, my = ay + (by - ay) * k;
      const tx = (bx - ax), ty = (by - ay);
      const px = mx + nx * len, py = my + ny * len;
      g.fillStyle = STEEL_DARK;
      g.beginPath();
      g.moveTo(mx - tx * half, my - ty * half);
      g.lineTo(px, py);
      g.lineTo(mx + tx * half, my + ty * half);
      g.closePath();
      g.fill();
      g.fillStyle = STEEL;
      g.beginPath();
      g.moveTo(mx - tx * half * 0.2, my - ty * half * 0.2);
      g.lineTo(px, py);
      g.lineTo(mx + tx * half, my + ty * half);
      g.closePath();
      g.fill();
      g.fillStyle = tip;
      g.beginPath();
      g.arc(px - nx * 0.02, py - ny * 0.02, 0.022, 0, Math.PI * 2);
      g.fill();
    }
  }
}
export function drawSpikeLive(g: CanvasRenderingContext2D, sys: SpikeSys, grid: string[][], t: number, st: StateFn | undefined,
  inView: (x: number, y: number, pad?: number) => boolean, layer: number, quiet: boolean, now: number, preview: boolean, light: boolean) {
  const [out, since] = spikeColor(sys, t, st);
  for (const B of sys.blocks) {
    if (B.l !== layer || !inView(B.x + 0.5, B.y + 0.5, 1.5)) continue;
    /* (outside a game: as they start, blue out) */
    const stage = blockStage(sys, B, preview ? Math.max(t, since + B.warn + 1) : t, st);
    const lift = preview ? (stage === 2 ? 1 : 0) : blockLift(sys, B, t, st);
    const P = SPIKE_PAL[B.col];
    g.save();
    if (stage === 0 || stage === 3) {
      /* spikes in: the block dims, its emblem stays */
      g.fillStyle = light ? 'rgba(250,250,255,0.55)' : 'rgba(12,14,22,0.58)';
      rr(g, B.x + 0.04, B.y + 0.04, 0.92, 0.92, 0.12);
      g.fill();
      g.strokeStyle = `rgba(${P.glow},0.7)`;
      g.lineWidth = 0.04;
      g.setLineDash([0.08, 0.06]);
      rr(g, B.x + 0.09, B.y + 0.09, 0.82, 0.82, 0.1);
      g.stroke();
      g.setLineDash([]);
    } else if (stage === 1) {
      /* about to come out: the rim flashes (steady with fewer effects) */
      const hi = quiet || Math.floor(now / 70) % 2 === 0;
      g.strokeStyle = hi ? WARN : `rgba(${P.glow},0.9)`;
      g.lineWidth = 0.09;
      rr(g, B.x + 0.06, B.y + 0.06, 0.88, 0.88, 0.12);
      g.stroke();
    } else if (!quiet && B.col) {
      g.strokeStyle = `rgba(${P.glow},0.5)`;
      g.lineWidth = 0.05;
      rr(g, B.x + 0.02, B.y + 0.02, 0.96, 0.96, 0.14);
      g.stroke();
    }
    const tip = stage === 1 ? WARN : stage === 2 ? '#ff3b4e' : '#e8eef7';
    spikeRow(g, B, sidesOf(B, grid), SPIKE_OUT * lift, tip);
    g.restore();
  }
  const sw = lastSwap(sys, st);
  for (const S of sys.switches) {
    if (S.l !== layer || !inView(S.x + 0.5, S.y + 0.5, 1)) continue;
    const pressed = !preview && sw.n === S.n && t >= sw.u && t - sw.u < 14 ? 1 - (t - sw.u) / 14 : 0;
    switchFace(g, sys, S, out, t, pressed, preview);
  }
}
function switchFace(g: CanvasRenderingContext2D, sys: SpikeSys, S: RSwitch, out: 1 | 2, t: number, pressed: number, preview: boolean) {
  const cx = S.x + 0.5, cy = S.y + 0.5, P = SPIKE_PAL[out];
  g.save();
  if (S.kind === 'timer') {
    /* a clock: the blue and green parts of its cycle round the rim, a hand at where it is */
    const C = sys.timer;
    const cyc = C ? C.blue + C.green : 1;
    const k = C ? ((((preview ? 0 : t) + C.phase) % cyc) + cyc) % cyc : 0;
    const a0 = -Math.PI / 2, aB = a0 + (C ? (C.blue / cyc) * Math.PI * 2 : Math.PI);
    g.lineWidth = 0.1;
    g.strokeStyle = SPIKE_PAL[1].body;
    g.beginPath();
    g.arc(cx, cy, 0.3, a0, aB);
    g.stroke();
    g.strokeStyle = SPIKE_PAL[2].body;
    g.beginPath();
    g.arc(cx, cy, 0.3, aB, a0 + Math.PI * 2);
    g.stroke();
    g.fillStyle = '#0e1016';
    g.beginPath();
    g.arc(cx, cy, 0.22, 0, Math.PI * 2);
    g.fill();
    const a = a0 + (k / cyc) * Math.PI * 2;
    g.strokeStyle = '#ffffff';
    g.lineWidth = 0.05;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(a) * 0.24, cy + Math.sin(a) * 0.24);
    g.stroke();
    g.fillStyle = P.body;
    g.beginPath();
    g.arc(cx, cy, 0.06, 0, Math.PI * 2);
    g.fill();
    g.restore();
    return;
  }
  /* floor and press: a cap in the color that's out, its emblem, pushed in for a moment when it's pressed */
  const r = (S.kind === 'floor' ? 0.3 : 0.32) * (1 - 0.18 * pressed);
  g.fillStyle = P.dark;
  if (S.kind === 'floor') {
    g.beginPath();
    g.arc(cx, cy + 0.04 * (1 - pressed), r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = P.body;
    g.beginPath();
    g.arc(cx, cy - 0.02 * (1 - pressed), r * 0.94, 0, Math.PI * 2);
    g.fill();
  } else {
    rr(g, cx - r, cy - r + 0.04 * (1 - pressed), r * 2, r * 2, 0.08);
    g.fill();
    g.fillStyle = P.body;
    rr(g, cx - r * 0.94, cy - r * 0.94 - 0.03 * (1 - pressed), r * 1.88, r * 1.88, 0.07);
    g.fill();
  }
  /* the two colors' emblems, the one out lit */
  const ey = cy - 0.02 * (1 - pressed);
  emblem(g, 1, cx - 0.12, ey, 0.09, out === 1 ? '#ffffff' : 'rgba(255,255,255,0.3)');
  emblem(g, 2, cx + 0.12, ey, 0.09, out === 2 ? '#ffffff' : 'rgba(255,255,255,0.3)');
  if (pressed > 0) {
    g.strokeStyle = `rgba(255,255,255,${0.7 * pressed})`;
    g.lineWidth = 0.05;
    g.beginPath();
    g.arc(cx, cy, 0.45 + 0.2 * (1 - pressed), 0, Math.PI * 2);
    g.stroke();
  }
  g.restore();
}