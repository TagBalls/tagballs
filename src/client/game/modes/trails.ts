/* Light trails in the browser (shared/trails.ts). The trails are built from the snapshots' own positions, exactly as
 the room builds them; prediction adds its points for the ticks it runs ahead and drops them at the next snapshot, and
 pops your ball the tick it touches a trail, by the room's rule. A missed snapshot (a gap at a sampling tick) asks
 the room for the points again. Drawn as glowing lines in the ball's team color. */
import { BF_ALIVE, type BallSnap, type ServerMsg } from '../../../shared/protocol';
import { TEAM_SPEC } from '../../../shared/constants';
import { TRAIL, trailLifeAt, seqOf, trailAdd, trailHit, trailPurge, trailSampleTick, trailUnflat, trailsLive, type PtSeq, type TrailPt } from '../../../shared/trails';
import type { TrailsState } from '../../../shared/modes';
import { TFIX, floorBox, keepMoving, minSpeedOf, outOfBox, safeBox, type Box } from '../../../shared/trailsFix';
import { Vec2 } from '../../../shared/simData/geom';
import type { GameClient } from '../client';
import { teamColor } from '../render';
import type { ClientMode, ModeDraw } from './index';

export class TrailsClient implements ClientMode {
  /* the room's points, from snapshots (and its sync) */
  readonly auth = new Map<number, TrailPt[]>();
  /* prediction's points past the last snapshot */
  readonly pred = new Map<number, TrailPt[]>();
  private round = -1;
  private lastTick = 0;
  private askedAt = 0;
  private floorB: Box | null = null;

  constructor(private c: GameClient) {}

  private get st(): TrailsState | undefined {
    const m = this.c.state.mode;
    return m?.k === 'trails' ? m : undefined;
  }

  private newRound(r: number) {
    if (r === this.round) return;
    this.round = r;
    this.auth.clear();
    this.pred.clear();
  }

  private live() {
    const p = this.c.state.phase;
    return p === 'playing' || p === 'overtime';
  }

  owners(): [number, PtSeq][] {
    const out: [number, PtSeq][] = [];
    for (const [id, l] of this.auth) out.push([id, seqOf(l, this.pred.get(id))]);
    for (const [id, l] of this.pred) if (!this.auth.has(id)) out.push([id, seqOf(l)]);
    return out;
  }

  onSnap(tick: number, balls: Map<number, BallSnap>) {
    const st = this.st;
    this.pred.clear();
    if (!st) return;
    this.newRound(st.round);
    if (!this.live()) {
      this.lastTick = tick;
      return;
    }
    /* a snapshot went missing at a tick that had points: ask for them again */
    if (this.lastTick && tick - this.lastTick > 1) {
      for (let k = this.lastTick + 1; k < tick; k++) {
        if (trailsLive(st, k) && trailSampleTick(k, st.start)) {
          this.ask();
          break;
        }
      }
    }
    this.lastTick = tick;
    if (!trailsLive(st, tick) || !trailSampleTick(tick, st.start)) return;
    for (const [id, b] of balls) {
      if (!(b.flags & BF_ALIVE) || this.c.teamOf(id) === TEAM_SPEC) continue;
      let l = this.auth.get(id);
      if (!l) this.auth.set(id, (l = []));
      trailAdd(l, b.x, b.y, tick);
      trailPurge(l, tick, trailLifeAt(st, tick));
    }
  }

  private ask() {
    const now = performance.now();
    if (now - this.askedAt < 500) return;
    this.askedAt = now;
    this.c.send({ t: 'mode', ask: 'trails' });
  }

  reconcile() {
    this.pred.clear();
  }

  /* as the room: everyone holds still before go and in the pause after a round */
  hold(_id: number, tick: number) {
    const st = this.st;
    return !!st && this.live() && (st.phase === 'gap' || tick < st.start);
  }

  private get box() {
    return (this.floorB ??= this.c.map ? floorBox(this.c.map) : { x0: 0, y0: 0, x1: 1, y1: 1 });
  }

  /* the no-camping rules are on and the round is past go at this tick */
  private fixOn(tick: number) {
    const st = this.st;
    return !!st?.fix && st.phase === 'go' && tick >= st.start && this.live();
  }

  /* (the Rust predictor: drive is on this tick, server-rs trails.rs trails_drive does the rest) */
  driveOn(_id: number, tick: number) {
    return this.fixOn(tick);
  }

  /* always moving, as the room (shared/trailsFix.ts keepMoving) */
  drive(_id: number, body: import('../../../shared/simData/bodyLike').BodyLike, keys: number, tick: number) {
    if (!this.fixOn(tick)) return;
    const v = body.getLinearVelocity(), q = body.getPosition(), b = this.box;
    const nv = keepMoving(v.x, v.y, minSpeedOf(this.c.phys.maxSpeed), keys, q.x, q.y, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
    if (nv) body.setLinearVelocity(Vec2(nv[0], nv[1]));
  }

  /* one predicted tick: does your ball touch a trail (as the room checks it), then this tick's points */
  afterStep(seq: number, tick: number, replay: boolean) {
    const st = this.st;
    if (!st || st.phase !== 'go' || tick < st.start || !this.live()) return;
    const balls = this.c.simBalls();
    const me = balls.find((b) => b.id === this.c.you);
    if (me && me.alive && !me.air && trailHit(this.owners(), me.id, me.x, me.y, me.r, tick, trailLifeAt(st, tick)) !== null) this.c.popMe(seq, replay);
    /* the closing walls, as the room */
    else if (me && me.alive && !me.air && st.fix) {
      const box = safeBox(this.box, st.start, tick);
      if (box && outOfBox(box, me.x, me.y, me.r)) this.c.popMe(seq, replay);
    }
    if (!trailSampleTick(tick, st.start)) return;
    for (const b of balls) {
      if (!b.alive || this.c.teamOf(b.id) === TEAM_SPEC) continue;
      let l = this.pred.get(b.id);
      if (!l) this.pred.set(b.id, (l = []));
      const base = this.auth.get(b.id);
      /* (the break is against the last point, the room's or a predicted one) */
      if (!l.length && base?.length) {
        const tmp = [base[base.length - 1]];
        trailAdd(tmp, b.x, b.y, tick);
        l.push(tmp[1]);
      } else trailAdd(l, b.x, b.y, tick);
    }
  }

  message(msg: Extract<ServerMsg, { t: 'mode' }>) {
    const tr = msg.trails;
    if (!tr) return;
    this.newRound(tr.round);
    if (tr.round !== this.round) return;
    this.auth.clear();
    this.pred.clear();
    for (const [id, flat] of Object.entries(tr.pts)) this.auth.set(Number(id), trailUnflat(flat));
  }

  /* glowing lines in the team color, fading out over the last half second of their life, each joined to its ball */
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const st = this.st;
    if (!st || this.round !== st.round) return;
    const t = d.renderTick, life = trailLifeAt(st, t);
    const fadeTicks = 30;
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const [id, s] of this.owners()) {
      if (s.n < 1) continue;
      const team = d.players.get(id)?.team ?? 0;
      const col = teamColor(team);
      const head = d.balls.find((b) => b.id === id && b.flags & BF_ALIVE);
      /* runs of live segments, each drawn as one path at a single alpha band (cheap) */
      const runs: { pts: [number, number][]; a: number }[] = [];
      let cur: { pts: [number, number][]; a: number } | null = null;
      for (let i = 1; i < s.n; i++) {
        const a = s.at(i - 1), b = s.at(i);
        const left = a.t + life - t;
        if (b.brk || left <= 0) {
          cur = null;
          continue;
        }
        const al = left < fadeTicks ? Math.round((left / fadeTicks) * 4) / 4 : 1;
        if (!cur || cur.a !== al) {
          cur = { pts: [[a.x, a.y]], a: al };
          runs.push(cur);
        }
        cur.pts.push([b.x, b.y]);
      }
      /* the stretch from the last point to the ball */
      const last = s.at(s.n - 1);
      if (head && st.phase === 'go' && t >= st.start && Math.hypot(head.x - last.x, head.y - last.y) < TRAIL.jump + 1) {
        if (cur && cur.a === 1) cur.pts.push([head.x, head.y]);
        else runs.push({ pts: [[last.x, last.y], [head.x, head.y]], a: 1 });
      }
      for (const r of runs) {
        if (r.a <= 0 || r.pts.length < 2) continue;
        /* (flat ends where fading runs meet, so their caps don't overlap into dots) */
        g.lineCap = r.a < 1 || runs.length > 1 ? 'butt' : 'round';
        g.beginPath();
        g.moveTo(r.pts[0][0], r.pts[0][1]);
        for (let i = 1; i < r.pts.length; i++) g.lineTo(r.pts[i][0], r.pts[i][1]);
        if (!d.reduce) {
          g.globalAlpha = 0.28 * r.a;
          g.strokeStyle = col;
          g.lineWidth = TRAIL.half * 2 + 0.26;
          g.stroke();
        }
        g.globalAlpha = r.a;
        g.strokeStyle = col;
        g.lineWidth = TRAIL.half * 2;
        g.stroke();
        g.globalAlpha = 0.85 * r.a;
        g.strokeStyle = '#ffffff';
        g.lineWidth = TRAIL.half * 0.7;
        g.stroke();
      }
    }
    g.restore();
    this.drawWalls(g, d);
  }

  /* the closing walls (shared/trailsFix.ts): the floor outside dimmed, a glowing amber line where it ends */
  private drawWalls(g: CanvasRenderingContext2D, d: ModeDraw) {
    const st = this.st;
    if (!st?.fix || st.phase !== 'go' || !this.c.map) return;
    const box = safeBox(this.box, st.start, d.renderTick);
    if (!box) return;
    const m = this.c.map, f = this.box;
    g.save();
    /* (over the floor only: the map's own walls and the space round it stay as they are) */
    g.beginPath();
    g.rect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0);
    g.rect(box.x0, box.y0, Math.max(0, box.x1 - box.x0), Math.max(0, box.y1 - box.y0));
    g.fillStyle = 'rgba(14, 8, 4, 0.66)';
    g.fill('evenodd');
    /* amber stripes over the closed floor, so it reads as out of bounds */
    g.save();
    g.clip('evenodd');
    g.beginPath();
    for (let k = -m.h; k < m.w + 1; k += 1.2) {
      g.moveTo(k, -1);
      g.lineTo(k + m.h + 2, m.h + 1);
    }
    g.strokeStyle = 'rgba(255, 194, 51, 0.13)';
    g.lineWidth = 0.18;
    g.stroke();
    g.restore();
    if (box.x1 > box.x0 && box.y1 > box.y0) {
      /* (a slow pulse, still in reduced motion) */
      const pulse = d.reduce ? 1 : 0.8 + 0.2 * Math.sin(d.now / 160);
      g.lineJoin = 'miter';
      if (!d.reduce) {
        g.globalAlpha = 0.3 * pulse;
        g.strokeStyle = '#ffc233';
        g.lineWidth = 0.5;
        g.strokeRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
      }
      g.globalAlpha = 1;
      g.strokeStyle = '#ffc233';
      g.lineWidth = 0.16;
      g.strokeRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
      g.strokeStyle = '#fff6dc';
      g.lineWidth = 0.05;
      g.strokeRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    }
    g.restore();
  }

  /* a ball nearly still: an amber ring that runs down to its pop */
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const warn = this.st?.warn;
    if (!warn) return;
    g.save();
    for (const [k, at] of Object.entries(warn)) {
      const b = d.balls.find((x) => x.id === Number(k) && x.flags & BF_ALIVE);
      if (!b) continue;
      const left = Math.max(0, Math.min(1, (at - d.renderTick) / (TFIX.stillPop - TFIX.stillWarn)));
      const r = 0.72;
      g.globalAlpha = 0.35;
      g.strokeStyle = '#ffc233';
      g.lineWidth = 0.08;
      g.beginPath();
      g.arc(b.x, b.y, r, 0, Math.PI * 2);
      g.stroke();
      g.globalAlpha = 1;
      g.lineWidth = 0.14;
      g.lineCap = 'round';
      g.beginPath();
      g.arc(b.x, b.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left);
      g.stroke();
    }
    g.restore();
  }
}
