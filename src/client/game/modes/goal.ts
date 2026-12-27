/* Reach the goal in the browser (shared/goal.ts): the goal pads and the coins on the floor. Your coins are your own:
 the ones you've taken show as a faint ring (a spectator sees the ball they follow's). The HUD is goalHud.tsx. */
import type { MapDef } from '../../../shared/map';
import { goalBoxes, goalCoins, type GoalBox, type GoalRun, type GoalState } from '../../../shared/goal';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from './index';
import { drawCoin, drawGoalBox } from './goalArt';

export class GoalClient implements ClientMode {
  readonly boxes: GoalBox[];
  readonly coins: { x: number; y: number }[];

  constructor(private c: GameClient, def: MapDef) {
    this.boxes = goalBoxes(def);
    this.coins = goalCoins(def).map((m) => ({ x: m.x, y: m.y }));
  }

  get st(): GoalState | undefined {
    const m = this.c.state.mode;
    return m?.k === 'goal' ? m : undefined;
  }
  runOf(id: number): GoalRun | undefined {
    return this.st?.runs.find((r) => r.id === id);
  }

  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const t = d.reduce ? 0 : d.now;
    const mine = this.runOf(d.you);
    for (const b of this.boxes) {
      if (!(d.inView(b.x0, b.y0) || d.inView(b.x1, b.y1) || d.inView(b.x0, b.y1) || d.inView(b.x1, b.y0) || d.inView((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2))) continue;
      drawGoalBox(g, b, t, !!mine?.n);
    }
    if (d.floor) return;
    const got = new Set(mine?.c ?? []);
    this.coins.forEach((q, i) => {
      if (d.inView(q.x, q.y)) drawCoin(g, q.x, q.y, t, got.has(i));
    });
  }
}
