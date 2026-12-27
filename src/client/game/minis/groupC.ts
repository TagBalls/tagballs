/* Mini-games, group C, in the browser (shared/minis/groupC.ts): the painted floor, coins and what each carrier holds
   (with your own pickups and banks predicted, since they change your top speed), the crates in their pens, and the
   memory field (the path while it shows, holes, everyone held still until it hides). */
import { TEAM_BLUE, TEAM_RED } from '../../../shared/constants';
import { GOLD, goldSpeed, paintCells, unpackPaint, unpackPaint4, type GoldData, type MemoryData } from '../../../shared/minis/groupC';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from '../modes';
import { teamColor } from '../render';

const dataOf = <T>(c: GameClient, id: string) => {
  const m = c.state.mode;
  return m?.k === 'mini' && m.id === id ? (m.data as T | undefined) : undefined;
};

/* ---------- Paint the floor ---------- */
class PaintClient implements ClientMode {
  private cells: number[] | null = null;
  private g = '';
  private paint: Uint8Array = new Uint8Array(0);
  constructor(private c: GameClient) {}
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const data = dataOf<{ n: number; g?: string; g4?: string }>(this.c, 'paint');
    const map = this.c.map;
    if (!data || !map) return;
    this.cells ??= paintCells(map.def.tiles);
    /* (4-team games, shared/fourTeams.ts: a digit a tile) */
    const g4 = data.g4 !== undefined, key = (g4 ? '4:' : '') + (data.g4 ?? data.g ?? '');
    if (key !== this.g) {
      this.paint = g4 ? unpackPaint4(data.g4!, this.cells.length, this.paint) : unpackPaint(data.g ?? '', this.cells.length, this.paint);
      this.g = key;
    }
    const w = map.w;
    g.save();
    for (const team of g4 ? [TEAM_RED, TEAM_BLUE, 3, 4] : [TEAM_RED, TEAM_BLUE]) {
      g.fillStyle = teamColor(team);
      g.globalAlpha = 0.34;
      g.beginPath();
      for (let i = 0; i < this.cells.length; i++) {
        if (this.paint[i] !== team) continue;
        const x = this.cells[i] % w, y = Math.floor(this.cells[i] / w);
        if (!d.inView(x + 0.5, y + 0.5)) continue;
        g.rect(x + 0.04, y + 0.04, 0.92, 0.92);
      }
      g.fill();
    }
    g.restore();
  }
}

/* ---------- Gold rush ---------- */
function coin(g: CanvasRenderingContext2D, x: number, y: number, r: number, k = 1) {
  g.globalAlpha = k;
  g.fillStyle = '#b8860b';
  g.beginPath();
  g.arc(x, y + r * 0.12, r, 0, Math.PI * 2);
  g.fill();
  const face = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  face.addColorStop(0, '#fff3b0');
  face.addColorStop(0.6, '#ffd23f');
  face.addColorStop(1, '#d99a00');
  g.fillStyle = face;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(120,80,0,0.7)';
  g.lineWidth = 0.025;
  g.beginPath();
  g.arc(x, y, r * 0.66, 0, Math.PI * 2);
  g.stroke();
  g.globalAlpha = 1;
}
class GoldClient implements ClientMode {
  /* your own pickups (+1) and banks (to 0) since the last snapshot, by the tick (prediction) */
  private mine: { tick: number; n: number }[] = [];
  private taken = new Set<number>();
  constructor(private c: GameClient) {}
  private carryAt(id: number, tick: number) {
    const d = dataOf<GoldData>(this.c, 'gold');
    let n = d?.h[id] ?? 0;
    if (id === this.c.you) for (const m of this.mine) if (m.tick < tick) n = m.n;
    return n;
  }
  speedScale(id: number, tick: number) {
    return goldSpeed(this.carryAt(id, tick));
  }
  reconcile() {
    this.mine = [];
    this.taken.clear();
  }
  /* the server's rules for your ball: a coin it rolls over, an end zone of your color it reaches */
  afterStep(_seq: number, tick: number) {
    const d = dataOf<GoldData>(this.c, 'gold');
    const map = this.c.map;
    if (!d || !map || this.c.state.phase !== 'playing') return;
    const me = this.c.simBalls().find((b) => b.id === this.c.you);
    if (!me?.alive) return;
    let n = this.carryAt(this.c.you, tick + 1);
    const was = n;
    for (let i = 0; i + 2 < d.c.length && n < GOLD.most; i += 3) {
      if (this.taken.has(i) || tick < d.c[i + 2] || Math.hypot(d.c[i] - me.x, d.c[i + 1] - me.y) > GOLD.pick) continue;
      this.taken.add(i);
      n++;
    }
    const team = this.c.teamOf(this.c.you);
    if (n && (map.byCell[Math.floor(me.y) * map.w + Math.floor(me.x)] ?? []).some((k) => map.features[k].type === 'endzone' && map.features[k].team === team)) n = 0;
    if (n !== was) this.mine.push({ tick, n });
  }
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const data = dataOf<GoldData>(this.c, 'gold');
    if (!data) return;
    g.save();
    for (let i = 0; i + 2 < data.c.length; i += 3) {
      if (this.taken.has(i) || !d.inView(data.c[i], data.c[i + 1])) continue;
      const ready = d.renderTick >= data.c[i + 2];
      coin(g, data.c[i], data.c[i + 1] + Math.sin(d.now / 260 + i) * 0.03, 0.2, ready ? 1 : 0.45);
    }
    /* what each carrier holds: a little stack and the count over the ball */
    for (const b of d.balls) {
      if (!(b.flags & 1)) continue;
      const n = b.id === this.c.you ? this.carryAt(b.id, d.renderTick + 1) : data.h[b.id] ?? 0;
      if (!n) continue;
      /* (low on the right, clear of the name over the ball) */
      for (let k = 0; k < Math.min(n, GOLD.most); k++) coin(g, b.x + 0.5, b.y + 0.32 - k * 0.07, 0.15);
      g.font = '800 0.36px system-ui, sans-serif';
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.lineWidth = 0.09;
      g.strokeStyle = 'rgba(0,0,0,0.8)';
      g.strokeText(`×${n}`, b.x + 0.7, b.y + 0.2);
      g.fillStyle = '#ffe27a';
      g.fillText(`×${n}`, b.x + 0.7, b.y + 0.2);
    }
    g.restore();
  }
}

/* ---------- Herding ---------- */
class HerdClient implements ClientMode {
  constructor(private c: GameClient) {}
  /* a penned crate gets its pen's color round it */
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const map = this.c.map;
    if (!map || !dataOf(this.c, 'herd')) return;
    const poses = this.c.ctView() ?? [];
    g.save();
    g.lineWidth = 0.07;
    for (const p of poses) {
      if (!d.inView(p.x, p.y)) continue;
      const f = (map.byCell[Math.floor(p.y) * map.w + Math.floor(p.x)] ?? []).map((k) => map.features[k]).find((x) => x.type === 'endzone');
      if (!f) continue;
      g.strokeStyle = teamColor(f.team);
      g.strokeRect(p.x - 0.6, p.y - 0.6, 1.2, 1.2);
    }
    g.restore();
  }
}

/* ---------- Memory tiles ---------- */
class MemoryClient implements ClientMode {
  constructor(private c: GameClient) {}
  /* everyone holds still while the path shows, as on the server */
  hold(_id: number, tick: number) {
    const d = dataOf<MemoryData>(this.c, 'memory');
    return !!d && this.c.state.phase === 'playing' && tick < d.s;
  }
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const data = dataOf<MemoryData>(this.c, 'memory');
    if (!data) return;
    const [fx, fy, fw, fh] = data.f;
    const path = new Set<number>();
    if (data.p) for (let i = 0; i < data.p.length; i += 2) path.add(data.p[i + 1] * 1000 + data.p[i]);
    const holes = new Set<number>();
    for (let i = 0; i < data.o.length; i += 2) holes.add(data.o[i + 1] * 1000 + data.o[i]);
    /* the good tiles you've stood on: green (spectating: whoever you watch) */
    const mine = new Set<number>();
    const walked = data.g?.[d.you] ?? [];
    for (let i = 0; i < walked.length; i += 2) mine.add(walked[i + 1] * 1000 + walked[i]);
    const flash = data.p ? 0.55 + 0.35 * Math.sin(d.now / 160) : 0;
    g.save();
    for (let y = fy; y < fy + fh; y++) for (let x = fx; x < fx + fw; x++) {
      if (!d.inView(x + 0.5, y + 0.5)) continue;
      const k = y * 1000 + x;
      if (holes.has(k)) {
        /* a hole: dark, with a rim */
        g.fillStyle = '#05070c';
        g.fillRect(x + 0.04, y + 0.04, 0.92, 0.92);
        g.strokeStyle = 'rgba(255,90,90,0.55)';
        g.lineWidth = 0.04;
        g.strokeRect(x + 0.06, y + 0.06, 0.88, 0.88);
        continue;
      }
      /* every tile the same: a raised plate */
      g.fillStyle = 'rgba(190,205,235,0.14)';
      g.fillRect(x + 0.06, y + 0.06, 0.88, 0.88);
      g.strokeStyle = 'rgba(220,230,255,0.22)';
      g.lineWidth = 0.025;
      g.strokeRect(x + 0.06, y + 0.06, 0.88, 0.88);
      if (path.has(k)) {
        g.fillStyle = `rgba(110,240,160,${flash})`;
        g.fillRect(x + 0.08, y + 0.08, 0.84, 0.84);
      } else if (mine.has(k)) {
        g.fillStyle = 'rgba(80,215,130,0.42)';
        g.fillRect(x + 0.08, y + 0.08, 0.84, 0.84);
        g.strokeStyle = 'rgba(120,250,165,0.75)';
        g.lineWidth = 0.035;
        g.strokeRect(x + 0.1, y + 0.1, 0.8, 0.8);
      }
    }
    /* the far side: a line to cross */
    g.strokeStyle = 'rgba(255,214,90,0.9)';
    g.lineWidth = 0.08;
    g.setLineDash([0.3, 0.2]);
    g.beginPath();
    g.moveTo(fx + fw + 0.6, fy - 0.5);
    g.lineTo(fx + fw + 0.6, fy + fh + 0.5);
    g.stroke();
    g.setLineDash([]);
    g.restore();
  }
}

export const C_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  paint: (c) => new PaintClient(c),
  gold: (c) => new GoldClient(c),
  herd: (c) => new HerdClient(c),
  memory: (c) => new MemoryClient(c),
};
