/* Heavyweights in the browser (shared/heavyweights.ts): everyone holds still before a round's go, as the room does
   (prediction), and the line: under it is out. A thin dashed rule while it waits, glowing its last moments before it
   rises, then a red haze below it that climbs. The falls themselves are the room's. */
import { HW, HW_ID, hwHolding, hwLine, hwSettle, type HwData } from '../../../shared/heavyweights';
import type { JumpState } from '../../../shared/simData/physics';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from '../modes';

class HeavyClient implements ClientMode {
  constructor(private c: GameClient) {}

  private get d(): HwData | undefined {
    const m = this.c.state.mode;
    return m?.k === 'mini' && m.id === HW_ID ? (m.data as HwData | undefined) : undefined;
  }
  private live() {
    const p = this.c.state.phase;
    return p === 'playing' || p === 'overtime';
  }

  /* as the room: still on the spawns until go */
  hold(_id: number, tick: number) {
    const d = this.d;
    return !!d && this.live() && d.ph === 'go' && tick < d.s;
  }

  /* the still moment's jump state, as the room sets it (shared/heavyweights.ts hwSettle): after each predicted tick in it,
     and on a snapshot from inside it (the jump state prediction starts again from) */
  private settle(tick: number) {
    if (!this.live() || !hwHolding(this.d, tick)) return;
    /* (the client's own jump state: kept private there, reached here only for this) */
    const j = (this.c as unknown as { jump?: JumpState }).jump;
    if (j) hwSettle(j);
  }
  afterStep(_seq: number, tick: number) {
    this.settle(tick);
  }
  reconcile(tick: number) {
    this.settle(tick);
  }

  drawUnder(g: CanvasRenderingContext2D, dr: ModeDraw) {
    const d = this.d, m = this.c.map;
    if (!d || !m || !d.base) return;
    const t = dr.renderTick;
    const y = d.ph === 'go' ? hwLine(d, t) : d.base;
    const w = m.w;
    if (d.ph === 'go' && d.rise && t > d.rise) {
      /* the haze, from the line down past the map's foot */
      const grad = g.createLinearGradient(0, y, 0, y + 6);
      grad.addColorStop(0, 'rgba(255,86,64,0.42)');
      grad.addColorStop(1, 'rgba(160,20,30,0.12)');
      g.fillStyle = grad;
      g.fillRect(-2, y, w + 4, Math.max(1, m.h + 2 - y));
    }
  }

  drawOver(g: CanvasRenderingContext2D, dr: ModeDraw) {
    const d = this.d, m = this.c.map;
    if (!d || !m || !d.base) return;
    const t = dr.renderTick;
    const rising = d.ph === 'go' && !!d.rise && t > d.rise;
    const y = d.ph === 'go' ? hwLine(d, t) : d.base;
    /* (its last moments before it climbs: a pulse) */
    const warn = d.ph === 'go' && !!d.rise && t > d.rise - HW.warn && t <= d.rise;
    const pulse = dr.reduce ? 1 : 0.5 + 0.5 * Math.sin(dr.now / 90);
    g.save();
    g.lineWidth = rising ? 0.09 : 0.05;
    g.strokeStyle = rising ? 'rgba(255,120,90,0.95)' : warn ? `rgba(255,120,90,${0.45 + 0.5 * pulse})` : 'rgba(255,255,255,0.28)';
    if (!rising) g.setLineDash([0.45, 0.35]);
    g.beginPath();
    g.moveTo(-2, y);
    g.lineTo(m.w + 2, y);
    g.stroke();
    g.restore();
  }
}

export const L_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  [HW_ID]: (c) => new HeavyClient(c),
};
