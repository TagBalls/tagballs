/* Mini-games, group H, in the browser (shared/minis/groupH.ts): Boostball. Prediction runs the big ball's height the
 same as the room (shared/boostball.ts bbStep and its contact rules, in the Rust predictor's room: game/rustPredictBb.ts;
 its air from each snapshot) and holds the same balls through a kickoff; the drawing is the field's lines, the goal
 nets in their team's colour (lit up after a goal) and the kickoff's count. The ball itself and its height are drawn by
 the renderer (render.ts drawPuck, view3d) from the ball's radius and z. */
import { PUCK_ID, TICK_RATE } from '../../../shared/constants';
import { bbPlace, bindBbAir } from '../../../shared/simData/boostball';
import { bbGoals, bbSpot } from '../../../shared/boostballRules';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from '../modes';
import { teamColor } from '../render';
import { curveH, shellOf, type Shell, type ShellGoal } from '../../../shared/shell';

/* An arena with a ceiling (shared/shell.ts), seen from above: the floor's quarter pipe up to the walls as a band that
   darkens and gains lines as it steepens (none in front of the goals, where the floor stays flat), so you can see
   where the floor starts to climb. The ceiling isn't drawn over the field. */
function roundBox(g: CanvasRenderingContext2D, S: Shell, k: number) {
  const x0 = S.x0 + k, y0 = S.y0 + k, x1 = S.x1 - k, y1 = S.y1 - k, r = Math.max(0.01, S.r - k);
  g.moveTo(x0 + r, y0);
  g.arcTo(x1, y0, x1, y1, r);
  g.arcTo(x1, y1, x0, y1, r);
  g.arcTo(x0, y1, x0, y0, r);
  g.arcTo(x0, y0, x1, y0, r);
  g.closePath();
}
function drawCurve(g: CanvasRenderingContext2D, S: Shell) {
  g.save();
  /* (clip out the goal boxes' flat floor) */
  g.beginPath();
  g.rect(S.x0 - 10, S.y0 - 10, S.x1 - S.x0 + 20, S.y1 - S.y0 + 20);
  for (const b of S.goals) g.rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
  g.clip('evenodd');
  const n = 10;
  for (let i = 0; i < n; i++) {
    /* each ring a step of the pipe, its shade by how steep the pipe is there */
    const u = (S.lo * (i + 0.5)) / n;
    const slope = (curveH(S, u - 0.05) - curveH(S, u + 0.05)) / 0.1;
    const k = slope / (1 + slope);
    g.beginPath();
    roundBox(g, S, u);
    g.strokeStyle = `rgba(6,10,22,${0.12 + k * 0.5})`;
    g.lineWidth = S.lo / n + 0.02;
    g.stroke();
  }
  /* where the floor starts to climb, and the wall's foot */
  g.lineWidth = 0.07;
  g.strokeStyle = 'rgba(255,255,255,0.3)';
  g.beginPath();
  roundBox(g, S, S.lo);
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.12)';
  g.lineWidth = 0.04;
  for (const u of [S.lo * 0.5, S.lo * 0.2]) {
    g.beginPath();
    roundBox(g, S, u);
    g.stroke();
  }
  g.restore();
  for (const b of S.goals) if (b.round) drawRoundGoal(g, S, b);
}
/* A rounded goal (shared/shell.ts ShellGoal.round): inside its notch, bands round the back and sides that darken as the
   curve steepens, as the field's own quarter pipe */
function drawRoundGoal(g: CanvasRenderingContext2D, S: Shell, b: ShellGoal) {
  const k = b.round ?? 0, left = (b.x0 + b.x1) / 2 < S.cx;
  const x0 = left ? b.x0 : b.x0 - k, x1 = left ? b.x1 + k : b.x1;
  g.save();
  g.beginPath();
  g.rect(left ? b.x0 : S.x1, b.y0, left ? S.x0 - b.x0 : b.x1 - S.x1, b.y1 - b.y0);
  g.clip();
  const n = 6;
  for (let i = 0; i < n; i++) {
    const u = (k * (i + 0.5)) / n, d = k - u;
    const slope = d / Math.sqrt(Math.max(1e-6, k * k - d * d));
    const s = slope / (1 + slope);
    g.beginPath();
    g.roundRect(x0 + u, b.y0 + u, x1 - x0 - 2 * u, b.y1 - b.y0 - 2 * u, Math.max(0.01, k - u));
    g.strokeStyle = `rgba(6,10,22,${0.1 + s * 0.45})`;
    g.lineWidth = k / n + 0.02;
    g.stroke();
  }
  g.beginPath();
  g.roundRect(x0 + k, b.y0 + k, x1 - x0 - 2 * k, b.y1 - b.y0 - 2 * k, 0.01);
  g.strokeStyle = 'rgba(255,255,255,0.3)';
  g.lineWidth = 0.07;
  g.stroke();
  g.restore();
}

type BbData = { hold?: number; ot?: number; spot?: [number, number]; goal?: number; net?: number };

/* 2D: the big ball off screen, an arrow at the edge pointing to it (in screen pixels, from the field's transform) */
function ballPointer(g: CanvasRenderingContext2D, x: number, y: number) {
  const t = g.getTransform(), W = g.canvas.width, H = g.canvas.height;
  const px = t.a * x + t.c * y + t.e, py = t.b * x + t.d * y + t.f;
  if (px > 0 && px < W && py > 0 && py < H) return;
  const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, edge = 34 * dpr;
  const ang = Math.atan2(py - H / 2, px - W / 2);
  const k = Math.min((W / 2 - edge) / Math.abs(Math.cos(ang) || 1e-6), (H / 2 - edge) / Math.abs(Math.sin(ang) || 1e-6));
  g.save();
  g.setTransform(1, 0, 0, 1, W / 2 + Math.cos(ang) * k, H / 2 + Math.sin(ang) * k);
  g.fillStyle = 'rgba(10,14,24,0.55)';
  g.beginPath();
  g.arc(0, 0, 12 * dpr, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#f3efe4';
  g.beginPath();
  g.arc(0, 0, 7.5 * dpr, 0, Math.PI * 2);
  g.fill();
  g.rotate(ang);
  g.strokeStyle = 'rgba(0,0,0,0.6)';
  g.lineWidth = 1.5 * dpr;
  g.beginPath();
  g.moveTo(24 * dpr, 0);
  g.lineTo(14 * dpr, -7.5 * dpr);
  g.lineTo(14 * dpr, 7.5 * dpr);
  g.closePath();
  g.fill();
  g.stroke();
  g.restore();
}

/* (pred-rs, pred-h: the big ball's height stepped by the Rust predictor's room, never here: game/rustPredictBb.ts
   step. With no Rust predictor playing the game the height follows the server: reconcile sets it from each snapshot) */
function rpBbStep(c: GameClient, puck: { body: unknown; air: unknown }) {
  const rp = (c as unknown as { rp: { bb: { step(puck: unknown, balls: unknown): boolean } } | null }).rp;
  rp?.bb.step(puck, (c as unknown as { balls: unknown }).balls);
}
/* (score-blast) the Rust predictor told at each snapshot whether the room throws everyone out on a goal (RoomInfo.sb),
   and up too (blast-air, RoomInfo.ba), and the goal's tick it has, so its step pushes the balls on the tick the room
   does (game/rustPredictBb.ts goal) */
function rpBbGoal(c: GameClient, goal: number) {
  const rp = (c as unknown as { rp: { bb: { goal(on: boolean, goal: number, air: boolean): void } } | null }).rp;
  rp?.bb.goal(c.room?.sb === 1, goal, c.room?.ba === 1);
}

class BoostballClient implements ClientMode {
  /* nothing is hidden in Boostball: the 3D views show the whole field and point to the ball when it's off screen */
  readonly wholeView = true;
  readonly trackBall = PUCK_ID;
  /* the big ball's height at each snapshot (from its BF_AIR fields) */
  private snapAir = new Map<number, { z: number; vz: number }>();
  constructor(private c: GameClient) {}
  private data() {
    const m = this.c.state.mode;
    return m?.k === 'mini' && m.id === 'boostball' ? (m.data as BbData | undefined) : undefined;
  }
  private spot() {
    const d = this.data();
    if (d?.spot) return { x: d.spot[0], y: d.spot[1] };
    return bbSpot(this.c.mapDef, this.c.map?.w ?? 0, this.c.map?.h ?? 0);
  }
  hold(_id: number, tick: number) {
    const d = this.data();
    return !!d?.hold && tick < d.hold;
  }
  onSnap(tick: number, balls: Map<number, import('../../../shared/protocol').BallSnap>) {
    const p = balls.get(PUCK_ID);
    this.snapAir.set(tick, { z: p?.z ?? 0, vz: p?.vz ?? 0 });
    for (const k of this.snapAir.keys()) if (k < tick - 120) this.snapAir.delete(k);
  }
  reconcile(tick: number) {
    /* (shared/boostball.ts installBoostball's contact rules are the Rust predictor's room's: the page's world never
       steps) */
    const b = this.c.ballOf(PUCK_ID);
    if (!b || !this.c.simWorld) return;
    bindBbAir(b.body, b.air);
    rpBbGoal(this.c, this.data()?.goal ?? 0);
    const a = this.snapAir.get(tick);
    if (a) {
      b.air.z = a.z;
      b.air.vz = a.vz;
    }
  }
  afterStep(_seq: number, tick: number) {
    const b = this.c.ballOf(PUCK_ID);
    if (!b) return;
    bindBbAir(b.body, b.air);
    const d = this.data();
    if (this.c.state.phase === 'countdown' || (d?.hold && tick < d.hold)) {
      const s = this.spot();
      bbPlace(b.body, s.x, s.y);
    } else rpBbStep(this.c, b);
  }
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const map = this.c.map;
    if (!map) return;
    const S = shellOf(this.c.mapDef);
    if (S) drawCurve(g, S);
    const goals = bbGoals(map), s = this.spot();
    /* the field's lines: halfway, the centre circle, an arc in front of each goal */
    g.save();
    g.strokeStyle = 'rgba(255,255,255,0.16)';
    g.lineWidth = 0.12;
    const ux = goals[2].x - goals[1].x, uy = goals[2].y - goals[1].y, ul = Math.hypot(ux, uy) || 1;
    const nx = -uy / ul, ny = ux / ul;
    g.beginPath();
    g.moveTo(s.x - nx * map.h, s.y - ny * map.h);
    g.lineTo(s.x + nx * map.h, s.y + ny * map.h);
    g.stroke();
    g.beginPath();
    g.arc(s.x, s.y, 5, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(s.x, s.y, 0.35, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.fill();
    const dat = this.data();
    const lit = dat?.goal ? Math.max(0, 1 - (d.renderTick - dat.goal) / (2.5 * TICK_RATE)) : 0;
    for (const team of [1, 2] as const) {
      const gp = goals[team];
      const a = Math.atan2(s.y - gp.y, s.x - gp.x);
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.beginPath();
      g.arc(gp.x, gp.y, 9, a - 1.1, a + 1.1);
      g.stroke();
      /* the net: its end zone tiles in the team's colour, hatched */
      const col = teamColor(team);
      for (const f of map.features) {
        if (f.type !== 'endzone' || f.team !== team || !d.inView(f.cx, f.cy)) continue;
        g.globalAlpha = 0.22 + (dat?.net === team ? lit * 0.55 * (Math.sin(d.now / 60) * 0.5 + 0.5) : 0);
        g.fillStyle = col;
        g.fillRect(f.cx - 0.5, f.cy - 0.5, 1, 1);
        g.globalAlpha = 0.35;
        g.strokeStyle = 'rgba(255,255,255,0.5)';
        g.lineWidth = 0.04;
        g.beginPath();
        for (let k = 0; k <= 2; k++) {
          g.moveTo(f.cx - 0.5 + k * 0.5, f.cy - 0.5);
          g.lineTo(f.cx - 0.5 + k * 0.5, f.cy + 0.5);
          g.moveTo(f.cx - 0.5, f.cy - 0.5 + k * 0.5);
          g.lineTo(f.cx + 0.5, f.cy - 0.5 + k * 0.5);
        }
        g.stroke();
        g.globalAlpha = 1;
      }
    }
    g.restore();
  }
  /* the kickoff's count, 3, 2, 1, through the hold after a goal (0 otherwise) */
  bigCount(renderTick: number) {
    const hold = this.data()?.hold;
    if (!hold || renderTick >= hold) return 0;
    const left = Math.ceil((hold - renderTick) / TICK_RATE);
    return left > 3 || left < 1 ? 0 : left;
  }
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const pk = d.floor ? undefined : d.balls.find((b) => b.id === PUCK_ID);
    if (pk) ballPointer(g, pk.x, pk.y);
    /* (a 3D view's floor: the count is its big number on the screen instead, bigCount) */
    const left = d.floor ? 0 : this.bigCount(d.renderTick);
    if (!left) return;
    const s = this.spot();
    g.save();
    g.font = '800 3.2px "Inter Variable", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillText(String(left), s.x + 0.12, s.y - 3.6 + 0.12);
    g.fillStyle = '#fff3c4';
    g.fillText(String(left), s.x, s.y - 3.6);
    g.restore();
  }
}

export const H_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  boostball: (c) => new BoostballClient(c),
};
