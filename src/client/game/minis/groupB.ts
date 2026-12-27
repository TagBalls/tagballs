/* Mini-games, group B, in the browser (shared/minis/groupB.ts): Freeze tag predicts your own freeze and marks the
   frozen; Juggernaut predicts the juggernaut's slower speed and draws its crown and hits; Joust and Gun game mark the
   balls just back (can't be popped) and Gun game each ball's step. */
import type { BodyLike as Body } from '../../../shared/simData/bodyLike';
import { powerOf } from '../../../shared/simData/ballState';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from '../modes';

/* the server's numbers (server/minis/groupB.ts) */
const FREEZE_CHASER = 1, FREEZE_RUNNER = 2, FREEZE_HOLD = 200, FREEZE_CHASER_SPEED = 0.8;
/* (server/minis/groupB.ts FREEZE.thawAfter: 15 s) */
const FREEZE_THAW_AFTER = 15 * 60, FREEZE_THAW_TICKS = 2 * 60;
const JUGG_SPEED = 0.85, JUGG_HITS = 3;
const GUN_LADDER = ['grip', 'dash', 'bouncy', 'grow', 'magnet', 'hunter'] as const;

const dataOf = <T>(c: GameClient, id: string) => {
  const m = c.state.mode;
  return m?.k === 'mini' && m.id === id ? (m.data as T | undefined) : undefined;
};
/* prediction's own balls (client.ts keeps them; position before this tick's step in px, py) */
type Sim = Map<number, { body: Body; px: number; py: number }>;
const simOf = (c: GameClient) => (c as unknown as { balls: Sim }).balls;

/* a ring round a ball */
function ring(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, w = 0.06, dash?: number[]) {
  g.strokeStyle = color;
  g.lineWidth = w;
  if (dash) g.setLineDash(dash);
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
  if (dash) g.setLineDash([]);
}

/* ---------- Freeze tag ---------- */
class FreezeClient implements ClientMode {
  constructor(private c: GameClient) {}
  /* chasers a touch slower, as on the server */
  speedScale(id: number) {
    const m = this.c.state.mode;
    return m?.k === 'mini' && m.id === 'freeze' && this.c.teamOf(id) === FREEZE_CHASER ? FREEZE_CHASER_SPEED : undefined;
  }
  /* your own freeze at the touch, as the room will do it (a chaser touching you, by where the balls stood before the
     step, as the room's contact does); the next snapshot has the room's word either way */
  afterStep() {
    const c = this.c;
    if (c.state.mode?.k !== 'mini' || c.state.mode.id !== 'freeze') return;
    if (c.state.phase !== 'playing' && c.state.phase !== 'overtime') return;
    if (c.teamOf(c.you) !== FREEZE_RUNNER) return;
    const balls = simOf(c);
    const me = balls.get(c.you);
    if (!me || !me.body.isActive()) return;
    const pw = powerOf(me.body);
    if (pw.frozen > 0) return;
    const r = 0.475;
    for (const [id, b] of balls) {
      if (id === c.you || !b.body.isActive() || c.teamOf(id) !== FREEZE_CHASER) continue;
      if (Math.hypot(b.px - me.px, b.py - me.py) <= r * 2) {
        pw.frozen = FREEZE_HOLD;
        return;
      }
    }
  }
  /* the frozen: a frosty ring, brighter to their teammates (go and thaw them); round it the timer (server/minis
     groupB.ts FREEZE): a thin arc that runs down to the self-thaw, and the teammate thaw filling in bright */
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const f = dataOf<{ f: number[]; p?: Record<number, number>; a?: Record<number, number> }>(this.c, 'freeze');
    if (!f?.f.length) return;
    const mine = this.c.teamOf(this.c.you) === FREEZE_RUNNER;
    const now = this.c.serverTickNow(performance.now());
    for (const b of d.balls) {
      if (!f.f.includes(b.id) || !(b.flags & 1) || !d.inView(b.x, b.y)) continue;
      const k = 0.5 + 0.3 * Math.sin(d.now / 220 + b.id);
      ring(g, b.x, b.y, 0.66, `rgba(170,225,255,${mine ? k : 0.45})`, 0.07, [0.18, 0.12]);
      const top = -Math.PI / 2;
      const at = f.a?.[b.id];
      if (at) {
        const left = Math.max(0, Math.min(1, (at - now) / FREEZE_THAW_AFTER));
        g.strokeStyle = 'rgba(170,225,255,0.55)';
        g.lineWidth = 0.05;
        g.beginPath();
        g.arc(b.x, b.y, 0.82, top, top + left * Math.PI * 2);
        g.stroke();
      }
      const p = f.p?.[b.id] ?? 0;
      if (p > 0) {
        g.strokeStyle = 'rgba(255,255,255,0.95)';
        g.lineWidth = 0.11;
        g.lineCap = 'round';
        g.beginPath();
        g.arc(b.x, b.y, 0.66, top, top + p * Math.PI * 2);
        g.stroke();
      }
      const secs = p > 0 ? Math.max(1, Math.ceil((1 - p) * FREEZE_THAW_TICKS / 60)) : at ? Math.max(0, Math.ceil((at - now) / 60)) : 0;
      if (secs > 0) {
        g.save();
        g.font = '800 0.5px system-ui, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.lineWidth = 0.09;
        g.strokeStyle = 'rgba(10,30,50,0.85)';
        g.fillStyle = p > 0 ? '#ffffff' : '#d8f3ff';
        g.strokeText(String(secs), b.x, b.y + 0.02);
        g.fillText(String(secs), b.x, b.y + 0.02);
        g.restore();
      }
    }
  }
}

/* ---------- Juggernaut ---------- */
class JuggClient implements ClientMode {
  constructor(private c: GameClient) {}
  speedScale(id: number) {
    const j = dataOf<{ j: number }>(this.c, 'jugg');
    return j && j.j === id ? JUGG_SPEED : undefined;
  }
  /* a crown over the juggernaut and a pip for each hit it has taken */
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const j = dataOf<{ j: number; hits: number }>(this.c, 'jugg');
    if (!j?.j) return;
    const b = d.balls.find((x) => x.id === j.j && x.flags & 1);
    if (!b || !d.inView(b.x, b.y)) return;
    const R = 0.475 * 1.6;
    ring(g, b.x, b.y, R + 0.1, `rgba(255,120,60,${0.6 + 0.25 * Math.sin(d.now / 150)})`, 0.08);
    /* crown */
    const cx = b.x, cy = b.y - R - 0.42, w = 0.5, h = 0.3;
    g.fillStyle = '#ffcf3d';
    g.strokeStyle = 'rgba(90,55,0,0.85)';
    g.lineWidth = 0.035;
    g.beginPath();
    g.moveTo(cx - w, cy + h / 2);
    g.lineTo(cx - w, cy - h / 2);
    g.lineTo(cx - w / 2, cy);
    g.lineTo(cx, cy - h / 1.2);
    g.lineTo(cx + w / 2, cy);
    g.lineTo(cx + w, cy - h / 2);
    g.lineTo(cx + w, cy + h / 2);
    g.closePath();
    g.fill();
    g.stroke();
    /* hits: three pips under it */
    for (let i = 0; i < JUGG_HITS; i++) {
      const px = b.x + (i - 1) * 0.3, py = b.y + R + 0.3;
      g.fillStyle = i < j.hits ? '#ff5a3c' : 'rgba(255,255,255,0.25)';
      g.beginPath();
      g.arc(px, py, 0.1, 0, Math.PI * 2);
      g.fill();
    }
  }
}

/* ---------- Joust and Gun game: balls just back ---------- */
function drawSafe(g: CanvasRenderingContext2D, d: ModeDraw, safe: number[] | undefined) {
  for (const b of d.balls) {
    if (!safe?.includes(b.id) || !(b.flags & 1) || !d.inView(b.x, b.y)) continue;
    ring(g, b.x, b.y, 0.62, `rgba(255,255,255,${0.35 + 0.3 * Math.sin(d.now / 70)})`, 0.05);
  }
}

/* the two rules' numbers, as the room has them (server/minis/groupB.ts JOUST, GUN) */
const J = { push: 0.8, closing: 1.2, headOn: 0.5 };
const G = { tie: 0.4 };

class JoustClient implements ClientMode {
  constructor(private c: GameClient) {}
  /* Each ball's heading (a short lance the way it's rolling) and its exposed back (a soft red arc on its rear half).
     An enemy's back lights up when you'd hit it from behind right now (the room's rule, from where both are going). */
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    drawSafe(g, d, dataOf<{ safe: number[] }>(this.c, 'joust')?.safe);
    const me = d.balls.find((b) => b.id === d.you && b.flags & 1);
    const R = 0.475;
    for (const b of d.balls) {
      if (!(b.flags & 1) || !d.inView(b.x, b.y)) continue;
      const sp = Math.hypot(b.vx, b.vy);
      const a = sp > 0.3 ? Math.atan2(b.vy, b.vx) : null;
      /* would you hit this one from behind? */
      let open = false;
      if (me && b.id !== me.id && a !== null) {
        const dx = b.x - me.x, dy = b.y - me.y, dl = Math.hypot(dx, dy) || 1;
        const nx = dx / dl, ny = dy / dl;
        const va = me.vx * nx + me.vy * ny, vt = b.vx * nx + b.vy * ny;
        open = dl < 5 && va > J.push && vt > -J.headOn && va - vt > J.closing;
      }
      if (a !== null) {
        /* the exposed back: the rear half */
        g.save();
        if (open && !d.reduce) { g.shadowColor = 'rgba(255,70,70,0.9)'; g.shadowBlur = 0.4; }
        g.strokeStyle = open ? 'rgba(255,80,80,0.95)' : 'rgba(255,90,90,0.35)';
        g.lineWidth = open ? 0.11 : 0.06;
        g.beginPath();
        g.arc(b.x, b.y, R + 0.1, a + Math.PI / 2, a + Math.PI * 1.5);
        g.stroke();
        g.restore();
        /* the lance */
        const L0 = R + 0.04, L1 = R + 0.42;
        const cx = Math.cos(a), cy = Math.sin(a);
        g.strokeStyle = 'rgba(255,255,255,0.85)';
        g.lineWidth = 0.06;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(b.x + cx * L0, b.y + cy * L0);
        g.lineTo(b.x + cx * L1, b.y + cy * L1);
        g.stroke();
        g.fillStyle = 'rgba(255,255,255,0.9)';
        g.beginPath();
        g.moveTo(b.x + cx * (L1 + 0.14), b.y + cy * (L1 + 0.14));
        g.lineTo(b.x + cx * L1 - cy * 0.09, b.y + cy * L1 + cx * 0.09);
        g.lineTo(b.x + cx * L1 + cy * 0.09, b.y + cy * L1 - cx * 0.09);
        g.closePath();
        g.fill();
      }
    }
  }
}

class GunClient implements ClientMode {
  constructor(private c: GameClient) {}
  /* each ball's step as a small badge by it */
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const data = dataOf<{ lv: Record<number, number>; safe: number[] }>(this.c, 'gungame');
    if (!data) return;
    drawSafe(g, d, data.safe);
    /* who you'd pop and who'd pop you: near balls get "slower" (green: ram it) or "faster" (red: keep away), and the
       ones you'd pop a soft green ring (the room's rule: the faster ball pops the slower one) */
    const me = d.balls.find((b) => b.id === d.you && b.flags & 1);
    if (me) {
      const ms = Math.hypot(me.vx, me.vy);
      g.font = '600 0.26px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (const b of d.balls) {
        if (b.id === me.id || !(b.flags & 1) || !d.inView(b.x, b.y) || data.safe?.includes(b.id)) continue;
        if (Math.hypot(b.x - me.x, b.y - me.y) > 4.5) continue;
        const diff = ms - Math.hypot(b.vx, b.vy);
        if (Math.abs(diff) < G.tie) continue;
        const slower = diff > 0;
        if (slower) ring(g, b.x, b.y, 0.6, 'rgba(120,230,130,0.75)', 0.06);
        g.fillStyle = slower ? 'rgba(120,230,130,0.95)' : 'rgba(255,110,110,0.95)';
        g.fillText(slower ? 'slower' : 'faster', b.x, b.y + 0.88);
      }
    }
    g.font = '700 0.32px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const b of d.balls) {
      if (!(b.flags & 1) || !d.inView(b.x, b.y)) continue;
      const lv = data.lv[b.id] ?? 0;
      if (!lv) continue;
      const x = b.x + 0.5, y = b.y + 0.48;
      const top = lv >= GUN_LADDER.length;
      g.fillStyle = top ? '#ff4d6d' : '#1c2436';
      g.strokeStyle = top ? '#ffd6de' : 'rgba(255,214,90,0.9)';
      g.lineWidth = 0.035;
      g.beginPath();
      g.arc(x, y, 0.21, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = top ? '#fff' : '#ffd65a';
      g.fillText(String(Math.min(lv, GUN_LADDER.length)), x, y + 0.01);
    }
  }
}

export const B_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  freeze: (c) => new FreezeClient(c),
  jugg: (c) => new JuggClient(c),
  joust: (c) => new JoustClient(c),
  gungame: (c) => new GunClient(c),
};
