/* Infection in the browser: zombies run slower when the host says so (prediction does the same), and they're drawn
 green with a little wobble so nobody mistakes one for a survivor. With hold to turn (the state's `hold`, server-rs
 infect.rs) a ring fills round a survivor while a zombie is on them and drains twice as fast once apart: worked out
 here from the drawn balls, only a picture; the room's turn is the truth. */
import { INFECT, infectSlow } from '../../../shared/modes';
import { fxOn } from '../fxTiers';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from './index';

/* hold to turn: centres within this many radii count (infect.rs HOLD_NEAR) */
const HOLD_NEAR = 1.1;
const R = 0.475;

export class InfectClient implements ClientMode {
  constructor(private c: GameClient) {}
  /* hold to turn: each survivor's ring (ticks filled) and the render tick it was last worked out at */
  rings = new Map<number, number>();
  private ringTick = -1;
  /* (tests: frames a ring was drawn on) */
  ringFrames = 0;

  private get st() {
    const m = this.c.state.mode;
    return m?.k === 'infect' ? m : undefined;
  }

  speedScale(id: number) {
    const st = this.st;
    if (!st || !infectSlow(this.c.room?.private ? this.c.room.settings.rules : undefined)) return undefined;
    return this.c.teamOf(id) === INFECT.zombie ? INFECT.slowScale : undefined;
  }

  /* zombies: a green skin over the ball, darker spots, and for a fresh one (can't tag yet) a fading ring */
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const st = this.st;
    if (!st) return;
    for (const b of d.balls) {
      if (!(b.flags & 1) || !d.inView(b.x, b.y)) continue;
      if (d.players.get(b.id)?.team !== INFECT.zombie) continue;
      const R = 0.475;
      g.save();
      g.globalAlpha = 0.62;
      const gr = g.createRadialGradient(b.x - R * 0.3, b.y - R * 0.35, R * 0.1, b.x, b.y, R);
      gr.addColorStop(0, '#b8f5a0');
      gr.addColorStop(0.6, INFECT.green);
      gr.addColorStop(1, '#2c7a2a');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(b.x, b.y, R, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 0.5;
      g.fillStyle = '#1f5a1d';
      /* spots that turn with the ball's id, so each zombie looks its own */
      for (let i = 0; i < 3; i++) {
        const a = b.id * 1.7 + i * 2.1;
        g.beginPath();
        g.arc(b.x + Math.cos(a) * R * 0.45, b.y + Math.sin(a) * R * 0.45, R * (0.13 + 0.04 * i), 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
      g.strokeStyle = '#1b4d19';
      g.lineWidth = 0.05;
      g.beginPath();
      g.arc(b.x, b.y, R, 0, Math.PI * 2);
      g.stroke();
      const since = d.renderTick - (st.at[b.id] ?? -1e9);
      if (since >= 0 && since < INFECT.freshTicks) {
        const k = since / INFECT.freshTicks;
        g.globalAlpha = 1 - k;
        g.strokeStyle = INFECT.green;
        g.lineWidth = 0.08;
        g.beginPath();
        g.arc(b.x, b.y, R + 0.12 + k * 0.5, 0, Math.PI * 2);
        g.stroke();
      }
      g.restore();
    }
    /* (over the zombies' skins, so the ring reads while one sits on a survivor) */
    if (st.hold) this.drawHold(g, d, st.hold, st.at);
  }

  /* the hold rings: fill while a zombie that can turn is on a survivor, drain twice as fast apart (sides from the
     client's players: the drawn ones carry free for all colours where a game shows no teams, Play.tsx ffaSeen) */
  private drawHold(g: CanvasRenderingContext2D, d: ModeDraw, hold: number, at: Record<number, number>) {
    const q = d.quality ?? 'high';
    if (!fxOn('infectHold', q)) return;
    const dt = this.ringTick < 0 || d.renderTick < this.ringTick ? 0 : Math.min(d.renderTick - this.ringTick, 30);
    this.ringTick = d.renderTick;
    const live = d.balls.filter((b) => b.flags & 1);
    const zombies = live.filter((b) => this.c.teamOf(b.id) === INFECT.zombie && d.renderTick - (at[b.id] ?? -1e9) >= INFECT.freshTicks);
    const near = (HOLD_NEAR * R) ** 2;
    const plain = q === 'low' || d.reduce;
    for (const b of live) {
      if (this.c.teamOf(b.id) !== INFECT.human) {
        this.rings.delete(b.id);
        continue;
      }
      const on = zombies.some((z) => (z.x - b.x) ** 2 + (z.y - b.y) ** 2 <= near);
      const v = Math.max(0, Math.min(hold, (this.rings.get(b.id) ?? 0) + (on ? dt : -2 * dt)));
      if (v > 0) this.rings.set(b.id, v);
      else this.rings.delete(b.id);
      /* (Low: only while they overlap; otherwise while it drains too) */
      if (v <= 0 || (plain && !on) || !d.inView(b.x, b.y)) continue;
      const end = -Math.PI / 2 + (v / hold) * Math.PI * 2;
      g.save();
      if (!plain) {
        g.globalAlpha = 0.35;
        g.strokeStyle = '#ffffff';
        g.lineWidth = 0.07;
        g.beginPath();
        g.arc(b.x, b.y, R + 0.16, 0, Math.PI * 2);
        g.stroke();
        g.globalAlpha = 1;
        g.lineWidth = 0.11;
      } else {
        g.lineWidth = 0.09;
      }
      g.strokeStyle = INFECT.green;
      g.beginPath();
      g.arc(b.x, b.y, R + 0.16, -Math.PI / 2, end);
      g.stroke();
      g.restore();
      this.ringFrames++;
    }
    for (const id of [...this.rings.keys()]) if (!live.some((b) => b.id === id)) this.rings.delete(id);
  }
}
