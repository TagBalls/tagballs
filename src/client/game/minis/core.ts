/* The core mini-games in the browser (shared/minis/core.ts): the Keep-away ball and the King of the hill ring. Spleef
   needs nothing of its own (the crumbling floor draws and predicts itself). */
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from '../modes';

type KeepData = { h: number; x: number; y: number; safe: number };
type KothData = { x: number; y: number; r: number; next: number };

const dataOf = <T>(c: GameClient, id: string) => {
  const m = c.state.mode;
  return m?.k === 'mini' && m.id === id ? (m.data as T | undefined) : undefined;
};

/* the ball: a gold orb lying loose, or riding on its holder with a halo */
function orb(g: CanvasRenderingContext2D, x: number, y: number, r: number, now: number) {
  const glow = g.createRadialGradient(x, y, r * 0.2, x, y, r * 2.4);
  glow.addColorStop(0, 'rgba(255,214,90,0.55)');
  glow.addColorStop(1, 'rgba(255,214,90,0)');
  g.fillStyle = glow;
  g.beginPath();
  g.arc(x, y, r * 2.4, 0, Math.PI * 2);
  g.fill();
  const body = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  body.addColorStop(0, '#fff6c9');
  body.addColorStop(0.55, '#ffcf3d');
  body.addColorStop(1, '#c98a06');
  g.fillStyle = body;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(90,55,0,0.7)';
  g.lineWidth = 0.035;
  g.stroke();
  /* a slow shine */
  const a = now / 600;
  g.strokeStyle = 'rgba(255,255,255,0.7)';
  g.lineWidth = 0.04;
  g.beginPath();
  g.arc(x, y, r * 0.65, a, a + 0.9);
  g.stroke();
}

class KeepAwayClient implements ClientMode {
  constructor(private c: GameClient) {}
  /* the holder runs a little slower, as on the server (server/minis/core.ts KEEP.speed) */
  speedScale(id: number) {
    const k = dataOf<KeepData>(this.c, 'keepaway');
    return k && k.h === id ? 0.92 : undefined;
  }
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const k = dataOf<KeepData>(this.c, 'keepaway');
    if (!k) return;
    if (!k.h) {
      orb(g, k.x, k.y, 0.32, d.now);
      return;
    }
    const b = d.balls.find((x) => x.id === k.h && x.flags & 1);
    if (!b) return;
    /* a ring round the holder, flashing while they can't be robbed */
    const safe = d.renderTick < k.safe;
    g.strokeStyle = safe ? `rgba(255,255,255,${0.5 + 0.4 * Math.sin(d.now / 60)})` : 'rgba(255,207,61,0.9)';
    g.lineWidth = 0.07;
    g.beginPath();
    g.arc(b.x, b.y, 0.62, 0, Math.PI * 2);
    g.stroke();
    orb(g, b.x + 0.32, b.y - 0.34, 0.2, d.now);
  }
}

class KothClient implements ClientMode {
  constructor(private c: GameClient) {}
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const k = dataOf<KothData>(this.c, 'koth');
    if (!k) return;
    const left = (k.next - d.renderTick) / 60;
    const pulse = 0.5 + 0.2 * Math.sin(d.now / 300);
    const fill = g.createRadialGradient(k.x, k.y, k.r * 0.2, k.x, k.y, k.r);
    fill.addColorStop(0, `rgba(255,214,90,${0.08 + pulse * 0.08})`);
    fill.addColorStop(1, `rgba(255,214,90,${0.22 + pulse * 0.1})`);
    g.fillStyle = fill;
    g.beginPath();
    g.arc(k.x, k.y, k.r, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255,214,90,0.95)';
    g.lineWidth = 0.09;
    g.setLineDash(left > 0 && left < 3 ? [0.3, 0.2] : []);
    g.stroke();
    g.setLineDash([]);
    /* the time left before it moves, as an arc that runs down */
    if (k.next > 0 && left > 0) {
      g.strokeStyle = 'rgba(255,255,255,0.6)';
      g.lineWidth = 0.05;
      g.beginPath();
      g.arc(k.x, k.y, k.r + 0.18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, left / 20));
      g.stroke();
    }
  }
}

export const CORE_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  keepaway: (c) => new KeepAwayClient(c),
  koth: (c) => new KothClient(c),
};
