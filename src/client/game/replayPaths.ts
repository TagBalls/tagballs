/* Paths in the replay viewer (pages/ReplayView.tsx): each ball leaves a fading line of where it was over the last
   few seconds, in its team's color, under the balls. Off, short or long; this browser's choice (P, or the Paths chip).
   A replay feature only: live play never draws them.

   Every frame the lines are built again from the replay's own frames between t - window and t, so they are right
   after a seek, paused, at any speed and in an export, whatever was drawn before. The window is in game time: at 4×
   a line covers as much of the game as at 1×. A line breaks where the ball jumped (a portal, a respawn: more than 3
   tiles between two frames) or was popped. Nothing is allocated per frame: one set of typed arrays is reused and
   grown only when a longer window needs more points. */
import { TICK_RATE } from '../../shared/constants';
import { BF_ALIVE, type BallSnap } from '../../shared/protocol';

export type PathMode = 'off' | 'short' | 'long';
const PATH_MODES: readonly PathMode[] = ['off', 'short', 'long'];
/* how far back each line reaches, seconds of game time */
const PATH_SECS: Record<Exclude<PathMode, 'off'>, number> = { short: 1.5, long: 4 };
export const pathTicks = (m: PathMode) => (m === 'off' ? 0 : Math.round(PATH_SECS[m] * TICK_RATE));
export const nextPathMode = (m: PathMode): PathMode => PATH_MODES[(PATH_MODES.indexOf(m) + 1) % PATH_MODES.length];
/* a jump this far between two frames is a portal or a respawn, not a roll (as lerpBalls in replay.ts) */
const JUMP = 3;
/* the line fades in this many steps, oldest to newest: one stroke each */
const PATH_BANDS = 8;

/* ---------- the choice, kept in this browser ---------- */

const KEY = 'tagballs.replayPaths';
const isMode = (v: unknown): v is PathMode => v === 'off' || v === 'short' || v === 'long';
let mode: PathMode | null = null;
const subs = new Set<() => void>();
export function getPathMode(): PathMode {
  if (mode) return mode;
  let v: unknown = null;
  try {
    v = localStorage.getItem(KEY);
  } catch {
    /* storage can be unavailable: off */
  }
  return (mode = isMode(v) ? v : 'off');
}
export function setPathMode(m: PathMode) {
  mode = m;
  try {
    localStorage.setItem(KEY, m);
  } catch {
    /* storage can be unavailable; the choice still holds for this visit */
  }
  subs.forEach((f) => f());
}
export function onPathMode(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}

/* ---------- the lines ---------- */

/* the frames a replay holds, oldest first (Replay.frames) */
interface PathFrame {
  tick: number;
  balls: Map<number, BallSnap>;
}

/* last frame at or before t (binary search); -1 if none */
function frameAt(f: readonly PathFrame[], t: number) {
  let lo = 0, hi = f.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (f[mid].tick <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/* One ball's line, filled into reused arrays: x, y, the point's age (0 newest, 1 oldest) and whether the line breaks
   before it. */
class PathBuf {
  x = new Float32Array(256);
  y = new Float32Array(256);
  age = new Float32Array(256);
  brk = new Uint8Array(256);
  n = 0;
  /* times the arrays were grown (a test reads it: a steady window never grows them again) */
  grows = 0;
  private ensure(k: number) {
    if (k <= this.x.length) return;
    let size = this.x.length * 2;
    while (size < k) size *= 2;
    const nx = new Float32Array(size), ny = new Float32Array(size), na = new Float32Array(size), nb = new Uint8Array(size);
    nx.set(this.x);
    ny.set(this.y);
    na.set(this.age);
    nb.set(this.brk);
    this.x = nx;
    this.y = ny;
    this.age = na;
    this.brk = nb;
    this.grows++;
  }
  private push(x: number, y: number, age: number, brk: boolean) {
    const i = this.n++;
    this.x[i] = x;
    this.y[i] = y;
    this.age[i] = age;
    this.brk[i] = brk ? 1 : 0;
  }
  /* ball `id`'s line at tick t over `window` ticks; `head` is where the ball is drawn now (between two frames), so the
     line meets the ball. Returns the number of points. */
  build(frames: readonly PathFrame[], id: number, t: number, window: number, head?: { x: number; y: number; flags: number }) {
    this.n = 0;
    if (window <= 0 || !frames.length) return 0;
    const from = t - window;
    const k1 = frameAt(frames, t);
    if (k1 < 0) return 0;
    const k0 = Math.max(0, frameAt(frames, from));
    this.ensure(k1 - k0 + 2);
    let px = 0, py = 0, have = false;
    for (let k = k0; k <= k1; k++) {
      const f = frames[k];
      const b = f.balls.get(id);
      if (!b || !(b.flags & BF_ALIVE)) {
        have = false;
        continue;
      }
      /* (the frame just before the window starts the line at its edge, fully faded) */
      const age = Math.min(1, (t - f.tick) / window);
      const brk = !have || Math.abs(b.x - px) + Math.abs(b.y - py) > JUMP;
      this.push(b.x, b.y, age, brk);
      px = b.x;
      py = b.y;
      have = true;
    }
    if (head && head.flags & BF_ALIVE && have && Math.abs(head.x - px) + Math.abs(head.y - py) <= JUMP) this.push(head.x, head.y, 0, false);
    return this.n;
  }
}

/* What a frame's lines need from the viewer: the balls drawn now, the replay's frames, the tick, the window and each
   ball's color (null: no line, e.g. a ball nobody plays). */
export interface PathsInput {
  frames: readonly PathFrame[];
  t: number;
  window: number;
  balls: readonly { id: number; x: number; y: number; flags: number }[];
  color: (id: number) => string | null;
  /* the ball's radius in tiles: the line is narrower than the ball */
  radius: number;
  /* a light floor: the lines are a little stronger */
  light?: boolean;
}

/* the strongest a line gets, at the ball */
const MAX_A = 0.55, MAX_A_LIGHT = 0.7;

/* Draws every ball's line on ctx (world units: one tile is 1). Kept by the viewer for the replay's life. */
export class ReplayPaths {
  buf = new PathBuf();
  /* strokes made by the last draw (a test reads it) */
  strokes = 0;
  draw(ctx: CanvasRenderingContext2D, d: PathsInput) {
    this.strokes = 0;
    if (d.window <= 0) return;
    const buf = this.buf;
    const maxA = d.light ? MAX_A_LIGHT : MAX_A;
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    for (let bi = 0; bi < d.balls.length; bi++) {
      const b = d.balls[bi];
      const color = d.color(b.id);
      if (!color) continue;
      const n = buf.build(d.frames, b.id, d.t, d.window, b);
      if (n < 2) continue;
      ctx.strokeStyle = color;
      /* each segment (point i-1 to i) in the fade step of its newer end: one stroke per step, so steps meet */
      let band = -1, open = false, at = -1;
      for (let i = 1; i < n; i++) {
        if (buf.brk[i]) continue;
        const nb = Math.min(PATH_BANDS - 1, Math.floor((1 - buf.age[i]) * PATH_BANDS));
        if (nb !== band) {
          if (open) {
            ctx.stroke();
            this.strokes++;
          }
          band = nb;
          const k = (band + 1) / PATH_BANDS;
          ctx.globalAlpha = maxA * k * k;
          ctx.lineWidth = d.radius * (0.3 + 0.7 * k);
          ctx.beginPath();
          open = true;
          at = -1;
        }
        if (at !== i - 1) ctx.moveTo(buf.x[i - 1], buf.y[i - 1]);
        ctx.lineTo(buf.x[i], buf.y[i]);
        at = i;
      }
      if (open) {
        ctx.stroke();
        this.strokes++;
      }
    }
    ctx.restore();
  }
}
