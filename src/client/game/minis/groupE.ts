/* Mini-games, group E, in the browser (shared/minis/groupE.ts): Dodgeball. The balls come in the game state when
   something happens; a throw's flight is worked out from the throw on every frame (shared/minis/dodge.ts), so it flies
   exactly where the server's does. Your own throw shows the moment you click, until the server's state has it. Balls
   change nobody's movement, so prediction needs nothing extra. */
import { KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, TEAM_SPEC, TICK_RATE } from '../../../shared/constants';
import { unit } from '../../../shared/simData/eggball';
import { DODGE, dodgeAt, dodgeReach, dodgeStart, type DodgeBall, type DodgeData } from '../../../shared/minis/dodge';
import type { RayWorldLike as World } from '../../../shared/simData/bodyLike';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from '../modes';
import { teamColor } from '../render';
import { sfx } from '../sound';

const dataOf = (c: GameClient) => {
  const m = c.state.mode;
  return m?.k === 'mini' && m.id === 'dodge' ? (m.data as DodgeData | undefined) : undefined;
};

/* a dodgeball: a red rubber ball with a seam, seen from above */
function drawBall(g: CanvasRenderingContext2D, x: number, y: number, r: number, spin = 0) {
  const body = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  body.addColorStop(0, '#ff9a8a');
  body.addColorStop(0.55, '#e8432f');
  body.addColorStop(1, '#8e1d12');
  g.fillStyle = body;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(60,10,5,0.75)';
  g.lineWidth = 0.035;
  g.stroke();
  g.strokeStyle = 'rgba(255,230,220,0.6)';
  g.lineWidth = 0.03;
  g.beginPath();
  g.ellipse(x, y, r * 0.85, r * 0.35, spin, 0, Math.PI * 2);
  g.stroke();
}

class DodgeClient implements ClientMode {
  /* your throw, shown before the server's state has it */
  private mine: { at: number; tick: number; x: number; y: number; dx: number; dy: number; max: number } | null = null;
  constructor(private c: GameClient) {}

  private get world(): World | null {
    return (this.c as unknown as { world: World | null }).world;
  }
  private myBall() {
    return dataOf(this.c)?.balls.find((b) => b.s === 1 && b.h === this.c.you);
  }
  /* your throw is shown until the server's state has it (a ball of the server's in flight from you, thrown about then) */
  private settle() {
    const data = dataOf(this.c);
    if (!this.mine || !data) return;
    const theirs = data.balls.some((b) => (b.s === 2 && b.t === this.c.you && b.at >= this.mine!.tick - 30));
    if (theirs || performance.now() - this.mine.at > Math.max(this.c.ping, 40) + 450) this.mine = null;
  }
  private live() {
    return (this.c.state.phase === 'playing' || this.c.state.phase === 'overtime') && this.c.me?.team !== TEAM_SPEC;
  }

  private throwTo(d: [number, number]) {
    const me = this.c.simBalls().find((b) => b.id === this.c.you);
    const w = this.world;
    if (!me?.alive || !w) return false;
    const [x, y] = dodgeStart(w, me.x, me.y, d[0], d[1]);
    const max = dodgeReach(w, x, y, d[0], d[1]);
    const seq = this.c.eggThrew();
    this.c.send({ t: 'throw', x: d[0], y: d[1], seq });
    this.mine = { at: performance.now(), tick: this.c.serverTickNow(performance.now()), x, y, dx: d[0], dy: d[1], max };
    if (typeof AudioContext !== 'undefined') sfx.launch();
    return true;
  }

  click(at: { x: number; y: number }) {
    this.settle();
    if (!this.live() || !this.myBall() || this.mine) return false;
    const me = this.c.simBalls().find((b) => b.id === this.c.you);
    if (!me) return false;
    const d = unit(at.x - me.x, at.y - me.y);
    return !!d && this.throwTo(d);
  }

  /* the action key: along the keys you hold, else the way you're rolling, else toward the other side */
  action(keys: number) {
    this.settle();
    if (!this.live() || !this.myBall() || this.mine) return false;
    const kx = (keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0), ky = (keys & KEY_DOWN ? 1 : 0) - (keys & KEY_UP ? 1 : 0);
    const sb = this.c.simBalls().find((b) => b.id === this.c.you);
    const mid = (this.c.map?.w ?? 0) / 2;
    const d = unit(kx, ky) ?? (sb ? unit(mid - sb.x, 0) : null);
    return !!d && this.throwTo(d);
  }

  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const data = dataOf(this.c);
    if (!data) return;
    const now = performance.now();
    this.settle();
    this.lives(g, d, data);
    for (const b of data.balls) {
      if (b.s === 1) {
        /* held: by its holder's side (yours hidden the moment you throw) */
        const h = d.balls.find((x) => x.id === b.h && x.flags & 1);
        if (!h || (b.h === this.c.you && this.mine)) continue;
        g.strokeStyle = 'rgba(255,255,255,0.35)';
        g.lineWidth = 0.05;
        g.beginPath();
        g.arc(h.x, h.y, 0.6, 0, Math.PI * 2);
        g.stroke();
        drawBall(g, h.x + 0.36, h.y - 0.36, DODGE.radius * 0.85);
        continue;
      }
      if (b.s === 2) {
        const at = dodgeAt(b, d.renderTick);
        this.flying(g, at.x, at.y, b.dx ?? 0, b.dy ?? 0, b.team ?? 0, at.done);
        continue;
      }
      /* free on the floor: a shadow, a soft glow while it can be picked up */
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.beginPath();
      g.ellipse(b.x + 0.05, b.y + 0.12, DODGE.radius * 1.05, DODGE.radius * 0.7, 0, 0, Math.PI * 2);
      g.fill();
      drawBall(g, b.x, b.y, DODGE.radius, b.x * 3);
    }
    if (this.mine) {
      const fake: DodgeBall = { s: 2, x: this.mine.x, y: this.mine.y, at: 0, dx: this.mine.dx, dy: this.mine.dy, max: this.mine.max };
      const at = dodgeAt(fake, Math.round(((now - this.mine.at) / 1000) * TICK_RATE));
      this.flying(g, at.x, at.y, this.mine.dx, this.mine.dy, this.c.me?.team ?? 0, at.done);
    }
  }

  /* lives: a pip for each under every ball still in (the last one pulses), and a flickering ring while a hit's shield
     lasts */
  private lives(g: CanvasRenderingContext2D, d: ModeDraw, data: DodgeData) {
    const n = DODGE.lives, r = 0.08, gap = 0.24;
    for (const b of d.balls) {
      if (!(b.flags & 1) || !d.inView(b.x, b.y)) continue;
      const info = d.players.get(b.id);
      if (!info || info.team === TEAM_SPEC) continue;
      const left = data.hp?.[b.id] ?? n;
      if ((data.safe?.[b.id] ?? 0) > d.renderTick) {
        g.strokeStyle = `rgba(255,255,255,${d.reduce ? 0.5 : 0.35 + 0.3 * Math.sin(d.now / 60)})`;
        g.lineWidth = 0.06;
        g.beginPath();
        g.arc(b.x, b.y, 0.64, 0, Math.PI * 2);
        g.stroke();
      }
      const y = b.y + 0.475 + 0.24, x0 = b.x - ((n - 1) * gap) / 2;
      for (let i = 0; i < n; i++) {
        const x = x0 + i * gap, on = i < left;
        g.fillStyle = 'rgba(10,12,20,0.7)';
        g.beginPath();
        g.arc(x, y, r + 0.03, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = on ? (left === 1 && !d.reduce ? `rgba(255,96,80,${0.7 + 0.3 * Math.sin(d.now / 90)})` : left === 1 ? '#ff6050' : '#7cf0a0') : 'rgba(255,255,255,0.15)';
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  /* a ball in the air: a streak behind it in the thrower's color */
  private flying(g: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number, team: number, done: boolean) {
    if (!done) {
      const len = 1.4;
      const gr = g.createLinearGradient(x, y, x - dx * len, y - dy * len);
      const col = teamColor(team);
      gr.addColorStop(0, col);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.strokeStyle = gr;
      g.globalAlpha = 0.55;
      g.lineWidth = DODGE.radius * 1.6;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - dx * len, y - dy * len);
      g.stroke();
      g.globalAlpha = 1;
    }
    drawBall(g, x, y, DODGE.radius, performance.now() / 80);
  }
}

export const E_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  dodge: (c) => new DodgeClient(c),
};
