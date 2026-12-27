/* Knockout in the browser (shared/knock.ts), the main mode and the mini-game alike: everyone holds still before a
 round's go and after it (as the room does), the platform's rim drawn as a lit edge so the drop reads, and a ball out
 over the void gets a shrinking ring for the moments it has left before it drops. The drop itself is the room's (a
 rope can still save you, so prediction doesn't guess it). */
import { BF_ALIVE } from '../../../shared/protocol';
import { KNOCK, creepEveryOf, creepLevel, isSumoDef, knockDepth, knockOval, knockVoid, knockVoidAt } from '../../../shared/knock';
import { knockEdge } from '../../../shared/knockEdge';
import { KNOCK_SMOOTH_LIVE } from '../../../shared/knockSmoothLive';
import type { KnockState } from '../../../shared/modes';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from './index';

export class KnockClient implements ClientMode {
  /* the platform's rim, as segments along tile edges with void on one side (per map) */
  private rim: { map: unknown; segs: Float32Array } | null = null;
  /* ticks each ball has been seen over the void (drawn only) */
  private over = new Map<number, { n: number; at: number }>();

  constructor(private c: GameClient) {}

  private get st(): KnockState | undefined {
    const m = this.c.state.mode;
    return m?.k === 'knock' ? m : undefined;
  }
  /* the tick the void starts creeping in (the main mode's state, or the mini-game's data) */
  private creep(): number {
    const m = this.c.state.mode;
    if (m?.k === 'knock') return m.phase === 'go' ? m.creep ?? 0 : 0;
    if (m?.k === 'mini') return (m.data as { creep?: number } | undefined)?.creep ?? 0;
    return 0;
  }
  private live() {
    const p = this.c.state.phase;
    return p === 'playing' || p === 'overtime';
  }

  /* as the room: everyone holds still before go and in the pause after a round (the main mode only) */
  hold(_id: number, tick: number) {
    const st = this.st;
    return !!st && this.live() && (st.phase === 'gap' || tick < st.start);
  }

  private rimOf() {
    const m = this.c.map;
    if (!m) return null;
    if (this.rim?.map === m) return this.rim.segs;
    const out: number[] = [];
    /* (the smooth edge, shared/knockEdge.ts: its loops as segments) */
    if (KNOCK_SMOOTH_LIVE) {
      for (const l of knockEdge(m).loops) {
        const n = l.length / 2;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          out.push(l[i * 2], l[i * 2 + 1], l[j * 2], l[j * 2 + 1]);
        }
      }
      this.rim = { map: m, segs: new Float32Array(out) };
      return this.rim.segs;
    }
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      if (knockVoid(m, x + 0.5, y + 0.5)) continue;
      if (knockVoid(m, x + 0.5, y - 0.5)) out.push(x, y, x + 1, y);
      if (knockVoid(m, x + 0.5, y + 1.5)) out.push(x, y + 1, x + 1, y + 1);
      if (knockVoid(m, x - 0.5, y + 0.5)) out.push(x, y, x, y + 1);
      if (knockVoid(m, x + 1.5, y + 0.5)) out.push(x + 1, y, x + 1, y + 1);
    }
    this.rim = { map: m, segs: new Float32Array(out) };
    return this.rim.segs;
  }

  /* the smooth edge's loops as one path (fill even-odd) */
  private floorPathOf: { map: unknown; p: Path2D } | null = null;
  private floorPath(): Path2D {
    const m = this.c.map!;
    if (this.floorPathOf?.map === m) return this.floorPathOf.p;
    const p = knockFloorPath(m);
    this.floorPathOf = { map: m, p };
    return p;
  }

  /* the rim: a soft glow just inside the edge, then a bright line on it */
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const segs = this.rimOf();
    if (!segs?.length) return;
    g.save();
    g.lineCap = KNOCK_SMOOTH_LIVE ? 'round' : 'square';
    const path = () => {
      g.beginPath();
      for (let i = 0; i < segs.length; i += 4) {
        g.moveTo(segs[i], segs[i + 1]);
        g.lineTo(segs[i + 2], segs[i + 3]);
      }
    };
    path();
    if (!d.reduce) {
      g.strokeStyle = 'rgba(120, 200, 255, 0.16)';
      g.lineWidth = 0.42;
      g.stroke();
    }
    g.strokeStyle = 'rgba(170, 225, 255, 0.85)';
    g.lineWidth = 0.07;
    g.stroke();
    g.restore();
    if (isSumoDef(this.c.mapDef)) this.drawMarks(g);
    this.drawCreep(g, d);
  }

  /* Sumo: a short white bar just in front of each starting mark, across the way to the middle */
  private drawMarks(g: CanvasRenderingContext2D) {
    const m = this.c.map;
    if (!m) return;
    const r = m.spawns[1] ?? [], b = m.spawns[2] ?? [];
    const all = [...r, ...b];
    if (!all.length) return;
    const cx = all.reduce((a, s) => a + s.cx, 0) / all.length, cy = all.reduce((a, s) => a + s.cy, 0) / all.length;
    g.save();
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(240, 236, 226, 0.75)';
    g.lineWidth = 0.14;
    for (const s of all) {
      /* (across the way to the middle) */
      const dx = s.cx - cx, dy = s.cy - cy, l = Math.hypot(dx, dy) || 1, ux = -dy / l, uy = dx / l;
      const ox = (-dx / l) * 0.75, oy = (-dy / l) * 0.75;
      g.beginPath();
      g.moveTo(s.cx + ox - ux * 0.5, s.cy + oy - uy * 0.5);
      g.lineTo(s.cx + ox + ux * 0.5, s.cy + oy + uy * 0.5);
      g.stroke();
    }
    g.restore();
  }

  /* the creeping void: rings already gone go dark, the next one glows red its last second */
  private drawCreep(g: CanvasRenderingContext2D, d: ModeDraw) {
    const m = this.c.map, creep = this.creep();
    if (!m || !creep || !this.live()) return;
    const t = d.renderTick;
    const ev = creepEveryOf(this.c.mapDef);
    const lv = creepLevel(creep, t, ev), next = creepLevel(creep, t + KNOCK.creepWarn, ev);
    if (!lv && !next) return;
    const flash = 0.25 + 0.25 * Math.sin(d.now / 70);
    const o = KNOCK_SMOOTH_LIVE ? knockOval(m) : null;
    if (o) {
      /* smooth rings (shared/knock.ts knockCrept): gone outside the oval at lv, the warning between it and next's,
         both cut to the platform's smooth edge */
      const oval = (p: Path2D, lvl: number) => {
        const k = 1 - lvl / o.rings;
        if (k > 0) p.ellipse(o.cx, o.cy, o.ax * k, o.ay * k, 0, 0, Math.PI * 2);
      };
      g.save();
      g.clip(this.floorPath(), 'evenodd');
      if (lv) {
        const p = new Path2D();
        p.rect(0, 0, m.w, m.h);
        oval(p, lv);
        g.fillStyle = 'rgba(6, 8, 16, 0.86)';
        g.fill(p, 'evenodd');
      }
      if (next > lv) {
        const p = new Path2D();
        if (lv) oval(p, lv);
        else p.rect(0, 0, m.w, m.h);
        oval(p, next);
        g.fillStyle = `rgba(255, 80, 60, ${d.reduce ? 0.3 : flash})`;
        g.fill(p, 'evenodd');
      }
      g.restore();
      return;
    }
    const dep = knockDepth(m);
    g.save();
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      const v = dep[y * m.w + x];
      if (!v || v > next || !d.inView(x + 0.5, y + 0.5)) continue;
      if (v <= lv) {
        g.fillStyle = 'rgba(6, 8, 16, 0.86)';
        g.fillRect(x, y, 1, 1);
      } else {
        g.fillStyle = `rgba(255, 80, 60, ${d.reduce ? 0.3 : flash})`;
        g.fillRect(x, y, 1, 1);
      }
    }
    g.restore();
  }

  /* a ball over the void: a ring closing in on it as its time runs out */
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const m = this.c.map;
    if (!m || d.floor) return;
    const t = d.renderTick;
    const lv = creepLevel(this.creep(), t, creepEveryOf(this.c.mapDef));
    const seen = new Set<number>();
    for (const b of d.balls) {
      if (!(b.flags & BF_ALIVE) || !knockVoidAt(m, b.x, b.y, lv)) continue;
      seen.add(b.id);
      let o = this.over.get(b.id);
      if (!o || t - o.at > 4) o = { n: 0, at: t };
      o.n += Math.max(0, t - o.at);
      o.at = t;
      this.over.set(b.id, o);
      const k = Math.max(0, 1 - o.n / KNOCK.fall);
      g.save();
      g.strokeStyle = `rgba(255, 110, 90, ${0.35 + 0.5 * (1 - k)})`;
      g.lineWidth = 0.08;
      g.beginPath();
      g.arc(b.x, b.y, 0.5 + 0.55 * k, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    }
    for (const id of this.over.keys()) if (!seen.has(id)) this.over.delete(id);
  }
}

/* the smooth edge (shared/knockEdge.ts) as a path in tiles, fill even-odd: the platform (render.ts cuts the floor to it) */
export function knockFloorPath(m: { grid: string[][]; w: number; h: number }): Path2D {
  const p = new Path2D();
  for (const l of knockEdge(m).loops) {
    p.moveTo(l[0], l[1]);
    for (let i = 2; i < l.length; i += 2) p.lineTo(l[i], l[i + 1]);
    p.closePath();
  }
  return p;
}
