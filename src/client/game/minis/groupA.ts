/* Mini-games, group A, in the browser (shared/minis/groupA.ts): drawing only (none of these games changes how a ball
   moves). The potato on its holder, the chairs, the traffic light and finish line, the strikes, and the floor names
   for Simon says. */
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from '../modes';
import { teamColor } from '../render';
import { chairsRing, type ChairsRing } from '../../../shared/minis/groupA';

type PotatoData = { h: number; back: number; backUntil: number; warn: number };
type ChairsData = { phase: 'music' | 'stop' | 'gap'; until: number; pads: [number, number][]; lit: number[]; own: Record<number, number>; ring?: ChairsRing };
type RedData = { light: 'green' | 'yellow' | 'red'; until: number; home: number[] };
type SurvivalHit = { c?: [number, number, number]; b?: [number, number, number, number, number]; at: number; from: number };
type SurvivalData = { wave: number; hits: SurvivalHit[] };

const dataOf = <T>(c: GameClient, id: string) => {
  const m = c.state.mode;
  return m?.k === 'mini' && m.id === id ? (m.data as T | undefined) : undefined;
};
const alive = (b: { flags: number }) => (b.flags & 1) !== 0;

/* ---------- Hot potato ---------- */
function potato(g: CanvasRenderingContext2D, x: number, y: number, s: number, hot: number, now: number) {
  g.save();
  g.translate(x, y);
  g.rotate(-0.4);
  const body = g.createRadialGradient(-s * 0.3, -s * 0.3, s * 0.1, 0, 0, s * 1.1);
  body.addColorStop(0, '#f1cf8d');
  body.addColorStop(0.7, '#c99652');
  body.addColorStop(1, '#8a5b26');
  g.fillStyle = body;
  g.beginPath();
  g.ellipse(0, 0, s * 1.15, s * 0.82, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(70,40,10,0.7)';
  g.lineWidth = 0.03;
  g.stroke();
  g.fillStyle = 'rgba(90,55,20,0.6)';
  for (const [ex, ey] of [[-0.4, -0.15], [0.25, 0.2], [0.45, -0.25], [-0.1, 0.35]]) {
    g.beginPath();
    g.arc(ex * s, ey * s, s * 0.08, 0, Math.PI * 2);
    g.fill();
  }
  /* the fuse, with a spark that flickers (faster and redder in the last seconds) */
  g.strokeStyle = '#3b2a1a';
  g.lineWidth = 0.045;
  g.beginPath();
  g.moveTo(s * 0.9, -s * 0.35);
  g.quadraticCurveTo(s * 1.25, -s * 0.9, s * 1.05, -s * 1.15);
  g.stroke();
  const fl = 0.6 + 0.4 * Math.sin(now / (hot ? 35 : 90));
  const sp = g.createRadialGradient(s * 1.05, -s * 1.15, 0, s * 1.05, -s * 1.15, s * 0.45 * (1 + hot * 0.6));
  sp.addColorStop(0, `rgba(255,250,200,${fl})`);
  sp.addColorStop(0.5, hot ? `rgba(255,80,40,${fl * 0.8})` : `rgba(255,170,60,${fl * 0.7})`);
  sp.addColorStop(1, 'rgba(255,120,40,0)');
  g.fillStyle = sp;
  g.beginPath();
  g.arc(s * 1.05, -s * 1.15, s * 0.45 * (1 + hot * 0.6), 0, Math.PI * 2);
  g.fill();
  g.restore();
}

class PotatoClient implements ClientMode {
  constructor(private c: GameClient) {}
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const k = dataOf<PotatoData>(this.c, 'potato');
    if (!k?.h) return;
    const b = d.balls.find((x) => x.id === k.h && alive(x));
    if (!b) return;
    const hot = k.warn ? 1 : 0;
    /* a warm glow round the holder, pulsing red near the end */
    const pulse = hot ? 0.5 + 0.5 * Math.sin(d.now / 70) : 0.4;
    const glow = g.createRadialGradient(b.x, b.y, 0.4, b.x, b.y, 1.3);
    glow.addColorStop(0, `rgba(255,${hot ? 70 : 150},40,${0.35 * pulse})`);
    glow.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = glow;
    g.beginPath();
    g.arc(b.x, b.y, 1.3, 0, Math.PI * 2);
    g.fill();
    potato(g, b.x + 0.28, b.y - 0.36, 0.24, hot, d.now);
  }
}

/* ---------- Musical chairs ---------- */
class ChairsClient implements ClientMode {
  constructor(private c: GameClient) {}
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const k = dataOf<ChairsData>(this.c, 'chairs');
    if (!k?.pads) return;
    const lit = new Set(k.phase === 'stop' ? k.lit : []);
    /* the arena: dark outside the ring, which closes in while the music plays */
    const ring = k.ring;
    const R = chairsRing(ring, d.renderTick);
    if (ring && Number.isFinite(R)) {
      g.save();
      g.beginPath();
      g.rect(-50, -50, 400, 400);
      g.arc(ring[0], ring[1], R, 0, Math.PI * 2, true);
      g.fillStyle = 'rgba(8,10,20,0.45)';
      g.fill('evenodd');
      g.strokeStyle = k.phase === 'music' ? `rgba(255,214,90,${0.55 + 0.2 * Math.sin(d.now / 200)})` : 'rgba(255,214,90,0.8)';
      g.lineWidth = 0.1;
      g.setLineDash([0.35, 0.25]);
      g.beginPath();
      g.arc(ring[0], ring[1], R, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    }
    k.pads.forEach(([x, y], i) => {
      const on = lit.has(i);
      const owner = k.own[i];
      const r = 0.48;
      if (on) {
        const glow = g.createRadialGradient(x, y, r * 0.5, x, y, r * 2.2);
        glow.addColorStop(0, `rgba(255,214,90,${0.45 + 0.25 * Math.sin(d.now / 120)})`);
        glow.addColorStop(1, 'rgba(255,214,90,0)');
        g.fillStyle = glow;
        g.beginPath();
        g.arc(x, y, r * 2.2, 0, Math.PI * 2);
        g.fill();
      }
      /* the seat: a round cushion, gold when lit, the sitter's color when taken, dim when not in play */
      g.fillStyle = owner !== undefined ? teamColor(d.players.get(owner)?.team ?? 0) : on ? '#ffd65a' : k.phase === 'stop' ? 'rgba(120,130,150,0.35)' : 'rgba(200,170,110,0.55)';
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = on ? '#fff3c4' : 'rgba(30,24,16,0.6)';
      g.lineWidth = 0.06;
      g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.25)';
      g.lineWidth = 0.04;
      g.beginPath();
      g.arc(x, y, r * 0.6, 0, Math.PI * 2);
      g.stroke();
    });
    /* while the music plays: notes drift up from the middle */
    if (k.phase === 'music' && k.pads.length && !d.reduce) {
      const cx = k.pads.reduce((a, p) => a + p[0], 0) / k.pads.length, cy = k.pads.reduce((a, p) => a + p[1], 0) / k.pads.length;
      g.fillStyle = 'rgba(255,230,160,0.8)';
      g.font = '600 0.7px system-ui, sans-serif';
      g.textAlign = 'center';
      for (let i = 0; i < 4; i++) {
        const t = ((d.now / 1600 + i / 4) % 1);
        g.globalAlpha = Math.sin(t * Math.PI);
        g.fillText(i % 2 ? '♪' : '♫', cx + Math.sin(i * 2.1 + t * 3) * 1.6, cy - 1.6 - t * 1.8);
      }
      g.globalAlpha = 1;
    }
  }
}

/* ---------- Red light, green light ---------- */
const LIGHT = { green: '#3fdc6b', yellow: '#ffcf3a', red: '#ff4a4a' } as const;
const hexA = (hex: string, a: number) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${Math.max(0, Math.min(1, a))})`;
class RedLightClient implements ClientMode {
  private finish: { x: number; y0: number; y1: number } | null = null;
  constructor(private c: GameClient) {}
  private finishLine() {
    if (this.finish) return this.finish;
    const m = this.c.map;
    if (!m) return null;
    const zs = m.features.filter((f) => f.type === 'endzone');
    if (!zs.length) return null;
    return (this.finish = { x: Math.min(...zs.map((f) => f.x)), y0: Math.min(...zs.map((f) => f.y)), y1: Math.max(...zs.map((f) => f.y)) + 1 });
  }
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const k = dataOf<RedData>(this.c, 'redlight');
    const f = this.finishLine();
    if (!f) return;
    /* the finish: a checkered strip down the line */
    const n = Math.round((f.y1 - f.y0) / 0.5);
    for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) {
      g.fillStyle = (i + j) % 2 ? '#111' : '#f4f4f4';
      g.fillRect(f.x - 0.5 + j * 0.25, f.y0 + i * 0.5, 0.25, 0.5);
    }
    if (!k) return;
    /* the light: the whole lawn's top and bottom edges glow its color, so it shows wherever you are, and the stretch
       before the finish too */
    const col = LIGHT[k.light];
    const a = k.light === 'red' ? 0.55 : k.light === 'yellow' ? 0.45 : 0.3;
    const pulse = k.light === 'green' ? 1 : 0.75 + 0.25 * Math.sin(d.now / (k.light === 'red' ? 120 : 80));
    for (const [y, dir] of [[f.y0, 1], [f.y1, -1]] as const) {
      const edge = g.createLinearGradient(0, y, 0, y + dir * 1.4);
      edge.addColorStop(0, hexA(col, a * pulse));
      edge.addColorStop(1, hexA(col, 0));
      g.fillStyle = edge;
      g.fillRect(1, dir > 0 ? y : y - 1.4, f.x - 1, 1.4);
    }
    const band = g.createLinearGradient(f.x - 8, 0, f.x, 0);
    band.addColorStop(0, 'rgba(0,0,0,0)');
    band.addColorStop(1, hexA(col, a * 0.6));
    g.fillStyle = band;
    g.fillRect(f.x - 8, f.y0, 8, f.y1 - f.y0);
  }
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const k = dataOf<RedData>(this.c, 'redlight');
    const f = this.finishLine();
    if (!k || !f) return;
    /* the lamp at the finish: three lights, the one that's on bright */
    const cx = f.x + 1, cy = (f.y0 + f.y1) / 2;
    g.fillStyle = 'rgba(16,18,26,0.92)';
    g.beginPath();
    g.roundRect?.(cx - 0.65, cy - 2.05, 1.3, 4.1, 0.4);
    g.fill();
    (['red', 'yellow', 'green'] as const).forEach((l, i) => {
      const y = cy - 1.3 + i * 1.3;
      const on = k.light === l;
      if (on) {
        const glow = g.createRadialGradient(cx, y, 0.2, cx, y, 1.4);
        glow.addColorStop(0, LIGHT[l] + 'aa');
        glow.addColorStop(1, LIGHT[l] + '00');
        g.fillStyle = glow;
        g.beginPath();
        g.arc(cx, y, 1.4, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = on ? LIGHT[l] : 'rgba(80,84,96,0.8)';
      g.beginPath();
      g.arc(cx, y, 0.45, 0, Math.PI * 2);
      g.fill();
    });
    /* balls home: a small check over them */
    for (const id of k.home) {
      const b = d.balls.find((x) => x.id === id && alive(x));
      if (!b) continue;
      g.strokeStyle = '#7fe08a';
      g.lineWidth = 0.08;
      g.beginPath();
      g.moveTo(b.x - 0.18, b.y - 0.72);
      g.lineTo(b.x - 0.04, b.y - 0.58);
      g.lineTo(b.x + 0.2, b.y - 0.86);
      g.stroke();
    }
  }
}

/* ---------- Survival waves ---------- */
class SurvivalClient implements ClientMode {
  constructor(private c: GameClient) {}
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const k = dataOf<SurvivalData>(this.c, 'survival');
    if (!k?.hits) return;
    const m = this.c.map;
    if (!m) return;
    for (const h of k.hits) {
      const t = d.renderTick;
      const k01 = Math.max(0, Math.min(1, (t - h.from) / Math.max(1, h.at - h.from)));
      const struck = t >= h.at;
      const flash = struck ? Math.max(0, 1 - (t - h.at) / 20) : 0;
      g.save();
      if (h.c) {
        const [x, y, r] = h.c;
        if (!d.inView(x, y)) { g.restore(); continue; }
        g.fillStyle = struck ? `rgba(255,240,220,${0.7 * flash})` : `rgba(255,60,50,${0.12 + 0.3 * k01})`;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
        if (!struck) {
          /* the warning fills in toward the strike */
          g.fillStyle = 'rgba(255,90,60,0.35)';
          g.beginPath();
          g.arc(x, y, r * k01, 0, Math.PI * 2);
          g.fill();
          g.strokeStyle = `rgba(255,80,60,${0.6 + 0.4 * Math.sin(d.now / 60)})`;
          g.lineWidth = 0.07;
          g.beginPath();
          g.arc(x, y, r, 0, Math.PI * 2);
          g.stroke();
        }
      } else if (h.b) {
        const [axis, at, half, g0, g1] = h.b;
        const span = axis === 0 ? m.w : m.h;
        const parts: [number, number][] = [[0, g0], [g1, span]];
        for (const [a, b] of parts) {
          if (b <= a) continue;
          g.fillStyle = struck ? `rgba(255,240,220,${0.7 * flash})` : `rgba(255,60,50,${0.14 + 0.32 * k01})`;
          if (axis === 0) g.fillRect(a, at - half, b - a, half * 2);
          else g.fillRect(at - half, a, half * 2, b - a);
          if (!struck) {
            g.strokeStyle = `rgba(255,80,60,${0.6 + 0.4 * Math.sin(d.now / 60)})`;
            g.lineWidth = 0.06;
            if (axis === 0) g.strokeRect(a, at - half, b - a, half * 2);
            else g.strokeRect(at - half, a, half * 2, b - a);
          }
        }
      }
      g.restore();
    }
  }
}

/* ---------- Simon says ---------- */
/* each floor's name over its patch, faint, so a new player knows which is which */
class SimonClient implements ClientMode {
  private labels: { x: number; y: number; t: string }[] | null = null;
  constructor(private c: GameClient) {}
  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const m = this.c.map;
    if (!m) return;
    if (!this.labels) {
      this.labels = [];
      for (const [c, t] of [['i', 'Ice'], ['§', 'Sand'], ['?', 'Water'], ['u', 'Mud']] as const) {
        let n = 0, sx = 0, sy = 0;
        m.grid.forEach((r, y) => r.forEach((ch, x) => { if (ch === c) { n++; sx += x + 0.5; sy += y + 0.5; } }));
        if (n) this.labels.push({ x: sx / n, y: sy / n, t });
      }
    }
    g.save();
    g.font = '700 1.1px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const l of this.labels) {
      if (!d.inView(l.x, l.y)) continue;
      g.fillStyle = 'rgba(10,14,24,0.35)';
      g.fillText(l.t, l.x + 0.05, l.y + 0.06);
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.fillText(l.t, l.x, l.y);
    }
    g.restore();
  }
}

export const A_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  potato: (c) => new PotatoClient(c),
  chairs: (c) => new ChairsClient(c),
  redlight: (c) => new RedLightClient(c),
  survival: (c) => new SurvivalClient(c),
  simon: (c) => new SimonClient(c),
};
