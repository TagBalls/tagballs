/* Race in the browser (shared/modes.ts, shared/race.ts): the course drawn on the floor (a checkered start and finish,
 numbered checkpoint lines, yours next lit up), a ghost of your best lap, and the map's records for the HUD.

 The ghost is made here from your own run: your ball's position in every snapshot, kept from the start of each lap.
 When a lap comes in as your best, those positions become the ghost, replayed from the start of every lap after (and
 kept on this device for the map, so it's there next time). */
import { BF_ALIVE, type BallSnap } from '../../../shared/protocol';
import type { MapDef } from '../../../shared/map';
import type { RaceRun, RaceState } from '../../../shared/modes';
import { raceLines, type Line } from '../../../shared/race';
import { api } from '../../lib/api';
import type { GameClient } from '../client';
import { teamColor } from '../render';
import type { ClientMode, ModeDraw } from './index';

interface RaceBoard { lap: { ticks: number; name: string }[]; race: { ticks: number; name: string }[]; mine?: { lap?: number; race?: number } }
interface Ghost { ticks: number; pts: number[] }

const GHOST_KEY = (id: string) => `tb.raceGhost.${id}`;

export class RaceClient implements ClientMode {
  readonly lines: Line[];
  /* the map's records as they were when the game started (for the end screen's PB and record marks), and now */
  board: RaceBoard | null = null;
  before: RaceBoard | null = null;
  ghost: Ghost | null = null;
  /* your positions this lap: [tick, x, y, ...] */
  private rec: number[] = [];
  private lapAt = -1;
  private lapNo = 0;
  private doneSeen = false;
  private wasEnded = false;

  constructor(private c: GameClient, private def: MapDef) {
    this.lines = raceLines(def);
    try {
      const g = JSON.parse(localStorage.getItem(GHOST_KEY(def.id)) ?? 'null') as Ghost | null;
      if (g && Array.isArray(g.pts) && g.ticks > 0) this.ghost = g;
    } catch {
      /* no storage: no saved ghost */
    }
    void this.load(true);
  }

  async load(first = false) {
    try {
      const b = await api<RaceBoard>(`/race/${encodeURIComponent(this.def.id)}`);
      this.board = b;
      if (first || !this.before) this.before = b;
    } catch {
      /* offline practice, or an older server: no records */
    }
  }

  get st(): RaceState | undefined {
    const m = this.c.state.mode;
    return m?.k === 'race' ? m : undefined;
  }

  myRun(): RaceRun | undefined {
    return this.st?.runs.find((r) => r.id === this.c.you);
  }

  onSnap(tick: number, balls: Map<number, BallSnap>) {
    const st = this.st;
    /* after a game: the records again (they may be yours now), and the next game starts from them */
    const ended = this.c.state.phase === 'ended';
    if (ended && !this.wasEnded) setTimeout(() => void this.load(), 1500);
    if (!ended && this.wasEnded) this.before = this.board;
    this.wasEnded = ended;
    const r = this.myRun();
    if (!st || !st.go || !r) {
      this.rec = [];
      this.lapAt = -1;
      return;
    }
    if (this.lapAt < 0) {
      this.lapAt = r.at;
      this.lapNo = r.lap;
      this.doneSeen = false;
    } else if (r.lap !== this.lapNo) {
      /* a lap came in (the next began at r.at): if it's your best, its positions are the ghost */
      if (r.last !== undefined && r.best === r.last) this.keepGhost(this.lapAt, r.at);
      this.rec = this.trim(r.at);
      this.lapAt = r.at;
      this.lapNo = r.lap;
    } else if (r.done && !this.doneSeen) {
      this.doneSeen = true;
      if (r.last !== undefined && r.best === r.last) this.keepGhost(this.lapAt, r.done);
    }
    if (r.done) return;
    const b = balls.get(this.c.you);
    if (b && b.flags & BF_ALIVE) this.rec.push(tick, b.x, b.y);
  }

  /* only what's from this lap on */
  private trim(from: number) {
    const out: number[] = [];
    for (let i = 0; i + 2 < this.rec.length; i += 3) if (this.rec[i] >= from) out.push(this.rec[i], this.rec[i + 1], this.rec[i + 2]);
    return out;
  }

  private keepGhost(from: number, to: number) {
    const pts: number[] = [];
    for (let i = 0; i + 2 < this.rec.length; i += 3) {
      const t = this.rec[i];
      if (t < from || t > to) continue;
      pts.push(t - from, Math.round(this.rec[i + 1] * 100) / 100, Math.round(this.rec[i + 2] * 100) / 100);
    }
    if (pts.length < 6) return;
    const ticks = to - from;
    /* a slower ghost from an earlier game stays */
    if (this.ghost && this.ghost.ticks <= ticks) return;
    this.ghost = { ticks, pts };
    try {
      localStorage.setItem(GHOST_KEY(this.def.id), JSON.stringify(this.ghost));
    } catch {
      /* no storage: this game only */
    }
  }

  /* where the ghost is `t` ticks into a lap, or null past its end */
  ghostAt(t: number): [number, number] | null {
    const g = this.ghost;
    if (!g || t < 0 || t > g.ticks) return null;
    const p = g.pts;
    let lo = 0, hi = p.length / 3 - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (p[m * 3] <= t) lo = m;
      else hi = m - 1;
    }
    const a = lo * 3, b = Math.min(p.length - 3, a + 3);
    const span = p[b] - p[a];
    const k = span > 0 ? Math.max(0, Math.min(1, (t - p[a]) / span)) : 0;
    return [p[a + 1] + (p[b + 1] - p[a + 1]) * k, p[a + 2] + (p[b + 2] - p[a + 2]) * k];
  }

  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const lines = this.lines;
    if (!lines.length) return;
    const r = this.myRun();
    const next = r && !r.done && this.c.state.phase !== 'ended' ? r.cp : -1;
    const pulse = d.reduce ? 0.9 : 0.78 + 0.22 * Math.sin(d.now / 180);
    g.save();
    g.lineCap = 'butt';
    for (let i = lines.length - 1; i >= 0; i--) {
      const [x0, y0, x1, y1] = lines[i];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (!len || !(d.inView(x0, y0) || d.inView(x1, y1) || d.inView((x0 + x1) / 2, (y0 + y1) / 2))) continue;
      const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
      if (i === 0) {
        /* start and finish: two rows of checks */
        const n = Math.max(2, Math.round(len / 0.35));
        const s = len / n, w = 0.2;
        for (let k = 0; k < n; k++) {
          for (let row = 0; row < 2; row++) {
            g.fillStyle = (k + row) % 2 ? 'rgba(20,22,28,0.85)' : 'rgba(245,245,240,0.9)';
            const cx = x0 + ux * (k + 0.5) * s, cy = y0 + uy * (k + 0.5) * s;
            const ox = -uy * w * (row - 0.5) * 2, oy = ux * w * (row - 0.5) * 2;
            g.save();
            g.translate(cx + ox * 0.5, cy + oy * 0.5);
            g.rotate(Math.atan2(uy, ux));
            g.fillRect(-s / 2, -w / 2, s, w);
            g.restore();
          }
        }
        if (next === 0) {
          g.strokeStyle = `rgba(255,214,90,${pulse})`;
          g.lineWidth = 0.08;
          g.strokeRect(Math.min(x0, x1) - 0.25, Math.min(y0, y1) - 0.25, Math.abs(x1 - x0) + 0.5, Math.abs(y1 - y0) + 0.5);
        }
        continue;
      }
      const on = i === next;
      g.strokeStyle = on ? `rgba(255,214,90,${pulse})` : 'rgba(255,255,255,0.28)';
      g.lineWidth = on ? 0.16 : 0.08;
      g.setLineDash(on ? [] : [0.35, 0.25]);
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
      g.setLineDash([]);
      /* its number at the middle */
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      g.fillStyle = on ? 'rgba(255,214,90,0.95)' : 'rgba(10,14,24,0.7)';
      g.beginPath();
      g.arc(mx, my, 0.36, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = on ? '#1b1405' : 'rgba(255,255,255,0.8)';
      g.font = 'bold 0.42px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(i), mx, my + 0.02);
    }
    g.restore();
    /* the ghost of your best lap */
    if (r && !r.done && this.st?.go && this.c.state.phase !== 'ended') {
      const at = this.ghostAt(d.renderTick - r.at);
      if (at && d.inView(at[0], at[1])) {
        const team = d.players.get(d.you)?.team ?? 0;
        g.save();
        g.globalAlpha = 0.42;
        g.fillStyle = '#e8eefc';
        g.beginPath();
        g.arc(at[0], at[1], 0.475, 0, Math.PI * 2);
        g.fill();
        g.globalAlpha = 0.7;
        g.strokeStyle = teamColor(team);
        g.lineWidth = 0.06;
        g.setLineDash([0.18, 0.12]);
        g.stroke();
        g.restore();
      }
    }
  }
}
