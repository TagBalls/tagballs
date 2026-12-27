/* Art for the extra powerups (constants.ts EXTRA_POWERUPS): each one's color and orb icon, its mark on a ball, Mines and
 Oil slicks on the floor, and the next-powerup preview on an empty orb. render.ts calls these; drawn in tile units. */
import { POWER, TICK_RATE, type PowerupKind } from '../../shared/constants';
import { puKindAt } from '../../shared/puInfo';
import {
  BF_BLINK, BF_BOUNCY, BF_BRAKE, BF_DASH, BF_FREEZE, BF_GROW, BF_INVIS, BF_LIGHT, BF_MAGNET, BF_MINE, BF_OIL, BF_REPEL, BF_SHRINK, BF_SWAP, actionOf, blinkCharges, dashCharges,
} from '../../shared/protocol';
import { SLOW_COLOR, drawSlowReady } from './slowArt';
import { HEAVY_COLOR, drawHeavyIcon } from './heavyArt';
import { ROCKET_COLOR, SPIN_COLOR, drawRocketIcon, drawSpinIcon } from './srArt';
import { STACK } from './ballStack';

export const EXTRA_PU_COLOR: Partial<Record<PowerupKind, string>> = {
  freeze: '#8fe3ff', invis: '#b8c2d6', shrink: '#ffd166', grow: '#ff6fae', light: '#f4f0ff', dash: '#4f9dff', magnet: '#ff4d5e',
  repel: '#b48cff', bouncy: '#ff9de2', brake: '#ff3b30', oil: '#d29a4f', mine: '#c9c9c9', blink: '#c56bff', swap: '#7affd7', grapple: '#e6c07b',
  shock: '#fff35c', sitter: '#e07a5f',
  /* the gravity powerups */
  triple: '#43c06a', walljump: '#8d99ff', glide: '#5ec8f2', pound: '#ff7a45', jet: '#ffbf3f',
  slowmo: SLOW_COLOR,
  heavy: HEAVY_COLOR,
  rocket: ROCKET_COLOR,
  spin: SPIN_COLOR,
};

const withA = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/* An extra powerup's icon, centered on 0,0, about 0.4 across, in its color (kind: 1 + POWERUPS index) */
export function drawExtraIcon(g: CanvasRenderingContext2D, kind: number, color: string) {
  const k = puKindAt(kind);
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = 0.055;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const line = (pts: [number, number][]) => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
    g.stroke();
  };
  switch (k) {
    case 'freeze':
      /* a snowflake */
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        line([[0, 0], [c * 0.19, s * 0.19]]);
        line([[c * 0.11 - s * 0.05, s * 0.11 + c * 0.05], [c * 0.15, s * 0.15], [c * 0.11 + s * 0.05, s * 0.11 - c * 0.05]]);
      }
      break;
    case 'invis':
      /* an eye, dashed */
      g.setLineDash([0.04, 0.035]);
      g.beginPath();
      g.moveTo(-0.2, 0);
      g.quadraticCurveTo(0, -0.17, 0.2, 0);
      g.quadraticCurveTo(0, 0.17, -0.2, 0);
      g.stroke();
      g.setLineDash([]);
      g.beginPath();
      g.arc(0, 0, 0.055, 0, Math.PI * 2);
      g.fill();
      break;
    case 'shrink':
      /* four arrows pointing in at a small dot */
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
        line([[c * 0.2, s * 0.2], [c * 0.08, s * 0.08]]);
        line([[c * 0.08 + (c - s) * 0.05, s * 0.08 + (s + c) * 0.05], [c * 0.08, s * 0.08], [c * 0.08 + (c + s) * 0.05, s * 0.08 + (s - c) * 0.05]]);
      }
      break;
    case 'grow':
      /* a small ring inside a big one, arrows out */
      g.beginPath();
      g.arc(0, 0, 0.07, 0, Math.PI * 2);
      g.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
        line([[c * 0.11, s * 0.11], [c * 0.21, s * 0.21]]);
        line([[c * 0.21 - (c - s) * 0.06, s * 0.21 - (s + c) * 0.06], [c * 0.21, s * 0.21], [c * 0.21 - (c + s) * 0.06, s * 0.21 - (s - c) * 0.06]]);
      }
      break;
    case 'light':
      /* a feather */
      g.beginPath();
      g.moveTo(-0.15, 0.19);
      g.quadraticCurveTo(-0.12, -0.12, 0.16, -0.2);
      g.quadraticCurveTo(0.12, 0.08, -0.15, 0.19);
      g.fillStyle = withA(color, 0.3);
      g.fill();
      g.stroke();
      line([[-0.15, 0.19], [0.1, -0.13]]);
      break;
    case 'dash':
      /* three chevrons */
      for (const dx of [-0.12, 0, 0.12]) line([[dx - 0.05, -0.13], [dx + 0.05, 0], [dx - 0.05, 0.13]]);
      break;
    case 'magnet':
      /* a horseshoe magnet, its tips pale */
      g.lineWidth = 0.075;
      g.beginPath();
      g.arc(0, 0.01, 0.13, Math.PI, 0, true);
      g.lineTo(0.13, -0.15);
      g.moveTo(-0.13, 0.01);
      g.lineTo(-0.13, -0.15);
      g.stroke();
      g.strokeStyle = '#f2f2f2';
      line([[-0.13, -0.11], [-0.13, -0.17]]);
      line([[0.13, -0.11], [0.13, -0.17]]);
      break;
    case 'repel':
      /* a dot with arcs going out */
      g.beginPath();
      g.arc(0, 0, 0.05, 0, Math.PI * 2);
      g.fill();
      for (const r of [0.11, 0.18]) for (const a0 of [0, Math.PI]) {
        g.beginPath();
        g.arc(0, 0, r, a0 - 0.7, a0 + 0.7);
        g.stroke();
      }
      break;
    case 'bouncy':
      /* a spring */
      line([[-0.18, 0.14], [-0.12, -0.12], [-0.04, 0.14], [0.04, -0.12], [0.12, 0.14], [0.18, -0.12]]);
      break;
    case 'brake':
      /* a stop sign's octagon with a bar */
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        g.lineTo(Math.cos(a) * 0.19, Math.sin(a) * 0.19);
      }
      g.closePath();
      g.stroke();
      line([[-0.09, 0], [0.09, 0]]);
      break;
    case 'oil':
      /* a drop, with a sheen */
      g.beginPath();
      g.moveTo(0, -0.2);
      g.bezierCurveTo(0.05, -0.11, 0.15, -0.02, 0.15, 0.06);
      g.arc(0, 0.06, 0.15, 0, Math.PI);
      g.bezierCurveTo(-0.15, -0.02, -0.05, -0.11, 0, -0.2);
      g.fillStyle = '#2a2018';
      g.fill();
      g.strokeStyle = '#d9b98a';
      g.lineWidth = 0.035;
      g.stroke();
      g.strokeStyle = 'rgba(160,220,255,0.8)';
      g.beginPath();
      g.arc(-0.03, 0.06, 0.08, Math.PI * 1.1, Math.PI * 1.6);
      g.stroke();
      break;
    case 'mine':
      drawMineShape(g, 0, 0, 0.15, '#ff4d4d', 1);
      break;
    case 'blink':
      /* a dotted jump: a ball outline, then a solid one ahead */
      g.setLineDash([0.03, 0.03]);
      g.beginPath();
      g.arc(-0.1, 0.03, 0.08, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      g.beginPath();
      g.arc(0.11, -0.03, 0.08, 0, Math.PI * 2);
      g.fill();
      line([[-0.01, 0.01], [0.02, 0]]);
      break;
    case 'grapple':
      /* a grappling hook: a ring, a shaft and two barbs curling up */
      g.beginPath();
      g.arc(0, -0.15, 0.045, 0, Math.PI * 2);
      g.stroke();
      line([[0, -0.1], [0, 0.13]]);
      g.beginPath();
      g.moveTo(0, 0.13);
      g.quadraticCurveTo(-0.17, 0.15, -0.16, -0.02);
      g.moveTo(0, 0.13);
      g.quadraticCurveTo(0.17, 0.15, 0.16, -0.02);
      g.stroke();
      line([[-0.16, -0.02], [-0.11, 0.02]]);
      line([[0.16, -0.02], [0.11, 0.02]]);
      break;
    case 'shock':
      /* a lightning bolt, filled, with a white core line */
      g.beginPath();
      g.moveTo(0.06, -0.21);
      g.lineTo(-0.12, 0.03);
      g.lineTo(-0.01, 0.03);
      g.lineTo(-0.07, 0.21);
      g.lineTo(0.13, -0.05);
      g.lineTo(0.02, -0.05);
      g.closePath();
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = 0.025;
      line([[0.04, -0.16], [-0.07, 0], [0.01, 0], [-0.04, 0.14]]);
      break;
    case 'slowmo': {
      /* an hourglass: two glass bulbs between bars, most of the sand run down */
      line([[-0.14, -0.2], [0.14, -0.2]]);
      line([[-0.14, 0.2], [0.14, 0.2]]);
      g.beginPath();
      g.moveTo(-0.11, -0.2);
      g.quadraticCurveTo(-0.1, -0.05, 0, 0);
      g.quadraticCurveTo(-0.1, 0.05, -0.11, 0.2);
      g.moveTo(0.11, -0.2);
      g.quadraticCurveTo(0.1, -0.05, 0, 0);
      g.quadraticCurveTo(0.1, 0.05, 0.11, 0.2);
      g.stroke();
      g.beginPath();
      g.moveTo(-0.08, 0.18);
      g.quadraticCurveTo(0, 0.06, 0.08, 0.18);
      g.closePath();
      g.fill();
      g.beginPath();
      g.moveTo(-0.05, -0.13);
      g.lineTo(0.05, -0.13);
      g.lineTo(0, -0.07);
      g.closePath();
      g.fill();
      line([[0, 0], [0, 0.12]]);
      break;
    }
    case 'triple':
      /* three chevrons stacked up */
      for (let i = 0; i < 3; i++) line([[-0.13, 0.13 - i * 0.12], [0, 0.03 - i * 0.12], [0.13, 0.13 - i * 0.12]]);
      break;
    case 'walljump':
      /* a wall at the left and a kick off it, up and right */
      g.lineWidth = 0.06;
      line([[-0.17, -0.2], [-0.17, 0.2]]);
      g.lineWidth = 0.05;
      line([[-0.1, 0.14], [0.14, -0.12]]);
      line([[0.03, -0.13], [0.15, -0.13], [0.15, -0.01]]);
      break;
    case 'glide':
      /* two wings */
      g.beginPath();
      g.moveTo(0, 0.04);
      g.quadraticCurveTo(-0.1, -0.16, -0.22, -0.04);
      g.quadraticCurveTo(-0.12, -0.02, 0, 0.04);
      g.quadraticCurveTo(0.12, -0.02, 0.22, -0.04);
      g.quadraticCurveTo(0.1, -0.16, 0, 0.04);
      g.fill();
      line([[0, 0.04], [0, 0.18]]);
      break;
    case 'pound':
      /* down onto the floor, with a burst */
      line([[0, -0.2], [0, 0.06]]);
      line([[-0.08, -0.02], [0, 0.07], [0.08, -0.02]]);
      line([[-0.2, 0.15], [0.2, 0.15]]);
      line([[-0.16, 0.08], [-0.21, 0.03]]);
      line([[0.16, 0.08], [0.21, 0.03]]);
      break;
    case 'jet':
      /* a flame pointing down, thrusting up */
      g.beginPath();
      g.moveTo(0, -0.2);
      g.quadraticCurveTo(0.15, -0.02, 0.07, 0.12);
      g.quadraticCurveTo(0.03, 0.04, 0, 0.21);
      g.quadraticCurveTo(-0.03, 0.04, -0.07, 0.12);
      g.quadraticCurveTo(-0.15, -0.02, 0, -0.2);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.85)';
      g.beginPath();
      g.ellipse(0, -0.02, 0.035, 0.07, 0, 0, Math.PI * 2);
      g.fill();
      break;
    case 'sitter':
      /* a block, with an arrow dropping onto it */
      g.lineWidth = 0.05;
      g.strokeRect(-0.13, -0.01, 0.26, 0.2);
      g.globalAlpha = 0.45;
      g.fillRect(-0.13, -0.01, 0.26, 0.2);
      g.globalAlpha = 1;
      line([[0, -0.22], [0, -0.07]]);
      line([[-0.06, -0.12], [0, -0.06], [0.06, -0.12]]);
      break;
    case 'heavy':
      /* a kettlebell (heavyArt.ts) */
      drawHeavyIcon(g, color);
      break;
    case 'rocket':
      /* a rocket with its flame (srArt.ts) */
      drawRocketIcon(g, color);
      break;
    case 'spin':
      /* a spiral (srArt.ts) */
      drawSpinIcon(g, color);
      break;
    case 'swap':
      line([[-0.18, -0.07], [0.16, -0.07]]);
      line([[0.09, -0.14], [0.17, -0.07], [0.09, 0]]);
      line([[0.18, 0.07], [-0.16, 0.07]]);
      line([[-0.09, 0], [-0.17, 0.07], [-0.09, 0.14]]);
      break;
    default:
      /* a kind this page does not know (a newer server's, shared/puInfo.ts): a plain ring and dot */
      g.beginPath();
      g.arc(0, 0, 0.14, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(0, 0, 0.045, 0, Math.PI * 2);
      g.fill();
  }
}

/* A mine's body: a dark disc with studs round it and a light in the middle */
function drawMineShape(g: CanvasRenderingContext2D, x: number, y: number, r: number, light: string, glow: number) {
  g.fillStyle = '#5a6272';
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    g.beginPath();
    g.arc(x + Math.cos(a) * r * 1.05, y + Math.sin(a) * r * 1.05, r * 0.22, 0, Math.PI * 2);
    g.fill();
  }
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  g.lineWidth = r * 0.12;
  g.stroke();
  g.fillStyle = withA(light, 0.35 + 0.65 * glow);
  g.beginPath();
  g.arc(x, y, r * 0.38, 0, Math.PI * 2);
  g.fill();
}

/* A Mine on the floor, in its team's color: it blinks slowly while arming, then fast once armed. */
export function drawMine(g: CanvasRenderingContext2D, x: number, y: number, teamColor: string, armed: boolean, t: number) {
  const r = 0.24;
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.beginPath();
  g.ellipse(x + 0.03, y + 0.06, r * 1.25, r * 1.1, 0, 0, Math.PI * 2);
  g.fill();
  const glow = armed ? (Math.sin(t * 14) > 0 ? 1 : 0.2) : 0.5 + 0.5 * Math.sin(t * 4);
  drawMineShape(g, x, y, r, armed ? '#ff4d4d' : '#ffd166', glow);
  /* a team ring, and once armed its reach */
  g.strokeStyle = teamColor;
  g.lineWidth = 0.04;
  g.beginPath();
  g.arc(x, y, r * 1.45, 0, Math.PI * 2);
  g.stroke();
  if (armed) {
    g.strokeStyle = withA('#ff4d4d', 0.18 + 0.12 * glow);
    g.setLineDash([0.08, 0.1]);
    g.beginPath();
    g.arc(x, y, POWER.mineTrigger, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
  }
}

/* Oil slicks: dark, glossy, with a rainbow sheen; they fade out over their last second and a half. An oily ball's
   trail tiles (tr) are a few dark drip spots instead, fading from the start (quiet: low effects, no glints). */
type OilRim = (t: number) => { color: string; dash: boolean } | null;
export function drawOil(g: CanvasRenderingContext2D, slicks: { x: number; y: number; until: number; tr?: 1; t?: number }[], tick: number, quiet = false, rim?: OilRim) {
  for (const s of slicks) {
    const left = s.until - tick;
    if (left <= 0) continue;
    if (s.tr) {
      drawDrips(g, s.x, s.y, Math.min(1, left / (0.8 * POWER.trailTicks)), quiet);
      continue;
    }
    const a = Math.min(1, left / (1.5 * TICK_RATE));
    const h = ((s.x * 92821) ^ (s.y * 68917)) >>> 0;
    const cx = s.x + 0.5 + ((h % 7) - 3) * 0.03, cy = s.y + 0.5 + (((h >> 3) % 7) - 3) * 0.03;
    g.fillStyle = `rgba(22,16,10,${0.62 * a})`;
    g.beginPath();
    g.ellipse(cx, cy, 0.56, 0.5, (h % 10) / 3, 0, Math.PI * 2);
    g.fill();
    const sheen = g.createLinearGradient(cx - 0.4, cy - 0.3, cx + 0.4, cy + 0.3);
    sheen.addColorStop(0, `rgba(120,80,255,${0.18 * a})`);
    sheen.addColorStop(0.5, `rgba(60,220,200,${0.2 * a})`);
    sheen.addColorStop(1, `rgba(255,200,60,${0.16 * a})`);
    g.fillStyle = sheen;
    g.beginPath();
    g.ellipse(cx - 0.05, cy - 0.06, 0.34, 0.2, (h % 10) / 3, 0, Math.PI * 2);
    g.fill();
    const r = s.t && rim ? rim(s.t) : null;
    if (r) {
      g.strokeStyle = r.color;
      g.globalAlpha = 0.85 * a;
      g.lineWidth = 0.07;
      g.setLineDash(r.dash ? [0.16, 0.12] : []);
      g.beginPath();
      g.ellipse(cx, cy, 0.56, 0.5, (h % 10) / 3, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
  }
}

/* one trail tile's drip spots: the same few blots each time (from the tile), a glint on each unless quiet */
function drawDrips(g: CanvasRenderingContext2D, x: number, y: number, a: number, quiet: boolean) {
  let h = ((x * 92821) ^ (y * 68917) ^ 0x5bd1e995) >>> 0;
  const rnd = () => ((h = (Math.imul(h, 1103515245) + 12345) >>> 0) >>> 8) / 16777216;
  const n = quiet ? 3 : 5;
  for (let i = 0; i < n; i++) {
    const cx = x + 0.15 + rnd() * 0.7, cy = y + 0.15 + rnd() * 0.7, r = 0.07 + rnd() * 0.1, rot = rnd() * Math.PI;
    g.fillStyle = `rgba(20,14,8,${0.72 * a})`;
    g.beginPath();
    g.ellipse(cx, cy, r * 1.25, r, rot, 0, Math.PI * 2);
    g.fill();
    if (quiet) continue;
    g.fillStyle = `rgba(150,215,230,${0.32 * a})`;
    g.beginPath();
    g.ellipse(cx - r * 0.35, cy - r * 0.35, r * 0.35, r * 0.22, rot, 0, Math.PI * 2);
    g.fill();
  }
}

/* Oily tracks: a glossy coat on a ball that rolled through a slick. k: how oily (1 fresh, down to 0 as it wears off).
   A dark oil glaze over the ball (heavier at the bottom, where it pools) and a sharp wet streak of light; unless quiet (low effects), a rainbow oil film slides over it and the streak
   glints. */
export function drawOily(g: CanvasRenderingContext2D, x: number, y: number, R: number, k: number, t: number, quiet: boolean) {
  if (k <= 0) return;
  g.save();
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.clip();
  const glaze = g.createLinearGradient(x, y - R, x, y + R);
  glaze.addColorStop(0, `rgba(18,12,6,${0.38 * k})`);
  glaze.addColorStop(0.55, `rgba(18,12,6,${0.55 * k})`);
  glaze.addColorStop(1, `rgba(10,6,2,${0.82 * k})`);
  g.fillStyle = glaze;
  g.fillRect(x - R, y - R, R * 2, R * 2);
  if (!quiet) {
    /* (the film slides from fully above to fully below and fades at both ends, so each loop starts unseen) */
    const f = (t * 0.4) % 1, fk = k * Math.sin(Math.PI * f);
    const off = -2.4 * R + f * 4.8 * R;
    const film = g.createLinearGradient(x - R, y + off - R, x + R, y + off + R);
    film.addColorStop(0, 'rgba(120,80,255,0)');
    film.addColorStop(0.3, `rgba(120,80,255,${0.38 * fk})`);
    film.addColorStop(0.5, `rgba(60,220,200,${0.42 * fk})`);
    film.addColorStop(0.7, `rgba(255,200,60,${0.34 * fk})`);
    film.addColorStop(1, 'rgba(255,200,60,0)');
    g.fillStyle = film;
    g.fillRect(x - R, y - R, R * 2, R * 2);
  }
  /* a curved wet streak along the upper left, crisp at its middle */
  const shine = (quiet ? 0.85 : 0.7 + 0.3 * Math.sin(t * 5)) * k;
  g.strokeStyle = `rgba(255,255,255,${shine})`;
  g.lineCap = 'round';
  g.lineWidth = R * 0.14;
  g.beginPath();
  g.arc(x, y, R * 0.68, Math.PI * 1.08, Math.PI * 1.42);
  g.stroke();
  g.fillStyle = `rgba(255,255,255,${shine})`;
  g.beginPath();
  g.arc(x + R * 0.12, y - R * 0.66, R * 0.07, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

/* "Show next powerup": the next one's icon, faded, in the empty orb (its seconds: Respawn timers, respawnTimers.ts) */
export function drawPuNext(g: CanvasRenderingContext2D, x: number, y: number, color: string, icon: () => void) {
  g.save();
  g.translate(x, y);
  g.globalAlpha = 0.55;
  g.scale(0.75, 0.75);
  icon();
  g.restore();
  void color;
}

/* The extra powerups' marks on a ball (after its own art, before paralysis sparks). Inside the ball, so its edge stays
   exactly where it touches, except the fields of Magnet and Repel, which show their reach, and the charge pips. */
export function drawPowerMarks(g: CanvasRenderingContext2D, x: number, y: number, R: number, flags: number, t: number, pips = true) {
  const C = EXTRA_PU_COLOR as Record<PowerupKind, string>;
  const inside = (draw: () => void) => {
    g.save();
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.clip();
    draw();
    g.restore();
  };
  const rim = (color: string, a: number) => {
    const gr = g.createRadialGradient(x, y, R * 0.45, x, y, R);
    gr.addColorStop(0, withA(color, 0));
    gr.addColorStop(1, withA(color, a));
    g.fillStyle = gr;
    g.fillRect(x - R, y - R, R * 2, R * 2);
  };
  if (flags & BF_FREEZE) inside(() => {
    /* frosted: an icy rim and a few crystal lines */
    rim(C.freeze, 0.75);
    g.strokeStyle = 'rgba(235,250,255,0.85)';
    g.lineWidth = 0.035;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI + t * 0.6;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * R * 0.8, y + Math.sin(a) * R * 0.8);
      g.lineTo(x - Math.cos(a) * R * 0.8, y - Math.sin(a) * R * 0.8);
      g.stroke();
    }
  });
  if (flags & BF_LIGHT) inside(() => rim(C.light, 0.55 + 0.15 * Math.sin(t * 3)));
  if (flags & BF_OIL) inside(() => {
    const k = (t * 0.55) % 1, fade = Math.sin(Math.PI * k);
    const off = -2.2 * R + k * 4.4 * R;
    const gr = g.createLinearGradient(x - R, y + off - 0.6 * R, x + R, y + off + 0.6 * R);
    gr.addColorStop(0, 'rgba(30,20,10,0)');
    gr.addColorStop(0.5, `rgba(30,20,10,${0.55 * fade})`);
    gr.addColorStop(1, 'rgba(90,200,220,0)');
    g.fillStyle = gr;
    g.fillRect(x - R, y - R, R * 2, R * 2);
  });
  if (flags & BF_BRAKE) inside(() => {
    /* a dark band across the middle with two brake lights in it (reads on a red ball too) */
    g.fillStyle = 'rgba(16,18,26,0.7)';
    g.fillRect(x - R, y - R * 0.18, R * 2, R * 0.36);
    const on = 0.65 + 0.35 * Math.sin(t * 6);
    for (const s of [-1, 1]) {
      g.fillStyle = withA('#ff3b30', on);
      g.beginPath();
      g.arc(x + s * R * 0.45, y, R * 0.13, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = withA('#ffd0cc', on * 0.8);
      g.beginPath();
      g.arc(x + s * R * 0.45, y, R * 0.05, 0, Math.PI * 2);
      g.fill();
    }
  });
  if (flags & BF_BLINK) {
    /* a violet rim that flickers, as if the ball isn't quite all here */
    const f = 0.5 + 0.5 * Math.sin(t * 17) * Math.sin(t * 7);
    g.strokeStyle = withA(C.blink, 0.45 + 0.45 * f);
    g.lineWidth = 0.045;
    g.setLineDash([0.07, 0.05]);
    g.beginPath();
    g.arc(x, y, Math.max(0, R - 0.03), t * 2, t * 2 + Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
  }
  if (actionOf(flags) === 8) {
    /* Grapple ready on Space: a rope-colored dashed rim, turning slowly */
    g.strokeStyle = withA(C.grapple, 0.9);
    g.lineWidth = 0.05;
    g.setLineDash([0.12, 0.07]);
    g.beginPath();
    g.arc(x, y, Math.max(0, R - 0.03), -t, -t + Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
  }
  if (actionOf(flags) === 9) {
    /* Shock ready on Space: short yellow-white crackles just inside the rim, jumping a few times a second */
    let h = (Math.floor(t * 12) * 2654435761) >>> 0;
    const rnd = () => ((h = (Math.imul(h, 1103515245) + 12345) >>> 0) % 1000) / 1000;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (let k = 0; k < 2; k++) {
      const a0 = rnd() * Math.PI * 2;
      const pts: [number, number][] = [];
      for (let i = 0; i <= 4; i++) {
        const a = a0 + i * 0.28, r = R * (0.78 + (i % 2 ? 0.14 : 0) + rnd() * 0.05);
        pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
      }
      for (const [col, w] of [[withA(C.shock, 0.45), 0.09], ['#fffbe0', 0.03]] as const) {
        g.strokeStyle = col;
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(pts[0][0], pts[0][1]);
        for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
        g.stroke();
      }
    }
  }
  /* Slow-mo ready on Space: a small clock face, its hand turning slowly */
  if (actionOf(flags) === 12) drawSlowReady(g, x, y, R, t);
  if (flags & BF_SWAP) {
    g.strokeStyle = withA(C.swap, 0.85);
    g.lineWidth = 0.05;
    for (const k of [0, Math.PI]) {
      g.beginPath();
      g.arc(x, y, Math.max(0, R - 0.03), t * 3 + k, t * 3 + k + Math.PI * 0.6);
      g.stroke();
    }
  }
  if (flags & BF_MINE) inside(() => drawMineShape(g, x, y + R * 0.05, R * 0.32, '#ff4d4d', Math.sin(t * 5) > 0 ? 1 : 0.3));
  if (flags & BF_SHRINK || flags & BF_GROW) {
    /* the size is the effect; a thin rim in its color names it */
    g.strokeStyle = withA(flags & BF_SHRINK ? C.shrink : C.grow, 0.9);
    g.lineWidth = 0.04;
    g.beginPath();
    g.arc(x, y, Math.max(0, R - 0.03), 0, Math.PI * 2);
    g.stroke();
  }
  if (flags & BF_BOUNCY) {
    /* a springy rim that wobbles */
    g.strokeStyle = withA(C.bouncy, 0.95);
    g.lineWidth = 0.05;
    g.beginPath();
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const r = R * (0.88 + 0.05 * Math.sin(a * 6 + t * 12));
      if (i) g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      else g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    g.stroke();
  }
  if (flags & (BF_MAGNET | BF_REPEL)) {
    /* rings of the field: Magnet's close in toward the ball, Repel's run out, both to the edge of their reach */
    for (const [on, color, reach, inward] of [[flags & BF_MAGNET, C.magnet, POWER.magnetRadius, true], [flags & BF_REPEL, C.repel, POWER.repelRadius, false]] as const) {
      if (!on) continue;
      for (let i = 0; i < 2; i++) {
        let k = (t * 0.6 + i / 2) % 1;
        if (inward) k = 1 - k;
        const r = R + (reach - R) * k;
        g.strokeStyle = withA(color, 0.32 * (inward ? k : 1 - k) + 0.04);
        g.lineWidth = 0.05;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.stroke();
      }
    }
  }
  /* charges left, as pips under the ball (the pictures; in a game render.ts lays them out with the other marks under
     the ball, ballStack.ts, and passes pips false) */
  if (!pips) return;
  if (flags & BF_DASH) drawChargePips(g, x, y + R + 0.12, dashCharges(flags), C.dash);
  if (flags & BF_BLINK) drawChargePips(g, x, y + R + (flags & BF_DASH ? 0.26 : 0.12), blinkCharges(flags), C.blink);
}

/* a powerup's charges left: a row of dots centered on x, y (r: each dot's radius, gap: center to center) */
export function drawChargePips(g: CanvasRenderingContext2D, x: number, y: number, n: number, color: string, r = 0.05, gap = 0.16) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    g.beginPath();
    g.arc(x + (i - (n - 1) / 2) * gap, y, r, 0, Math.PI * 2);
    g.fill();
  }
}

/* Cloak: how see-through to draw a cloaked ball (to whoever can see it at all) */
export const cloakAlpha = (flags: number) => (flags & BF_INVIS ? 0.38 : 1);

/* Mystery powerups (shared/puMystery.ts): an orb that's up, its kind unknown. The same glass orb as the others, but its
   shell swirls slowly through the powerups' colors (it could be any of them), a "?" floats in the dark core and a band
   of light sweeps across it every couple of seconds. Centered on 0,0, about 0.7 across; t: seconds. */
const MYSTERY_HUES = ['#39d0c4', '#ff9a3c', '#a6e34a', '#ff6fae', '#4f9dff', '#c56bff'];
export function drawMysteryOrb(g: CanvasRenderingContext2D, t: number) {
  const R0 = 0.34;
  g.save();
  /* shadow */
  g.fillStyle = 'rgba(0,0,0,0.28)';
  g.beginPath();
  g.ellipse(0.03, 0.1, 0.3, 0.26, 0, 0, Math.PI * 2);
  g.fill();
  /* the shell: a slow swirl of every color (a plain violet where conic gradients aren't there) */
  g.beginPath();
  g.arc(0, 0, R0, 0, Math.PI * 2);
  if (typeof g.createConicGradient === 'function') {
    const cg = g.createConicGradient(t * 0.9, 0, 0);
    MYSTERY_HUES.forEach((c, i) => cg.addColorStop(i / MYSTERY_HUES.length, c));
    cg.addColorStop(1, MYSTERY_HUES[0]);
    g.fillStyle = cg;
  } else g.fillStyle = '#9d7bff';
  g.fill();
  /* a white glaze over it, so the swirl reads as glass, not a beach ball */
  const glaze = g.createRadialGradient(-R0 * 0.35, -R0 * 0.4, R0 * 0.08, 0, 0, R0);
  glaze.addColorStop(0, 'rgba(255,255,255,0.7)');
  glaze.addColorStop(0.55, 'rgba(255,255,255,0.12)');
  glaze.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glaze;
  g.fill();
  /* dark glass core */
  const core = g.createRadialGradient(0, 0.02, 0, 0, 0.02, R0 * 0.82);
  core.addColorStop(0, 'rgba(10,14,24,0.92)');
  core.addColorStop(1, 'rgba(10,14,24,0.55)');
  g.fillStyle = core;
  g.beginPath();
  g.arc(0, 0.02, R0 * 0.8, 0, Math.PI * 2);
  g.fill();
  /* the "?": a hook, a stem and a dot, with a soft halo, gently breathing */
  const breathe = 1 + 0.06 * Math.sin(t * 4);
  g.save();
  g.translate(0, 0.01);
  g.scale(breathe, breathe);
  const mark = () => {
    g.beginPath();
    g.arc(0, -0.075, 0.085, Math.PI * 1.02, Math.PI * 2.42);
    g.lineTo(0.004, 0.055);
    g.stroke();
  };
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(255,240,190,0.28)';
  g.lineWidth = 0.13;
  mark();
  g.strokeStyle = '#fff6dc';
  g.lineWidth = 0.065;
  mark();
  g.fillStyle = '#fff6dc';
  g.beginPath();
  g.arc(0.004, 0.14, 0.04, 0, Math.PI * 2);
  g.fill();
  g.restore();
  /* the shimmer: a slanted band of light across the orb, once every 2.4 s */
  const k = (t % 2.4) / 0.9;
  if (k < 1) {
    g.save();
    g.beginPath();
    g.arc(0, 0, R0, 0, Math.PI * 2);
    g.clip();
    const bx = -R0 * 1.6 + k * R0 * 3.2;
    const band = g.createLinearGradient(bx - 0.12, -0.06, bx + 0.12, 0.06);
    band.addColorStop(0, 'rgba(255,255,255,0)');
    band.addColorStop(0.5, `rgba(255,255,255,${0.45 * Math.sin(k * Math.PI)})`);
    band.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = band;
    g.rotate(-0.5);
    g.fillRect(-R0 * 2, -R0 * 2, R0 * 4, R0 * 4);
    g.restore();
  }
  /* rim and shine */
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  g.lineWidth = 0.03;
  g.beginPath();
  g.arc(0, 0, R0 - 0.015, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.5)';
  g.beginPath();
  g.ellipse(-R0 * 0.38, -R0 * 0.5, R0 * 0.28, R0 * 0.14, -0.6, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

/* A Sitter block on the floor (shared/sitter.ts): a heavy stone block edged in its team's color, with corner rivets.
   Its edge wears down as its time runs out and it blinks over the last 3 s. half: half its side; left: share of its
   time left (1 just dropped); t: seconds, for the blink. */
export function drawSitter(g: CanvasRenderingContext2D, x: number, y: number, half: number, teamColor: string, left: number, t: number, quiet = false) {
  const h = half;
  const blink = left < 0.15 && !quiet ? 0.55 + 0.45 * (Math.sin(t * 16) > 0 ? 1 : 0) : 1;
  g.save();
  g.globalAlpha *= blink;
  /* shadow */
  g.fillStyle = 'rgba(0,0,0,0.32)';
  g.fillRect(x - h + 0.05, y - h + 0.08, h * 2, h * 2);
  /* body: lighter at the top left */
  const grd = g.createLinearGradient(x - h, y - h, x + h, y + h);
  grd.addColorStop(0, '#8d8f99');
  grd.addColorStop(1, '#4b4d57');
  g.fillStyle = grd;
  g.fillRect(x - h, y - h, h * 2, h * 2);
  /* an inner bevel */
  g.strokeStyle = 'rgba(255,255,255,0.22)';
  g.lineWidth = 0.035;
  g.strokeRect(x - h + 0.09, y - h + 0.09, h * 2 - 0.18, h * 2 - 0.18);
  /* team edge, worn down clockwise as time runs out */
  g.strokeStyle = teamColor;
  g.lineWidth = 0.075;
  g.lineCap = 'butt';
  const side = h * 2 - 0.0375 * 2, per = side * 4;
  g.setLineDash([Math.max(0.0001, per * left), per]);
  g.beginPath();
  g.moveTo(x - h + 0.0375, y - h + 0.0375);
  g.lineTo(x + h - 0.0375, y - h + 0.0375);
  g.lineTo(x + h - 0.0375, y + h - 0.0375);
  g.lineTo(x - h + 0.0375, y + h - 0.0375);
  g.closePath();
  g.stroke();
  g.setLineDash([]);
  /* rivets */
  g.fillStyle = 'rgba(255,255,255,0.5)';
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    g.beginPath();
    g.arc(x + sx * (h - 0.16), y + sy * (h - 0.16), 0.035, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/* A rotating powerup orb's next powerup (shared/puRotate.ts): its icon small at the orb's top right on a dark disc, with
   a ring that fills as the turn comes (k: 0 just turned, 1 about to). */
export function drawPuRotNext(g: CanvasRenderingContext2D, x: number, y: number, color: string, icon: () => void, k: number) {
  const cx = x + 0.34, cy = y - 0.34, r = 0.19;
  g.save();
  g.fillStyle = 'rgba(10,14,24,0.82)';
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.25)';
  g.lineWidth = 0.03;
  g.stroke();
  g.strokeStyle = color;
  g.lineWidth = 0.035;
  g.beginPath();
  g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, k)));
  g.stroke();
  g.translate(cx, cy);
  g.scale(0.7, 0.7);
  icon();
  g.restore();
}

/* Triple Jump's jumps left: dots under the ball, lit for each one left (total: how many it can hold) */
export function drawJumpPips(g: CanvasRenderingContext2D, x: number, y: number, left: number, total: number, color: string, r = 0.06, gap = 0.2) {
  g.save();
  for (let i = 0; i < total; i++) {
    const px = x + (i - (total - 1) / 2) * gap;
    g.beginPath();
    g.arc(px, y, r, 0, Math.PI * 2);
    g.fillStyle = i < left ? color : 'rgba(255,255,255,0.18)';
    g.fill();
    if (i < left) {
      g.strokeStyle = 'rgba(255,255,255,0.7)';
      g.lineWidth = 0.015;
      g.stroke();
    }
  }
  g.restore();
}

export class JumpMark {
  draw(g: CanvasRenderingContext2D, x: number, y: number, left: number, most: number, light = false, r = 0.075, gap = 0.22): number {
    if (left < 0 || most <= 0) return 0;
    const n = Math.min(left, most);
    g.save();
    g.lineWidth = 0.022;
    for (let i = 0; i < most; i++) {
      g.beginPath();
      g.arc(x + (i - (most - 1) / 2) * gap, y, i < n ? r : r * 0.84, 0, Math.PI * 2);
      if (i < n) {
        g.fillStyle = light ? 'rgba(24,28,40,0.82)' : 'rgba(255,255,255,0.88)';
        g.fill();
        g.strokeStyle = light ? 'rgba(255,255,255,0.8)' : 'rgba(0,0,0,0.45)';
      } else g.strokeStyle = light ? 'rgba(24,28,40,0.55)' : 'rgba(255,255,255,0.5)';
      g.stroke();
    }
    g.restore();
    return n;
  }
}

export function drawDashHint(g: CanvasRenderingContext2D, x: number, y: number, R: number, ang: number, light = false, out = R + STACK.hintOut) {
  /* (out: where its base starts; in a game, past the marks under the ball, ballStack.ts hintOut) */
  const c = Math.cos(ang), s = Math.sin(ang), r0 = out, r1 = out + STACK.hintLen, w = STACK.hintHalf;
  const tx = x + c * r1, ty = y + s * r1, bx = x + c * r0, by = y + s * r0;
  g.save();
  g.beginPath();
  g.moveTo(tx, ty);
  g.lineTo(bx - s * w, by + c * w);
  g.lineTo(bx + s * w, by - c * w);
  g.closePath();
  g.lineJoin = 'round';
  /* the rim first, the fill over its inner half */
  g.lineWidth = STACK.hintLine;
  g.strokeStyle = light ? 'rgba(255,255,255,0.92)' : 'rgba(0,0,0,0.72)';
  g.stroke();
  g.fillStyle = light ? 'rgba(24,28,40,0.95)' : 'rgba(255,255,255,0.97)';
  g.fill();
  g.restore();
}

/* The gravity powerups on a ball as it moves (the game and the Learn pictures): Glide's wings while it floats down
   (k > 0: gliding), Jet Burst's flame for a moment after a burst (k: 0 to 1 into it), a Ground Pound's streak while it
   slams and its ring on landing (k: 0 to 1 after it), Triple Jump's ring under an air jump, Wall Jump's dust. */
export function drawGpMove(g: CanvasRenderingContext2D, kind: string, x: number, y: number, k: number, t: number) {
  const col = EXTRA_PU_COLOR[kind as PowerupKind] ?? '#ffffff';
  g.save();
  if (kind === 'glide' && k > 0) {
    const flap = Math.sin(t * 9) * 0.07;
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(x + s * 0.3, y - 0.1);
      g.quadraticCurveTo(x + s * 0.6, y - 0.62 - flap, x + s * 1.1, y - 0.3 + flap);
      g.quadraticCurveTo(x + s * 0.8, y - 0.22, x + s * 0.95, y - 0.05 + flap);
      g.quadraticCurveTo(x + s * 0.6, y - 0.12, x + s * 0.3, y + 0.12);
      g.fillStyle = withA(col, 0.72);
      g.fill();
      g.strokeStyle = withA('#ffffff', 0.7);
      g.lineWidth = 0.03;
      g.stroke();
    }
  } else if (kind === 'jet' && k < 0.6) {
    const a = 1 - k / 0.6;
    const fl = g.createLinearGradient(x, y + 0.3, x, y + 1.6);
    fl.addColorStop(0, withA('#ffffff', 0.95 * a));
    fl.addColorStop(0.25, withA(col, 0.95 * a));
    fl.addColorStop(0.65, withA('#ff5a1f', 0.7 * a));
    fl.addColorStop(1, withA('#ff5a1f', 0));
    g.fillStyle = fl;
    g.beginPath();
    g.moveTo(x - 0.3, y + 0.3);
    g.quadraticCurveTo(x - 0.12, y + 1.1, x, y + 1.7 + Math.sin(t * 40) * 0.1);
    g.quadraticCurveTo(x + 0.12, y + 1.1, x + 0.3, y + 0.3);
    g.fill();
  } else if (kind === 'pound') {
    if (k <= 0) {
      g.strokeStyle = withA(col, 0.5);
      g.lineWidth = 0.06;
      for (const dx of [-0.22, 0, 0.22]) {
        g.beginPath();
        g.moveTo(x + dx, y - 0.6);
        g.lineTo(x + dx, y - 1.2);
        g.stroke();
      }
    } else if (k < 1) {
      g.strokeStyle = withA(col, 0.8 * (1 - k));
      g.lineWidth = 0.08;
      g.beginPath();
      g.ellipse(x, y + 0.42, 0.4 + k * 2.6, (0.4 + k * 2.6) * 0.28, 0, 0, Math.PI * 2);
      g.stroke();
    }
  } else if (kind === 'triple' && k < 0.35) {
    g.strokeStyle = withA(col, 0.8 * (1 - k / 0.35));
    g.lineWidth = 0.05;
    g.beginPath();
    g.ellipse(x, y + 0.5, 0.3 + k, 0.1 + k * 0.3, 0, 0, Math.PI * 2);
    g.stroke();
  } else if (kind === 'walljump' && k < 0.3) {
    g.fillStyle = withA(col, 0.7 * (1 - k / 0.3));
    for (let i = 0; i < 5; i++) {
      g.beginPath();
      g.arc(x + Math.cos(i * 1.3) * (0.3 + k), y + Math.sin(i * 1.3) * (0.3 + k), 0.04, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.restore();
}
