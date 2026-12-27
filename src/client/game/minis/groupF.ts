/* Mini-games, group F, in the browser (shared/minis/groupF.ts).
 Basketball: the hoop's net and a glow on its rim (the ball, its flight and your own throws are Eggball's code:
 eggPredict.ts, eggPlay.tsx). Volleyball: the ball flown forward like your own ball, in a small world of walls in the
 Rust room's module (game/rustPredictObj.ts RsObj), hit by the same rule as the server (shared/minis/volley.ts
 volleyHit, the module's) on every predicted tick; the page keeps a record of it (ObjBody) for the drawing. With no
 world in the module (not in yet, failed, a panic) the ball follows the server (pred-h): no TypeScript world is made. */
import { Vec2 } from '../../../shared/simData/geom';
import { EGG_ID, hoopsOf } from '../../../shared/simData/eggball';
import { VOLLEY, VOLLEY_KINDS } from '../../../shared/simData/minis/volley';
import { DECO } from '../wallDeco';
import { sfx, waterSfx } from '../sound';
import { TILT, tiltAt } from '../../../shared/minis/tilt';
import { TICK_RATE } from '../../../shared/constants';
import type { BallSnap } from '../../../shared/protocol';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from '../modes';
import { ObjBody, RsObj } from '../rustPredictObj';

/* ---------- Basketball ---------- */
class HoopsClient implements ClientMode {
  constructor(private c: GameClient) {}
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const m = this.c.map;
    if (!m) return;
    for (const h of hoopsOf(m)) {
      if (!d.inView((h.x0 + h.x1) / 2, h.y)) continue;
      /* the net: lines hanging from the rim, narrowing */
      const depth = 1.15, x0 = h.x0, x1 = h.x1, y = h.y;
      g.save();
      g.strokeStyle = 'rgba(245,245,250,0.75)';
      g.lineWidth = 0.035;
      const n = 6;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const top = x0 + (x1 - x0) * t, bot = x0 + 0.25 + (x1 - x0 - 0.5) * t;
        g.beginPath();
        g.moveTo(top, y);
        g.lineTo(bot, y + depth);
        g.stroke();
      }
      for (let j = 1; j <= 3; j++) {
        const k = j / 3, yy = y + depth * k, inset = 0.25 * k;
        g.beginPath();
        g.moveTo(x0 + inset, yy);
        g.lineTo(x1 - inset, yy);
        g.stroke();
      }
      /* the rim */
      g.strokeStyle = '#ff7a1a';
      g.lineWidth = 0.1;
      g.beginPath();
      g.moveTo(x0, y);
      g.lineTo(x1, y);
      g.stroke();
      g.restore();
    }
  }
}

/* ---------- Volleyball ---------- */
/* Sand and Water volleyball (VOLLEY_KINDS): the same client with the game's own share of gravity, and the court drawn
   around it (CourtLook): scenery that never touches play, and a puff of sand or a splash where the ball comes down. Low
   quality (DECO.low) keeps the scenery still and the effects to a few marks. */
type VolleyData = { wait: boolean; serve: number; last: Record<number, number>; pause: number };

class VolleyClient implements ClientMode {
  private body: ObjBody | null = null;
  private heard: { tick: number; b: BallSnap | undefined } | null = null;
  private last = new Map<number, number>();
  private waiting = true;
  /* (tests: how far the replay put the ball from where it was shown, at the same tick, in tiles) */
  readonly corr: number[] = [];
  private shown: { tick: number; x: number; y: number } | null = null;
  private simTick = 0;
  /* this game's share of gravity for the ball, and its court's look (none on plain Volleyball) */
  private g: number;
  private look: CourtLook | null = null;
  constructor(private c: GameClient, private id = 'volley') {
    const kind = VOLLEY_KINDS[id] ?? VOLLEY_KINDS.volley;
    this.g = kind.gravity;
    if (!c.map) return;
    const map = c.map;
    if (kind.court && c.mapDef) this.look = new CourtLook(kind.court, c.mapDef.tiles);
    /* (shared/minis/volley.ts createVolley's body as a record: its gravity scale; the module's world has its shape and
       drag) */
    this.body = new ObjBody(this.g);
    this.body.setActive(false);
    this.rsLater = () => RsObj.open('volley', map);
    this.rsOpen();
  }
  /* (following, with no world for the ball in the module (not in yet; failed, refused or a panic: for the rest of the
     map): put where each snapshot has it and left there, drawn between its last two snapshots, a tick behind
     (drawOver); the ball at those two, as they came) */
  private path: { prev: { x: number; y: number }; cur: { x: number; y: number; at: number } } | null = null;
  /* (the module not in yet at the map's start: asked again at each snapshot) */
  private rsLater: (() => RsObj | 'later' | null) | null = null;
  private rsOpen() {
    const o = this.rsLater?.() ?? null;
    if (o !== 'later') this.rsLater = null;
    this.rs = o === 'later' ? null : o;
  }
  /* (pred-rs: the ball's world in the Rust room's module, game/rustPredictObj.ts; the body here is the record the
     drawing reads) */
  rs: RsObj | null = null;
  private get data() {
    const m = this.c.state.mode;
    return m?.k === 'mini' && m.id === this.id ? (m.data as VolleyData | undefined) : undefined;
  }
  onSnap(tick: number, balls: Map<number, BallSnap>) {
    this.heard = { tick, b: balls.get(EGG_ID) };
  }
  /* the ball as the server had it at this snapshot, with the state's hit rests and serve */
  reconcile() {
    const body = this.body, h = this.heard;
    if (!body || !h) return;
    if (this.rsLater) this.rsOpen();
    if (body.isActive()) {
      const q = body.getPosition();
      this.shown = { tick: this.simTick, x: q.x, y: q.y };
    }
    const d = this.data;
    this.last = new Map(Object.entries(d?.last ?? {}).map(([k, v]) => [Number(k), v]));
    this.waiting = d?.wait ?? true;
    if (!h.b) {
      body.setActive(false);
      this.rs?.off();
      this.path = null;
      return;
    }
    const pt = { x: h.b.x, y: h.b.y, at: performance.now() };
    this.path = { prev: this.path?.cur ?? pt, cur: pt };
    body.setActive(true);
    body.setTransform(Vec2(h.b.x, h.b.y), 0);
    body.setLinearVelocity(Vec2(h.b.vx, h.b.vy));
    body.setAngularVelocity(h.b.w ?? 0);
    body.setGravityScale(this.waiting || this.c.state.phase === 'countdown' ? 0 : this.g);
  }
  /* one predicted tick: the ball flies as the server's step flies it, then the same hit rule */
  afterStep(_seq: number, tick: number) {
    const body = this.body;
    if (!body || !body.isActive()) return;
    if (this.c.state.phase === 'countdown') return;
    const balls = this.c.simBalls().map((b) => ({ id: b.id, x: b.x, y: b.y, vx: b.vx, vy: b.vy, r: b.r, alive: b.alive }));
    if (this.rs) {
      try {
        if (this.rs.volleyGo(body, tick, balls, this.last, this.waiting)) this.waiting = false;
      } catch (e) {
        /* (a panic in the module, the call threw: the ball follows the server for the rest of the map) */
        RsObj.why = `failed: ${this.rs.panic || (e as Error).message}`;
        this.rs.close();
        this.rs = null;
        this.rsLater = null;
      }
    }
    this.simTick = tick;
    const s = this.shown;
    if (s && s.tick === tick) {
      const q = body.getPosition();
      if (this.corr.length < 5000) this.corr.push(Math.hypot(q.x - s.x, q.y - s.y));
      this.shown = null;
    }
  }
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    this.look?.drawUnder(g, d, this.c.state.score);
  }
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const body = this.body;
    const look = this.look;
    if (look) {
      look.watch(body?.isActive() ? (!this.rs && this.path ? lerpPath(this.path, d.now) : body.getPosition()) : null, d.now, DECO.low);
      look.drawFx(g, d);
    }
    if (!body?.isActive()) return;
    const q = !this.rs && this.path ? lerpPath(this.path, d.now) : body.getPosition();
    if (!d.inView(q.x, q.y)) return;
    const r = VOLLEY.r;
    g.save();
    /* a shadow on the floor below it */
    const m = this.c.map;
    if (m) {
      const fy = m.h - 1;
      const k = Math.max(0.2, 1 - (fy - q.y) / 12);
      g.fillStyle = `rgba(0,0,0,${0.22 * k})`;
      g.beginPath();
      g.ellipse(q.x, fy - 0.04, r * k, r * 0.25 * k, 0, 0, Math.PI * 2);
      g.fill();
    }
    const grad = g.createRadialGradient(q.x - r * 0.35, q.y - r * 0.4, r * 0.1, q.x, q.y, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.75, '#f3ead2');
    grad.addColorStop(1, '#c9b98a');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(q.x, q.y, r, 0, Math.PI * 2);
    g.fill();
    /* its panels, turning as it spins */
    const a = body.getAngle();
    g.strokeStyle = 'rgba(40,70,140,0.75)';
    g.lineWidth = 0.04;
    for (let i = 0; i < 3; i++) {
      const t = a + (i * Math.PI * 2) / 3;
      g.beginPath();
      g.arc(q.x + Math.cos(t) * r * 0.9, q.y + Math.sin(t) * r * 0.9, r * 0.9, t + Math.PI - 0.9, t + Math.PI + 0.9);
      g.stroke();
    }
    g.strokeStyle = 'rgba(60,45,10,0.6)';
    g.lineWidth = 0.03;
    g.beginPath();
    g.arc(q.x, q.y, r, 0, Math.PI * 2);
    g.stroke();
    /* a serve waiting: a soft ring */
    if (this.data?.wait) {
      g.strokeStyle = `rgba(255,255,255,${0.4 + 0.3 * Math.sin(d.now / 200)})`;
      g.lineWidth = 0.05;
      g.beginPath();
      g.arc(q.x, q.y, r + 0.18, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  }
  destroy() {
    this.rs?.close();
    this.rs = null;
    this.rsLater = null;
    this.body = null;
    this.look = null;
  }
}

/* A variant's court around the play (never part of it: drawn under the balls, read from the tiles alone). Sand: a sun,
   a palm and an umbrella over a towel at each end, a scoreboard hut over the net. Water: a lane rope of floats along the
   water's top, a lifeguard chair at each end, ripples (High and Medium only). Where the ball comes down: a puff of sand
   (thud) or a splash (the water's own splash sound); on Low a few dots or one ring. */
type Fx = { x: number; y: number; at: number; dots: { dx: number; vy: number }[] };
class CourtLook {
  private w: number;
  private h: number;
  /* each column's court top (the first sand or water tile from the top), NaN where there is none */
  private top: number[];
  private fx: Fx[] = [];
  private last: { x: number; y: number } | null = null;
  /* the open air over the court (row runs of open cells, made once): a daylight wash under the props */
  private air: Path2D | null = null;
  private sky: CanvasGradient | null = null;
  constructor(readonly court: 'sand' | 'water', tiles: readonly string[]) {
    this.h = tiles.length;
    this.w = Math.max(...tiles.map((r) => [...r].length));
    const ch = court === 'sand' ? '\u00a7' : '?';
    const rows = tiles.map((r) => [...r]);
    this.top = Array.from({ length: this.w }, (_, x) => {
      const y = rows.findIndex((r) => r[x] === ch);
      return y < 0 ? NaN : y;
    });
    if (typeof Path2D !== 'undefined') {
      const air = new Path2D(), open = (c: string | undefined) => c !== undefined && !'#13579=~'.includes(c) && c !== ch;
      rows.forEach((r, y) => {
        for (let x = 0; x < r.length; ) {
          if (!open(r[x])) { x++; continue; }
          let e = x;
          while (e < r.length && open(r[e])) e++;
          air.rect(x, y, e - x, 1);
          x = e;
        }
      });
      this.air = air;
    }
  }
  private topAt(x: number) {
    return this.top[Math.max(0, Math.min(this.w - 1, Math.floor(x)))];
  }
  /* the court top near an end: the first column from that end with one */
  private endTop(fromLeft: boolean) {
    for (let i = 1; i < this.w - 1; i++) {
      const x = fromLeft ? i : this.w - 1 - i;
      if (!Number.isNaN(this.top[x])) return { x: x + 0.5, y: this.top[x] };
    }
    return { x: fromLeft ? 1.5 : this.w - 1.5, y: this.h - 1 };
  }
  /* the ball this frame (null: put away): a landing makes an effect */
  watch(q: { x: number; y: number } | null, now: number, low: boolean) {
    const was = this.last;
    this.last = q ? { x: q.x, y: q.y } : null;
    if (!q || !was) return;
    const top = this.topAt(q.x);
    if (Number.isNaN(top)) return;
    const line = this.court === 'sand' ? top - VOLLEY.r : top - 0.1;
    if (was.y < line - 0.02 && q.y >= line - 0.02) {
      const n = low ? 4 : 12;
      const fall = Math.max(1, (q.y - was.y) * 60);
      this.fx.push({ x: q.x, y: top, at: now, dots: Array.from({ length: n }, (_, i) => ({ dx: ((i + 0.5) / n - 0.5) * 2.2, vy: 1.2 + ((i * 7) % 5) * 0.35 })) });
      if (this.fx.length > 6) this.fx.shift();
      if (this.court === 'water') waterSfx.splash(Math.min(1, fall / 9));
      else sfx.land(0.5, Math.min(4, fall));
    }
  }
  drawFx(g: CanvasRenderingContext2D, d: ModeDraw) {
    const life = 650;
    this.fx = this.fx.filter((f) => d.now - f.at < life);
    if (!this.fx.length) return;
    g.save();
    for (const f of this.fx) {
      if (!d.inView(f.x, f.y)) continue;
      const u = (d.now - f.at) / life, a = 1 - u;
      if (this.court === 'water') {
        g.strokeStyle = `rgba(235,248,255,${0.7 * a})`;
        g.lineWidth = 0.05;
        g.beginPath();
        g.ellipse(f.x, f.y, 0.3 + 1.3 * u, 0.12 + 0.2 * u, 0, 0, Math.PI * 2);
        g.stroke();
      }
      g.fillStyle = this.court === 'water' ? `rgba(220,242,255,${0.8 * a})` : `rgba(214,186,128,${0.85 * a})`;
      const t = u * (life / 1000);
      for (const p of f.dots) {
        const x = f.x + p.dx * u, y = f.y - p.vy * t + 4.5 * t * t;
        g.fillRect(x - 0.05, y - 0.05, 0.1, 0.1);
      }
    }
    g.restore();
  }
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw, score: readonly number[]) {
    const still = DECO.low || d.reduce;
    g.save();
    /* daylight over the court: one fill (a flat one on Low) */
    if (this.air) {
      if (still) g.fillStyle = this.court === 'sand' ? 'rgba(150,205,235,0.5)' : 'rgba(130,200,230,0.5)';
      else {
        if (!this.sky) {
          this.sky = g.createLinearGradient(0, 0, 0, this.h);
          this.sky.addColorStop(0, this.court === 'sand' ? 'rgba(120,190,240,0.6)' : 'rgba(110,185,235,0.6)');
          this.sky.addColorStop(1, this.court === 'sand' ? 'rgba(250,228,180,0.55)' : 'rgba(200,240,250,0.55)');
        }
        g.fillStyle = this.sky;
      }
      g.fill(this.air);
    }
    if (this.court === 'sand') this.sand(g, d, still, score);
    else this.water(g, d, still);
    g.restore();
  }
  private sand(g: CanvasRenderingContext2D, d: ModeDraw, still: boolean, score: readonly number[]) {
    /* the sun, high in a corner */
    const sx = this.w - 5.5, sy = 3.2;
    if (d.inView(sx, sy)) {
      g.fillStyle = 'rgba(255,214,110,0.35)';
      g.beginPath();
      g.arc(sx, sy, 1.6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(255,226,140,0.8)';
      g.beginPath();
      g.arc(sx, sy, 1.0, 0, Math.PI * 2);
      g.fill();
    }
    for (const left of [true, false]) {
      const e = this.endTop(left), dir = left ? 1 : -1;
      /* a palm by the wall, leaning in, its fronds swaying (still on Low) */
      const px = e.x + 0.2 * dir, py = e.y;
      if (d.inView(px, py - 3)) {
        const sway = still ? 0 : Math.sin(d.now / 900 + (left ? 0 : 2)) * 0.12;
        const tx = px + 0.9 * dir, ty = py - 4.6;
        g.strokeStyle = '#8a6a44';
        g.lineWidth = 0.22;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(px, py);
        g.quadraticCurveTo(px + 0.1 * dir, py - 2.6, tx, ty);
        g.stroke();
        g.strokeStyle = '#3f8a4a';
        g.lineWidth = 0.14;
        for (let i = 0; i < 5; i++) {
          const a = -Math.PI / 2 + (i - 2) * 0.62 + sway;
          g.beginPath();
          g.moveTo(tx, ty);
          g.quadraticCurveTo(tx + Math.cos(a) * 1.0, ty + Math.sin(a) * 1.0 - 0.3, tx + Math.cos(a) * 1.7, ty + Math.sin(a) * 1.7 + 0.6);
          g.stroke();
        }
      }
      /* an umbrella over a towel */
      const ux = e.x + 2.6 * dir, uy = e.y;
      if (d.inView(ux, uy - 1.5)) {
        g.fillStyle = left ? 'rgba(220,70,70,0.75)' : 'rgba(60,110,220,0.75)';
        g.fillRect(ux - 0.8, uy - 0.08, 1.6, 0.08);
        g.strokeStyle = '#ece6da';
        g.lineWidth = 0.06;
        g.beginPath();
        g.moveTo(ux, uy);
        g.lineTo(ux - 0.15 * dir, uy - 2.1);
        g.stroke();
        g.fillStyle = left ? '#e8604f' : '#4f86e8';
        g.beginPath();
        g.moveTo(ux - 1.1 - 0.15 * dir, uy - 1.85);
        g.quadraticCurveTo(ux - 0.15 * dir, uy - 2.75, ux + 1.1 - 0.15 * dir, uy - 1.85);
        g.closePath();
        g.fill();
      }
    }
    /* the scoreboard hut over the net */
    const hx = this.w / 2, hy = 7.2;
    if (d.inView(hx, hy)) {
      g.fillStyle = '#9a7650';
      g.fillRect(hx - 1.6, hy - 0.5, 3.2, 1.2);
      g.fillStyle = '#c9a56a';
      g.beginPath();
      g.moveTo(hx - 2.0, hy - 0.5);
      g.lineTo(hx, hy - 1.3);
      g.lineTo(hx + 2.0, hy - 0.5);
      g.closePath();
      g.fill();
      g.font = 'bold 0.7px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#ff8a7a';
      g.fillText(String(score[0] ?? 0), hx - 0.75, hy + 0.12);
      g.fillStyle = '#8ab4ff';
      g.fillText(String(score[1] ?? 0), hx + 0.75, hy + 0.12);
    }
  }
  private water(g: CanvasRenderingContext2D, d: ModeDraw, still: boolean) {
    /* the lane rope along the water's top: floats every half tile, red and white, bobbing (still on Low) */
    for (let x = 1; x < this.w - 1; x++) {
      const top = this.top[x];
      if (Number.isNaN(top) || !d.inView(x + 0.5, top)) continue;
      for (const k of [0.25, 0.75]) {
        const fx = x + k, bob = still ? 0 : Math.sin(d.now / 600 + fx * 0.9) * 0.05;
        g.fillStyle = (Math.floor(fx * 2) % 4 < 2) ? '#e65a4f' : '#f2f2f2';
        g.beginPath();
        g.ellipse(fx, top + 0.02 + bob, 0.17, 0.11, 0, 0, Math.PI * 2);
        g.fill();
      }
      /* ripples on the top (High and Medium) */
      if (!still) {
        g.strokeStyle = 'rgba(235,248,255,0.35)';
        g.lineWidth = 0.035;
        const o = ((d.now / 1400 + x * 0.37) % 1);
        g.beginPath();
        g.moveTo(x + o * 0.6, top + 0.28);
        g.lineTo(x + o * 0.6 + 0.35, top + 0.28);
        g.stroke();
      }
    }
    /* a lifeguard chair at each end, on what is under it */
    for (const left of [true, false]) {
      const e = this.endTop(left);
      const cx = e.x + (left ? 0.6 : -0.6), base = e.y + 1, seat = e.y - 2.6;
      if (!d.inView(cx, seat)) continue;
      g.strokeStyle = '#f4f1ea';
      g.lineWidth = 0.1;
      g.beginPath();
      g.moveTo(cx - 0.45, base);
      g.lineTo(cx - 0.3, seat);
      g.moveTo(cx + 0.45, base);
      g.lineTo(cx + 0.3, seat);
      for (let y = seat + 0.8; y < base; y += 0.8) {
        g.moveTo(cx - 0.4, y);
        g.lineTo(cx + 0.4, y);
      }
      g.stroke();
      g.fillStyle = '#e65a4f';
      g.fillRect(cx - 0.45, seat - 0.12, 0.9, 0.16);
      g.fillRect(cx + (left ? -0.45 : 0.33), seat - 0.9, 0.12, 0.8);
    }
  }
}
/* the ball between its last two snapshots, a tick behind (by when they came) */
function lerpPath(path: { prev: { x: number; y: number }; cur: { x: number; y: number; at: number } }, now: number) {
  const { prev, cur } = path, u = Math.min(1, (now - cur.at) / (1000 / TICK_RATE));
  return { x: prev.x + (cur.x - prev.x) * u, y: prev.y + (cur.y - prev.y) * u };
}

/* ---------- Tilt maze ---------- */
/* An arrow by your ball the way the floor tilts (the push itself is the shared physics, so prediction has it); before a
   turn, the next way pulses beside it. */
class TiltClient implements ClientMode {
  constructor(private c: GameClient) {}
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const def = this.c.mapDef;
    if (!def?.tilt) return;
    const t = tiltAt(def, d.renderTick);
    if (!t) return;
    const me = d.balls.find((b) => b.id === d.you && b.flags & 1);
    const at = me ?? { x: def.tiles[0].length / 2, y: def.tiles.length / 2 };
    const arrow = (dx: number, dy: number, x: number, y: number, s: number, color: string) => {
      const a = Math.atan2(dy, dx);
      g.save();
      g.translate(x, y);
      g.rotate(a);
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(s, 0);
      g.lineTo(-s * 0.5, s * 0.6);
      g.lineTo(-s * 0.2, 0);
      g.lineTo(-s * 0.5, -s * 0.6);
      g.closePath();
      g.fill();
      g.restore();
    };
    const [dx, dy] = t.dir;
    arrow(dx, dy, at.x + dx * 1.1, at.y + dy * 1.1, 0.42, 'rgba(255,214,90,0.9)');
    const left = t.turns - d.renderTick;
    if (left <= TILT.warn) {
      const n = tiltAt(def, t.turns)!;
      const pulse = 0.45 + 0.45 * Math.abs(Math.sin(d.now / 120));
      arrow(n.dir[0], n.dir[1], at.x + n.dir[0] * 1.9, at.y + n.dir[1] * 1.9, 0.6, `rgba(255,120,90,${pulse})`);
    }
  }
}

export const F_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  hoops: (c) => new HoopsClient(c),
  volley: (c) => new VolleyClient(c),
  sandvolley: (c) => new VolleyClient(c, 'sandvolley'),
  watervolley: (c) => new VolleyClient(c, 'watervolley'),
  tilt: (c) => new TiltClient(c),
};
