/* Mini-games, group D, in the browser (shared/minis/groupD.ts): the line-up hold after a goal or a frame (predicted:
   the same balls held still as on the server), Curling's houses and stones, Bowling's lanes and pins. Hockey's puck and Cannon
   wars' glass and cannons draw themselves. */
import { ALLEY, BOWL, SHEET, isAlley, laneAt, laneMid, type BowlData } from '../../../shared/minis/groupD';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from '../modes';
import { teamColor } from '../render';

const dataOf = <T>(c: GameClient, id: string) => {
  const m = c.state.mode;
  return m?.k === 'mini' && m.id === id ? (m.data as T | undefined) : undefined;
};

/* held still on their spots until data.hold (server/minis/groupD.ts lineUp), as the room holds them */
class HoldClient implements ClientMode {
  constructor(protected c: GameClient, protected id: string) {}
  hold(_id: number, tick: number) {
    const d = dataOf<{ hold?: number }>(this.c, this.id);
    return !!d?.hold && tick < d.hold;
  }
}

/* Curling: a target ring at each end in its team's color, and the stones as round granite with a handle (the stone's
   square body sits under it) */
class CurlingClient implements ClientMode {
  constructor(private c: GameClient) {}
  /* the houses as the room sends them (a map's targets), else Sheet's */
  private houses(): [number, number][] {
    const m = this.c.state.mode;
    const d = m?.k === 'mini' && m.id === 'curling' ? (m.data as { houses?: [number, number][] } | undefined) : undefined;
    return d?.houses?.length === 2 ? d.houses : SHEET.house;
  }
  drawUnder(g: CanvasRenderingContext2D) {
    this.houses().forEach(([x, y], i) => {
      const col = teamColor(i === 0 ? 1 : 2);
      for (const [k, a] of [[1, 0.28], [0.66, 0.0], [0.36, 0.32], [0.12, 0.0]] as [number, number][]) {
        g.fillStyle = k === 1 || k === 0.36 ? col : 'rgba(255,255,255,0.85)';
        g.globalAlpha = k === 1 || k === 0.36 ? a + 0.18 : 0.35;
        g.beginPath();
        g.arc(x, y, SHEET.r * k, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
      g.strokeStyle = col;
      g.lineWidth = 0.08;
      g.beginPath();
      g.arc(x, y, SHEET.r, 0, Math.PI * 2);
      g.stroke();
    });
    /* the middle line the stones start on (Sheet's own; another map draws its own lines) */
    if (this.c.mapDef?.id === 'mini-sheet') {
      g.strokeStyle = 'rgba(255,255,255,0.25)';
      g.lineWidth = 0.06;
      g.setLineDash([0.4, 0.3]);
      g.beginPath();
      g.moveTo(SHEET.w / 2, 1);
      g.lineTo(SHEET.w / 2, SHEET.h - 1);
      g.stroke();
      g.setLineDash([]);
    }
  }
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const poses = this.c.ctView() ?? [];
    for (const p of poses) {
      if (!d.inView(p.x, p.y)) continue;
      /* which house it's in (its handle takes that team's color) */
      const inH = this.houses().findIndex(([x, y]) => Math.hypot(p.x - x, p.y - y) < SHEET.r);
      const r = 0.68;
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.beginPath();
      g.arc(p.x + 0.06, p.y + 0.1, r, 0, Math.PI * 2);
      g.fill();
      const gr = g.createRadialGradient(p.x - r * 0.3, p.y - r * 0.35, r * 0.1, p.x, p.y, r);
      gr.addColorStop(0, '#d9dde3');
      gr.addColorStop(1, '#7c838e');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(p.x, p.y, r, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#3d424a';
      g.lineWidth = 0.05;
      g.stroke();
      const a = (p.a * Math.PI) / 180;
      g.strokeStyle = inH < 0 ? '#e9edf3' : teamColor(inH === 0 ? 1 : 2);
      g.lineWidth = 0.2;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(p.x - Math.cos(a) * r * 0.45, p.y - Math.sin(a) * r * 0.45);
      g.lineTo(p.x + Math.cos(a) * r * 0.45, p.y + Math.sin(a) * r * 0.45);
      g.stroke();
    }
  }
}

/* Bowling (server/minis/groupD.ts Bowling): each lane's markings (the foul line, the aiming arrows, the pin spots), a
   lane nobody bowls on dimmed, the roll's clock as a bar on the approach, the word over a lane after a strike or a
   spare, the pins drawn as pins seen from above (white with a red band, grey once they're down) and the pinsetter's
   hood over the pins waiting in it. Prediction: held still as data.hold says, and past the foul line the keys don't
   steer, as on the server. */
class BowlingClient implements ClientMode {
  constructor(private c: GameClient) {}
  private data() {
    return dataOf<BowlData>(this.c, 'bowling');
  }
  hold(id: number, tick: number) {
    const v = this.data()?.hold?.[id];
    return v !== undefined && (v < 0 || tick < v);
  }
  coast(_id: number, _x: number, y: number) {
    return isAlley(this.c.mapDef) && y < ALLEY.foulY;
  }
  /* the pins: contraption index, home and lane */
  private pinList: { i: number; x: number; y: number; a: number; k: number }[] | null = null;
  private pins() {
    if (this.pinList) return this.pinList;
    const alley = isAlley(this.c.mapDef);
    return (this.pinList = (this.c.mapDef?.contraptions ?? []).flatMap((ct, i) => (ct.kind === 'crate' ? [{ i, x: ct.x, y: ct.y, a: ct.angle ?? 0, k: alley ? laneAt(ct.x) : 0 }] : [])));
  }
  drawUnder(g: CanvasRenderingContext2D, dd: ModeDraw) {
    const d = this.data();
    const alley = isAlley(this.c.mapDef);
    const used = new Map((d?.lanes ?? []).map((l) => [l.k, l]));
    /* the pin spots */
    g.fillStyle = 'rgba(255,255,255,0.16)';
    for (const p of this.pins()) {
      g.beginPath();
      g.arc(p.x, p.y, 0.34, 0, Math.PI * 2);
      g.fill();
    }
    if (!alley) return;
    for (let k = 0; k < ALLEY.lanes; k++) {
      const x0 = k * ALLEY.stride + 1, mid = laneMid(k);
      const l = used.get(k);
      if (!dd.inView(mid, ALLEY.h / 2) && !dd.inView(x0, ALLEY.foulY) && !dd.inView(x0 + 7, ALLEY.foulY)) continue;
      this.paintLane(g, x0);
      /* the pin spots, again over the wood */
      g.fillStyle = 'rgba(120,70,30,0.22)';
      for (const p of this.pins()) if (p.k === k) {
        g.beginPath();
        g.arc(p.x, p.y, 0.3, 0, Math.PI * 2);
        g.fill();
      }
      /* the foul line, and the aiming arrows a third of the way up the lane */
      g.strokeStyle = 'rgba(255,82,82,0.85)';
      g.lineWidth = 0.1;
      g.beginPath();
      g.moveTo(x0, ALLEY.foulY);
      g.lineTo(x0 + 7, ALLEY.foulY);
      g.stroke();
      g.fillStyle = 'rgba(90,45,20,0.55)';
      for (let j = -2; j <= 2; j++) {
        const ax = mid + j * 0.9, ay = ALLEY.foulY - 3.4 + Math.abs(j) * 0.5;
        g.beginPath();
        g.moveTo(ax, ay - 0.32);
        g.lineTo(ax + 0.17, ay + 0.2);
        g.lineTo(ax - 0.17, ay + 0.2);
        g.closePath();
        g.fill();
      }
      /* the start spot */
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = 0.06;
      g.beginPath();
      g.arc(mid, ALLEY.startY, 0.55, 0, Math.PI * 2);
      g.stroke();
      /* the roll's clock: a bar along the approach's bottom that runs down */
      if (l && l.ph === 'aim') {
        const left = Math.max(0, Math.min(1, (l.end - dd.renderTick) / BOWL.roll));
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.fillRect(x0 + 0.4, ALLEY.h - 1.32, 6.2, 0.22);
        g.fillStyle = left < 0.3 ? '#ff6b5a' : '#ffd65a';
        g.fillRect(x0 + 0.4, ALLEY.h - 1.32, 6.2 * left, 0.22);
      }
      /* a lane nobody bowls on: dimmed */
      if (!l) {
        g.fillStyle = 'rgba(8,10,16,0.55)';
        g.fillRect(x0, 0, 7, ALLEY.h);
      }
    }
  }
  /* a lane as an alley's: maple boards up the lane (the ice under it is what makes it slick), darker boards on the
     approach with its dots, the gutters as dark channels, the pit dark */
  private paintLane(g: CanvasRenderingContext2D, x0: number) {
    const { foulY, pitY, setterY, h } = ALLEY;
    g.fillStyle = '#12151d';
    g.fillRect(x0, setterY + 1, 7, pitY - setterY - 1);
    const lane = g.createLinearGradient(0, pitY, 0, foulY);
    lane.addColorStop(0, '#c99a62');
    lane.addColorStop(0.55, '#e0bb85');
    lane.addColorStop(1, '#d6ab70');
    g.fillStyle = lane;
    g.fillRect(x0 + 1, pitY, 5, foulY - pitY);
    g.fillStyle = '#b07d48';
    g.fillRect(x0, foulY, 7, h - 1 - foulY);
    /* the boards */
    g.strokeStyle = 'rgba(110,62,25,0.18)';
    g.lineWidth = 0.03;
    g.beginPath();
    for (let i = 1; i < 10; i++) {
      g.moveTo(x0 + 1 + i * 0.5, pitY);
      g.lineTo(x0 + 1 + i * 0.5, foulY);
    }
    for (let i = 1; i < 14; i++) {
      g.moveTo(x0 + i * 0.5, foulY);
      g.lineTo(x0 + i * 0.5, h - 1);
    }
    g.stroke();
    /* a sheen down the middle (the oil) */
    const sheen = g.createLinearGradient(x0 + 1, 0, x0 + 6, 0);
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.12)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sheen;
    g.fillRect(x0 + 1, pitY, 5, foulY - pitY);
    /* the gutters */
    for (const gx of [x0, x0 + 6]) {
      const gr = g.createLinearGradient(gx, 0, gx + 1, 0);
      gr.addColorStop(0, '#1c212c');
      gr.addColorStop(0.5, '#3a4252');
      gr.addColorStop(1, '#1c212c');
      g.fillStyle = gr;
      g.fillRect(gx + 0.08, pitY, 0.84, foulY - pitY);
    }
    /* the approach dots */
    g.fillStyle = 'rgba(70,35,12,0.5)';
    for (const y of [foulY + 1.6, ALLEY.startY + 1]) for (let j = -2; j <= 2; j++) {
      g.beginPath();
      g.arc(x0 + 3.5 + j * 1.1, y, 0.08, 0, Math.PI * 2);
      g.fill();
    }
  }
  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const poses = this.c.ctView() ?? [];
    const alley = isAlley(this.c.mapDef);
    for (const pin of this.pins()) {
      const p = poses[pin.i];
      if (!p || !d.inView(p.x, p.y)) continue;
      /* (waiting in the pinsetter: under its hood) */
      if (alley && p.y < ALLEY.setterY + 0.2) continue;
      let da = Math.abs(((p.a - pin.a) * Math.PI) / 180) % (Math.PI / 2);
      da = Math.min(da, Math.PI / 2 - da);
      const dn = Math.hypot(p.x - pin.x, p.y - pin.y) >= BOWL.moved || da >= BOWL.turned;
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.beginPath();
      g.arc(p.x + 0.05, p.y + 0.08, 0.4, 0, Math.PI * 2);
      g.fill();
      const gr = g.createRadialGradient(p.x - 0.13, p.y - 0.15, 0.05, p.x, p.y, 0.4);
      gr.addColorStop(0, dn ? '#b9b6b0' : '#ffffff');
      gr.addColorStop(1, dn ? '#8d8a85' : '#d8d4cc');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(p.x, p.y, 0.4, 0, Math.PI * 2);
      g.fill();
      /* (standing: the red neck stripes and the head on top) */
      if (!dn) {
        g.strokeStyle = '#d33a3a';
        g.lineWidth = 0.06;
        g.beginPath();
        g.arc(p.x, p.y, 0.25, 0, Math.PI * 2);
        g.stroke();
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.arc(p.x - 0.03, p.y - 0.04, 0.15, 0, Math.PI * 2);
        g.fill();
      }
      g.strokeStyle = 'rgba(60,50,40,0.6)';
      g.lineWidth = 0.035;
      g.beginPath();
      g.arc(p.x, p.y, 0.4, 0, Math.PI * 2);
      g.stroke();
    }
    if (!alley) return;
    const bd = this.data();
    const used = new Map((bd?.lanes ?? []).map((l) => [l.k, l]));
    for (let k = 0; k < ALLEY.lanes; k++) {
      const x0 = k * ALLEY.stride + 1, mid = laneMid(k);
      /* the pinsetter's hood: a dark housing with a lit slot and the lane's number */
      const gr = g.createLinearGradient(0, 0.6, 0, ALLEY.setterY + 1);
      gr.addColorStop(0, '#1d2230');
      gr.addColorStop(1, '#2c3346');
      g.fillStyle = gr;
      g.fillRect(x0, 0.6, 7, ALLEY.setterY + 0.4);
      g.fillStyle = used.has(k) ? 'rgba(255,214,90,0.8)' : 'rgba(255,255,255,0.12)';
      g.fillRect(x0 + 0.6, ALLEY.setterY + 0.65, 5.8, 0.12);
      g.fillStyle = used.has(k) ? '#ffd65a' : 'rgba(255,255,255,0.3)';
      g.font = '800 1.1px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(k + 1), mid, 1.75);
      const l = used.get(k);
      if (!l) continue;
      /* whose lane: the bowler up, on the hood under the number */
      const up = this.c.players.get(l.ids[l.up]);
      if (up && l.ph !== 'done') {
        g.font = '700 0.42px system-ui, sans-serif';
        g.fillStyle = l.ids[l.up] === this.c.you ? '#ffd65a' : 'rgba(255,255,255,0.8)';
        g.fillText(up.name.slice(0, 16), mid, 2.95);
      }
      /* the word over the pins after a strike or a spare */
      if (l.msg && d.renderTick < l.msg[1]) {
        const age = 1 - (l.msg[1] - d.renderTick) / (2 * 60);
        const big = l.msg[0] === 'Strike' || l.msg[0] === 'Spare';
        g.save();
        g.globalAlpha = Math.max(0, Math.min(1, (1 - age) * 2));
        g.font = `900 ${big ? 1.35 : 0.9}px system-ui, sans-serif`;
        g.lineWidth = 0.18;
        g.strokeStyle = 'rgba(10,12,20,0.85)';
        g.fillStyle = l.msg[0] === 'Strike' ? '#ffd65a' : l.msg[0] === 'Spare' ? '#7fe0ff' : '#e6e9f0';
        const y = 13.4 - age * 0.8;
        g.strokeText(l.msg[0], mid, y);
        g.fillText(l.msg[0], mid, y);
        g.restore();
      }
    }
  }
}

export const D_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  hockey: (c) => new HoldClient(c, 'hockey'),
  curling: (c) => new CurlingClient(c),
  bowling: (c) => new BowlingClient(c),
  cannons: (c) => new HoldClient(c, 'cannons'),
};
