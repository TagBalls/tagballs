import { PHYS } from '../../shared/constants';
import { tossAt, tossPath, type TossPath } from '../../shared/eggToss';
import { makeEggSplat } from './eggArt';

const EGG_MARKS = {
  wallMs: 6_000,
  floorMs: 4_000,
  /* on the map at once, and from one thrower */
  max: 16,
  perTosser: 5,
  /* past `crowd` on the map, a new one's life shrinks, to crowdLife of it at `max` */
  crowd: 6,
  crowdLife: 0.4,
  /* one pushed out over a limit fades over this */
  fadeOutMs: 300,
  /* one that would reach a protected piece shows only this long */
  momentMs: 700,
  /* splats landing on one another build up at most this many times */
  buildUp: 3,
  /* Fewer effects or Low quality: the newest cheapMax only, cheapScale the size, for cheapMs; cheapBall on a ball */
  cheapMs: 1_500,
  cheapMax: 6,
  cheapScale: 0.6,
  cheapBall: 2,
};
/* the pieces a splat keeps off (only a moment over one): a ball's name tag and a carried flag are drawn over splats */
const KEEP_CLEAR = new Set(['flag', 'spawn', 'powerup', 'button', 'gate', 'endzone', 'portal', 'boost', 'bomb', 'rally', 'egg', 'checkpoint', 'exit', 'swappad', 'spike', 'bumper', 'whitehole', 'laser', 'trap', 'spikesw']);
const PIECE_R = 0.5;
/* whether a splat of radius r at (x, y) reaches a protected piece or pad */
export function eggNear(features: readonly { type: string; cx: number; cy: number }[], pads: readonly { x: number; y: number; r: number }[], x: number, y: number, r: number) {
  for (const p of pads) if (Math.abs(p.x - x) < r + p.r && Math.abs(p.y - y) < r + p.r && Math.hypot(p.x - x, p.y - y) < r + p.r) return true;
  for (const f of features) {
    if (!KEEP_CLEAR.has(f.type)) continue;
    const dx = f.cx - x, dy = f.cy - y;
    if (Math.abs(dx) < r + PIECE_R && Math.abs(dy) < r + PIECE_R && Math.hypot(dx, dy) < r + PIECE_R) return true;
  }
  return false;
}
/* splats on a ball: how long each lasts and the most on one ball at once */
export const BALL_MS = 2_500;
const BALL_MAX = 6;
/* landing within this of another wall splat builds it up */
const STACK_R = 0.6;
const VARIANTS = 4;

interface Flight {
  id: number;
  x: number;
  y: number;
  a: number;
  /* when it left (performance.now ms) */
  at: number;
  path: TossPath;
  seed: number;
}
interface EggMark {
  x: number;
  y: number;
  /* the sprite's turn (the wall's outward normal) and size */
  ang: number;
  s: number;
  at: number;
  life: number;
  v: number;
  floor: boolean;
  /* the wall cell it's on (floor splats: the cell under it) */
  cx: number;
  cy: number;
  /* who threw it, and when it's pushed out (fading to then; Infinity: not pushed out) */
  by: number;
  end: number;
}
/* how much of a wall or floor splat shows at `now`: its own fade, and the quick one once pushed out */
export const markFade = (m: EggMark, now: number) => {
  const u = (now - m.at) / m.life;
  if (u >= 1 || now >= m.end) return 0;
  return (1 - u * u) * (m.end === Infinity ? 1 : Math.min(1, (m.end - now) / EGG_MARKS.fadeOutMs));
};
/* the splat's reach from its spot (tiles), for keeping off protected pieces */
const reach = (floor: boolean, s: number) => (floor ? BALL_HALF * s * 0.6 : WALL_HALF * s * 0.55);
interface BallSplat {
  dx: number;
  dy: number;
  rot: number;
  s: number;
  at: number;
  v: number;
  /* which hit on this ball in a row (spreads a pile round it) */
  n: number;
}
interface BallLike {
  id: number;
  x: number;
  y: number;
  flags: number;
}
type Img = HTMLCanvasElement | OffscreenCanvas;

const TAU = Math.PI * 2;
/* a small seeded random: the same variant and turn for the same throw on every client */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- the sprites ---------- */
/* device pixels per tile in the sprites: crisp at the normal zoom on a 2x screen, and twice over when built up */
const P = 96;
/* the wall sprite covers +-WALL_HALF tiles round the hit; the ball one +-BALL_HALF */
const WALL_HALF = 1.6;
const BALL_HALF = 0.6;
const sprites: { wall: Img[]; ball: Img[] } = { wall: [], ball: [] };
function canvas(px: number): Img | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(px, px);
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = c.height = px;
    return c;
  }
  return null;
}
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/* a drip running off the splat along +x (away from the wall): a tapered run ending in a round drop */
function drip(p: Path2D, x: number, y: number, len: number, w: number) {
  p.moveTo(x, y - w);
  p.quadraticCurveTo(x + len * 0.6, y - w * 0.6, x + len, y - w * 0.8);
  p.arc(x + len, y, w * 0.8 + 0.01, -Math.PI / 2, Math.PI / 2);
  p.quadraticCurveTo(x + len * 0.6, y + w * 0.6, x, y + w);
  p.closePath();
}
function bakeWall(r: () => number): Img | null {
  const c = canvas(Math.round(WALL_HALF * 2 * P));
  const g = c?.getContext('2d') as Ctx | null;
  if (!c || !g) return null;
  g.setTransform(P, 0, 0, P, WALL_HALF * P, WALL_HALF * P);
  /* Eggball's wall smash (eggArt.ts), the wall's outward normal along +x */
  const m = makeEggSplat(0, 0, 1, 0, 12);
  /* a few drips running off the wall, white and one of yolk */
  const white = new Path2D(), yolk = new Path2D();
  for (let i = 0; i < 3; i++) drip(white, 0.12, -0.45 + i * 0.4 + (r() - 0.5) * 0.2, 0.35 + r() * 0.45, 0.045 + r() * 0.03);
  drip(yolk, 0.2, (r() - 0.5) * 0.3, 0.3 + r() * 0.25, 0.04);
  g.fillStyle = 'rgba(255,250,236,0.92)';
  g.fill(white);
  g.fillStyle = '#f2a91f';
  g.fill(yolk);
  for (const op of m.ops) {
    if (op.stroke) {
      g.lineWidth = op.stroke;
      g.strokeStyle = op.color;
      g.stroke(op.path);
    } else {
      g.fillStyle = op.color;
      g.fill(op.path);
    }
  }
  return c;
}
function bakeBall(r: () => number): Img | null {
  const c = canvas(Math.round(BALL_HALF * 2 * P));
  const g = c?.getContext('2d') as Ctx | null;
  if (!c || !g) return null;
  g.setTransform(P, 0, 0, P, BALL_HALF * P, BALL_HALF * P);
  /* the white: a ragged blob with a run or two, the yolk in it, a shine */
  const white = new Path2D();
  const n = 12, pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * TAU, rr = 0.34 * (1 + (r() - 0.5) * 0.4);
    pts.push([Math.cos(t) * rr, Math.sin(t) * rr]);
  }
  const mid = (i: number) => [(pts[i][0] + pts[(i + 1) % n][0]) / 2, (pts[i][1] + pts[(i + 1) % n][1]) / 2];
  const m0 = mid(n - 1);
  white.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const m = mid(i);
    white.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]);
  }
  white.closePath();
  for (let i = 0; i < 2; i++) drip(white, 0.2, (i ? 0.1 : -0.12) + (r() - 0.5) * 0.06, 0.1 + r() * 0.12, 0.045);
  g.fillStyle = 'rgba(255,250,236,0.95)';
  g.fill(white);
  g.lineWidth = 0.018;
  g.strokeStyle = 'rgba(200,180,140,0.6)';
  g.stroke(white);
  const yx = (r() - 0.5) * 0.08, yy = (r() - 0.5) * 0.08;
  g.beginPath();
  g.arc(yx, yy, 0.12, 0, TAU);
  g.fillStyle = '#f7b52c';
  g.fill();
  g.lineWidth = 0.016;
  g.strokeStyle = 'rgba(196,112,20,0.7)';
  g.stroke();
  g.beginPath();
  g.arc(yx - 0.035, yy - 0.035, 0.028, 0, TAU);
  g.fillStyle = 'rgba(255,255,255,0.8)';
  g.fill();
  return c;
}
/* the sprites, made once (the first throw anyone makes) */
function bake() {
  if (sprites.wall.length) return;
  const r = rng(0x5eed);
  for (let i = 0; i < VARIANTS; i++) {
    const w = bakeWall(r), b = bakeBall(r);
    if (!w || !b) return;
    sprites.wall.push(w);
    sprites.ball.push(b);
  }
}

export class EggToss {
  flights: Flight[] = [];
  marks: EggMark[] = [];
  onBalls = new Map<number, BallSplat[]>();
  /* each landing (tests and the renderer's burst): where, on what */
  landed: { k: 'wall' | 'floor' | 'ball'; x: number; y: number; nx: number; ny: number; id?: number; cx?: number; cy?: number }[] = [];
  /* the limits (shared) and, set by the renderer, whether a splat at (x, y) of radius r reaches a protected piece */
  readonly limits = EGG_MARKS;
  guard: ((x: number, y: number, r: number) => boolean) | null = null;
  onLand: ((x: number, y: number) => void) | null = null;

  /* anything to step or draw over the balls (the wall marks draw with the floor's splats) */
  get busy() {
    return this.flights.length > 0 || this.onBalls.size > 0;
  }

  /* A throw: `id`'s ball at (x, y), angle a, leaving at `at` (performance.now ms); `m` the floor it's thrown on. */
  toss(m: { w: number; h: number; grid: string[][] }, id: number, x: number, y: number, a: number, at: number, seed: number, r: number = PHYS.ballRadius) {
    bake();
    const path = tossPath(m, x, y, a, r);
    this.flights.push({ id, x, y, a, at, path, seed });
    if (this.flights.length > 40) this.flights.shift();
    return path;
  }

  /* Moves the eggs to `now`: a ball in the way takes one (not the thrower's), else it lands where its path ends.
     `size(b)`: a ball's radius. `hide(id)`: balls not drawn now. */
  step(now: number, balls: readonly BallLike[], alive: (b: BallLike) => boolean, size: (b: BallLike) => number, hide?: (id: number) => boolean) {
    this.landed.length = 0;
    let n = 0;
    const F = this.flights;
    for (let i = 0; i < F.length; i++) {
      const f = F[i];
      if (now < f.at) {
        F[n++] = f;
        continue;
      }
      const p = tossAt(f.path, f.x, f.y, f.a, now - f.at);
      let hit: BallLike | null = null;
      if (!f.path.close) {
        for (const b of balls) {
          if (b.id === f.id || !alive(b) || hide?.(b.id)) continue;
          const rr = size(b) + 0.08;
          if ((b.x - p.x) ** 2 + (b.y - p.y) ** 2 < rr * rr) {
            hit = b;
            break;
          }
        }
      }
      if (hit) this.hitBall(hit, p.x, p.y, size(hit), now, f.seed);
      else if (p.done) this.land(f, now);
      else F[n++] = f;
    }
    F.length = n;
    if (this.onLand) for (const h of this.landed) {
      try {
        this.onLand(h.x, h.y);
      } catch {
        /* no audio here */
      }
    }
    /* ball splats wear off; a popped ball loses them */
    if (this.onBalls.size) {
      for (const [id, list] of this.onBalls) {
        let k = 0;
        for (const s of list) if (now - s.at < BALL_MS) list[k++] = s;
        list.length = k;
        if (!k) this.onBalls.delete(id);
      }
      for (const b of balls) if (!alive(b)) this.onBalls.delete(b.id);
    }
  }

  private hitBall(b: BallLike, x: number, y: number, R: number, now: number, seed: number) {
    const r = rng(seed);
    const list = this.onBalls.get(b.id) ?? [];
    /* where it struck, pulled in, then spread round the ball by how many are on it already, so a pile covers it */
    const k = list.length ? list[list.length - 1].n + 1 : 0;
    let dx = ((x - b.x) / R) * 0.45, dy = ((y - b.y) / R) * 0.45;
    if (k) {
      const t = k * 2.4 + r() * 0.6;
      dx += Math.cos(t) * 0.4;
      dy += Math.sin(t) * 0.4;
    }
    const d = Math.hypot(dx, dy);
    if (d > 0.55) (dx *= 0.55 / d), (dy *= 0.55 / d);
    list.push({ dx, dy, rot: r() * TAU, s: 1 + Math.min(k, 4) * 0.08, at: now, v: Math.floor(r() * VARIANTS), n: k });
    if (list.length > BALL_MAX) list.shift();
    this.onBalls.set(b.id, list);
    this.landed.push({ k: 'ball', x, y, nx: (x - b.x) / R, ny: (y - b.y) / R, id: b.id });
  }

  private land(f: Flight, now: number) {
    const p = f.path;
    if (p.end === 'gone') return;
    const r = rng(f.seed);
    const v = Math.floor(r() * VARIANTS);
    if (p.end === 'floor') {
      this.mark({ x: p.x, y: p.y, ang: r() * TAU, s: 1.6, at: now, life: EGG_MARKS.floorMs, v, floor: true, cx: p.cx, cy: p.cy, by: f.id, end: Infinity });
      this.landed.push({ k: 'floor', x: p.x, y: p.y, nx: 0, ny: 0 });
      return;
    }
    /* build-up: each splat already here (same face) makes this one bigger */
    let near = 0;
    for (const m of this.marks) if (!m.floor && (m.x - p.x) ** 2 + (m.y - p.y) ** 2 < STACK_R * STACK_R && Math.cos(m.ang - Math.atan2(p.ny, p.nx)) > 0.7) near++;
    const s = (p.close ? 1.45 : 1) * (1 + Math.min(near, EGG_MARKS.buildUp) * 0.16);
    this.mark({ x: p.x, y: p.y, ang: Math.atan2(p.ny, p.nx), s, at: now, life: EGG_MARKS.wallMs, v, floor: false, cx: p.cx, cy: p.cy, by: f.id, end: Infinity });
    this.landed.push({ k: 'wall', x: p.x, y: p.y, nx: p.nx, ny: p.ny, cx: p.cx, cy: p.cy });
  }
  /* A new splat, within the limits: over the thrower's own limit their oldest fades out; over the map's, the oldest of
     whoever has the most (the thrower's own when they're among them). Its life shrinks as the map fills, and one that
     would reach a protected piece shows only for a moment. */
  private mark(m: EggMark) {
    const L = EGG_MARKS, now = m.at;
    let live = 0, mine = 0;
    const per = new Map<number, number>();
    /* (those already fading out don't count) */
    for (const x of this.marks) {
      if (x.end !== Infinity || now - x.at >= x.life) continue;
      live++;
      if (x.by === m.by) mine++;
      per.set(x.by, (per.get(x.by) ?? 0) + 1);
    }
    let out = -1;
    if (mine >= L.perTosser) out = m.by;
    else if (live >= L.max) {
      let most = 0;
      for (const n of per.values()) most = Math.max(most, n);
      if (per.get(m.by) === most) out = m.by;
      else for (const x of this.marks) if (x.end === Infinity && now - x.at < x.life && per.get(x.by) === most) { out = x.by; break; }
    }
    if (out !== -1) {
      /* (the oldest of theirs still alive and not already going) */
      for (const x of this.marks) if (x.by === out && x.end === Infinity && now - x.at < x.life) { x.end = now + L.fadeOutMs; live--; break; }
    }
    if (live > L.crowd) m.life *= Math.max(L.crowdLife, 1 - ((1 - L.crowdLife) * (live - L.crowd)) / Math.max(1, L.max - L.crowd));
    if (this.guard?.(m.x, m.y, reach(m.floor, m.s))) m.life = Math.min(m.life, L.momentMs);
    this.marks.push(m);
    /* (a hard bound, those fading out included) */
    if (this.marks.length > L.max * 2) this.marks.shift();
  }

  /* wall and floor splats, with the floor's splats (ctx in tiles); walls false: the floor's only (a 3D view stands the
     wall ones on the walls' faces, view3d/eggs3d.ts) */
  /* cheap: Fewer effects or Low quality, the newest EGG_MARKS.cheapMax only, smaller, gone after cheapMs */
  drawMarks(g: CanvasRenderingContext2D, now: number, light: boolean, walls = true, cheap = false) {
    const M = this.marks;
    let n = 0;
    for (let i = 0; i < M.length; i++) if (now - M[i].at < M[i].life && now < M[i].end) M[n++] = M[i];
    M.length = n;
    if (!n || !sprites.wall.length) return;
    const was = g.globalAlpha, L = EGG_MARKS;
    let left = cheap ? L.cheapMax : n;
    for (let i = M.length - 1; i >= 0 && left > 0; i--) {
      const m = M[i];
      if (!walls && !m.floor) continue;
      let a = markFade(m, now);
      if (cheap) {
        const u = (now - m.at) / L.cheapMs;
        if (u >= 1) break;
        a = Math.min(a, 1 - u * u);
      }
      left--;
      const img = m.floor ? sprites.ball[m.v] : sprites.wall[m.v];
      const h = (m.floor ? BALL_HALF : WALL_HALF) * m.s * (cheap ? L.cheapScale : 1);
      g.globalAlpha = (light ? 0.95 : 0.88) * a;
      g.save();
      g.translate(m.x, m.y);
      g.rotate(m.ang);
      g.drawImage(img, -h, -h, h * 2, h * 2);
      g.restore();
    }
    g.globalAlpha = was;
  }

  /* splats on balls, over the balls (ctx in tiles); `size(b)` a ball's radius */
  /* (cheap: the newest EGG_MARKS.cheapBall on each ball) */
  drawOnBalls(g: CanvasRenderingContext2D, balls: readonly BallLike[], now: number, size: (b: BallLike) => number, hide?: (id: number) => boolean, cheap = false) {
    if (!this.onBalls.size || !sprites.ball.length) return;
    const was = g.globalAlpha;
    for (const b of balls) {
      const list = this.onBalls.get(b.id);
      if (!list || hide?.(b.id)) continue;
      const R = size(b);
      for (let i = cheap ? Math.max(0, list.length - EGG_MARKS.cheapBall) : 0; i < list.length; i++) {
        const s = list[i];
        const u = (now - s.at) / BALL_MS;
        g.globalAlpha = u < 0.6 ? 1 : Math.max(0, 1 - (u - 0.6) / 0.4);
        const h = BALL_HALF * s.s * (R / PHYS.ballRadius);
        g.save();
        g.translate(b.x + s.dx * R, b.y + s.dy * R);
        g.rotate(s.rot);
        g.drawImage(sprites.ball[s.v], -h, -h, h * 2, h * 2);
        g.restore();
      }
    }
    g.globalAlpha = was;
  }

  /* eggs in the air (ctx in tiles): a shadow on the floor and the egg above it, turning as it flies; shadowOnly: a 3D
     view's floor picture (the egg itself is drawn at its height there, view3d/eggs3d.ts) */
  drawFlights(g: CanvasRenderingContext2D, now: number, quiet: boolean, inView?: (x: number, y: number) => boolean, shadowOnly = false) {
    for (const f of this.flights) {
      if (now < f.at || f.path.close) continue;
      const ms = now - f.at;
      const p = tossAt(f.path, f.x, f.y, f.a, ms);
      if (inView && !inView(p.x, p.y)) continue;
      if (!quiet) {
        g.fillStyle = 'rgba(0,0,0,0.22)';
        g.beginPath();
        g.ellipse(p.x, p.y, 0.1, 0.07, 0, 0, TAU);
        g.fill();
      }
      if (shadowOnly) continue;
      const lift = 1 + p.h * 0.8;
      g.save();
      g.translate(p.x, p.y - p.h);
      g.rotate(f.a + Math.PI / 2 + (quiet ? 0 : (ms / 1000) * 9));
      g.beginPath();
      g.ellipse(0, 0, 0.1 * lift, 0.13 * lift, 0, 0, TAU);
      g.fillStyle = '#fff8ea';
      g.fill();
      g.lineWidth = 0.025;
      g.strokeStyle = 'rgba(58,40,22,0.75)';
      g.stroke();
      g.restore();
    }
  }

  clear() {
    this.flights.length = 0;
    this.marks.length = 0;
    this.onBalls.clear();
    this.landed.length = 0;
  }
}

/* a throw's seed, the same on every client: who and when */
export const tossSeed = (id: number, tick: number) => (Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(tick + 7, 0x85ebca6b)) >>> 0;
/* (for tests) the sprites made so far */
export const eggSprites = () => sprites;
