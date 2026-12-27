/* Dungeon and Boss fight in the browser (shared/minis/dungeon.ts): the foes' art (the renderer leaves their balls to
   us: ownsBall), their size and speed for prediction (syncBody, speedScale: charges run from their state's ticks),
   your strike's swing the moment you press Space (the dash itself is the Dash powerup's, predicted as ever), your
   stomp's bounce in the side-view arena (the server's own rule, stompOn), your bolts shown at once, and everything the
   run sends: shots, waves, rocks, lava, loot, telegraphs, health bars and damage numbers (from health changes). */
/* (the world for shotReach alone: a ray cast, which the page's records carry, rec.ts recRay) */
import type { BodyLike as Body, RayWorldLike as World } from '../../../shared/simData/bodyLike';
import { Vec2 } from '../../../shared/simData/geom';
import { KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, POWER, TEAM_SPEC, TICK_RATE } from '../../../shared/constants';
import { floorOfBody, inCannon, powerOf, radiusOf } from '../../../shared/simData/ballState';
import { flying, type Air } from '../../../shared/air';
import { trapsOf } from '../../../shared/traps';
import { unit } from '../../../shared/simData/eggball';
import {
  DG, FOES, FS_CHARGE, FS_STUN, FS_WIND, fitFoe, foeSpeed, hazardAt, hazardKnock, heroSpeed, isFoeId, lavaTop, rockAt, shotAt, shotReach, stompOn, striking, waveAt,
  type DgFoe, type DungeonData,
} from '../../../shared/minis/dungeon';
import type { GameClient } from '../client';
import { dungeonData } from './dungeonData';
export { dungeonData };
import type { ClientMode, ModeDraw } from '../modes';
import { sfx } from '../sound';

type Fx = { k: 'num' | 'burst' | 'swing' | 'spark' | 'text'; x: number; y: number; at: number; text?: string; col?: string; r?: number };
/* your strike as prediction has it this frame: the rest left (1 just struck, 0 ready) and whether it's hitting now;
   null while your ball is down (the HUD's Strike chip) */
export function strikeState(c: GameClient): { cd: number; on: boolean } | null {
  const b = (c as unknown as { balls: Map<number, { body: Body }> }).balls.get(c.you);
  if (!b || !b.body.isActive()) return null;
  const cd = powerOf(b.body).dashCd;
  return { cd: Math.max(0, Math.min(1, cd / POWER.dashCooldown)), on: striking(cd) };
}
const live = (c: GameClient) => (c.state.phase === 'playing' || c.state.phase === 'overtime') && c.me?.team !== TEAM_SPEC;
const audio = () => typeof AudioContext !== 'undefined';

class DungeonClient implements ClientMode {
  /* spikes and saws push balls off them (the room's own rule, shared hazardAt and hazardKnock) instead of popping */
  readonly ownHazards = true;
  private prev: DungeonData | undefined;
  private fx: Fx[] = [];
  private hitAt = new Map<number, number>();
  private pos = new Map<number, { x: number; y: number }>();
  private lastCd = 0;
  private struck = new Set<number>();
  /* your bolt, shown until the server's state has it */
  private mine: { at: number; tick: number; x: number; y: number; dx: number; dy: number; max: number } | null = null;
  private boltReady = 0;
  constructor(private c: GameClient) {}

  private get world(): World | null {
    return (this.c as unknown as { world: World | null }).world;
  }
  private get balls() {
    return (this.c as unknown as { balls: Map<number, { body: Body; pvy: number; air: Air }> }).balls;
  }
  private ball(id: number) {
    return this.balls.get(id);
  }
  private data() {
    return dungeonData(this.c);
  }
  private foe(id: number): DgFoe | undefined {
    return this.data()?.foes.find((f) => f.id === id);
  }

  /* ---------- prediction ---------- */

  ownsBall(id: number) {
    return isFoeId(id);
  }
  syncBody(id: number, body: Body) {
    if (!isFoeId(id)) return false;
    const f = this.foe(id);
    if (f) fitFoe(body, f.k);
    return true;
  }
  speedScale(id: number, tick: number) {
    const d = this.data();
    if (!d) return undefined;
    if (isFoeId(id)) {
      const f = d.foes.find((o) => o.id === id);
      return f ? foeSpeed(f, tick) : undefined;
    }
    return heroSpeed(d.heroes[id]);
  }
  afterStep(_seq: number, tick: number, replay: boolean) {
    const me = this.ball(this.c.you);
    if (!me || !me.body.isActive()) {
      if (live(this.c)) this.hazards(tick);
      return;
    }
    const pw = powerOf(me.body);
    const q = me.body.getPosition();
    /* your strike: the swing shows the tick you press (the dash is predicted exactly) */
    if (!replay) {
      if (pw.dashCd > this.lastCd) {
        this.struck.clear();
        this.fx.push({ k: 'swing', x: q.x, y: q.y, at: performance.now() });
        if (audio()) sfx.launch();
      }
      this.lastCd = pw.dashCd;
      if (striking(pw.dashCd)) {
        for (const f of this.data()?.foes ?? []) {
          const b = this.ball(f.id);
          if (!b || this.struck.has(f.id)) continue;
          const fq = b.body.getPosition();
          if (Math.hypot(fq.x - q.x, fq.y - q.y) > 0.475 + FOES[f.k].r + DG.strike.reach) continue;
          this.struck.add(f.id);
          const tough = f.k === 'stoneback' && f.s !== FS_STUN;
          this.fx.push({ k: 'spark', x: (q.x + fq.x) / 2, y: (q.y + fq.y) / 2, at: performance.now(), col: tough ? '#9aa4b4' : '#fff3b0' });
        }
      }
    }
    if (!live(this.c)) return;
    /* the side-view arena: a stomp bounces you, as the server does */
    if (this.c.map?.gravity) for (const f of this.data()?.foes ?? []) {
      const b = this.ball(f.id);
      if (!b || !b.body.isActive()) continue;
      const fq = b.body.getPosition();
      if (!stompOn(q.x, q.y, me.pvy, 0.475, fq.x, fq.y, FOES[f.k].r)) continue;
      const v = me.body.getLinearVelocity();
      me.body.setLinearVelocity(Vec2(v.x, -DG.stompUp));
      if (!replay) this.fx.push({ k: 'spark', x: q.x, y: q.y + 0.45, at: performance.now(), col: '#ffe08a', r: 1.4 });
      break;
    }
    this.hazards(tick);
  }

  /* spikes and saws push every ball off them, after the stomps, as the room does (the damage is the server's) */
  private hazards(tick: number) {
    const map = this.c.map;
    if (!map) return;
    const ix = trapsOf(map);
    for (const [id, b] of this.balls) {
      if (isFoeId(id) || !b.body.isActive() || flying(b.air) || inCannon(b.body)) continue;
      const q = b.body.getPosition();
      const hz = hazardAt(map, ix, tick, this.c.trapSt, q.x, q.y, radiusOf(b.body), floorOfBody(b.body));
      if (!hz) continue;
      const v = b.body.getLinearVelocity();
      const [vx, vy] = hazardKnock(v.x, v.y, q.x, q.y, hz.x, hz.y);
      b.body.setLinearVelocity(Vec2(vx, vy));
    }
  }

  /* ---------- bolts: F or a click ---------- */

  private bolt(d: [number, number]) {
    const me = this.c.simBalls().find((b) => b.id === this.c.you);
    const w = this.world;
    const now = performance.now();
    if (!me?.alive || !w || !live(this.c) || now < this.boltReady) return false;
    this.boltReady = now + (DG.bolt.rest / TICK_RATE) * 1000;
    const off = Math.min(me.r + 0.25, shotReach(w, me.x, me.y, d[0], d[1], DG.bolt.radius, 2));
    const x = me.x + d[0] * off, y = me.y + d[1] * off;
    const seq = this.c.eggThrew();
    this.c.send({ t: 'throw', x: d[0], y: d[1], seq });
    this.mine = { at: now, tick: this.c.serverTickNow(now), x, y, dx: d[0], dy: d[1], max: shotReach(w, x, y, d[0], d[1], DG.bolt.radius) };
    if (audio()) sfx.launch();
    return true;
  }
  click(at: { x: number; y: number }) {
    const me = this.c.simBalls().find((b) => b.id === this.c.you);
    if (!me) return false;
    const d = unit(at.x - me.x, at.y - me.y);
    return !!d && this.bolt(d);
  }
  action(keys: number) {
    const kx = (keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0), ky = (keys & KEY_DOWN ? 1 : 0) - (keys & KEY_UP ? 1 : 0);
    const me = this.c.simBalls().find((b) => b.id === this.c.you);
    if (!me) return false;
    const d = unit(kx, ky) ?? unit(me.vx, me.vy) ?? [1, 0];
    return this.bolt(d);
  }

  /* ---------- what changed: numbers, flashes, bursts ---------- */

  private diff(d: DungeonData) {
    const p = this.prev;
    this.prev = d;
    if (!p || p === d) return;
    const now = performance.now();
    for (const f of d.foes) {
      const o = p.foes.find((x) => x.id === f.id);
      const at = this.pos.get(f.id);
      if (o && f.hp < o.hp && at) {
        this.fx.push({ k: 'num', x: at.x + (Math.random() - 0.5) * 0.4, y: at.y - FOES[f.k].r, at: now, text: String(o.hp - f.hp), col: f.s === FS_STUN ? '#ffd23f' : '#ffffff' });
        this.hitAt.set(f.id, now);
      }
    }
    for (const o of p.foes) {
      if (d.foes.some((f) => f.id === o.id)) continue;
      const at = this.pos.get(o.id);
      if (at) this.fx.push({ k: 'burst', x: at.x, y: at.y, at: now, r: FOES[o.k].r, col: FOE_COL[o.k] });
      if (at && o.hp > 0) this.fx.push({ k: 'num', x: at.x, y: at.y - FOES[o.k].r, at: now, text: String(o.hp), col: '#ffffff' });
    }
    for (const [ids, h] of Object.entries(d.heroes)) {
      const id = Number(ids), o = p.heroes[id], at = this.pos.get(id);
      if (!o || !at) continue;
      if (h.hp < o.hp && h.hp > 0) this.fx.push({ k: 'num', x: at.x, y: at.y - 0.6, at: now, text: `-${o.hp - h.hp}`, col: '#ff5d5d' });
      else if (h.hp > o.hp && o.hp > 0 && h.lv === o.lv) this.fx.push({ k: 'num', x: at.x, y: at.y - 0.6, at: now, text: `+${h.hp - o.hp}`, col: '#6dff8a' });
      if (h.lv > o.lv) this.fx.push({ k: 'text', x: at.x, y: at.y - 0.9, at: now, text: `Level ${h.lv}`, col: '#8fe3ff' });
      if (id === this.c.you && h.g > o.g) {
        this.fx.push({ k: 'num', x: at.x + 0.5, y: at.y - 0.3, at: now, text: `+${h.g - o.g}`, col: '#ffd23f' });
        if (audio()) sfx.grab();
      }
      if (id === this.c.you && (h.dmg > o.dmg && h.lv === o.lv || h.spd > o.spd || h.sh > o.sh) && audio()) sfx.powerup();
    }
  }

  /* ---------- drawing ---------- */

  drawUnder(g: CanvasRenderingContext2D, d: ModeDraw) {
    const data = this.data();
    if (!data) return;
    const t = d.renderTick, now = d.now;
    /* lava */
    if (data.lava && this.c.map) {
      const top = lavaTop(data.lava, t);
      const w = this.c.map.w, h = this.c.map.h;
      if (top < h) {
        const gr = g.createLinearGradient(0, top, 0, top + 2);
        gr.addColorStop(0, '#ffb347');
        gr.addColorStop(0.25, '#ff5a1f');
        gr.addColorStop(1, '#8a1a05');
        g.fillStyle = gr;
        g.beginPath();
        g.moveTo(0, h);
        for (let x = 0; x <= w; x += 0.5) g.lineTo(x, top + Math.sin(x * 1.3 + now / 400) * 0.08);
        g.lineTo(w, h);
        g.closePath();
        g.fill();
        g.fillStyle = 'rgba(255,230,140,0.55)';
        for (let i = 0; i < 14; i++) {
          const x = ((i * 3.7 + now / 900) % w), k = ((now / 700 + i * 0.37) % 1);
          g.beginPath();
          g.arc(x, top + 0.3 - k * 0.5, 0.08 * (1 - k), 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    /* loot, bobbing */
    for (const l of data.loot) {
      if (!d.inView(l.x, l.y)) continue;
      const bob = Math.sin(now / 260 + l.n) * 0.06;
      const fade = t - l.at > DG.loot.life - 4 * TICK_RATE ? 0.5 + 0.5 * Math.sin(now / 80) : 1;
      g.globalAlpha = fade;
      drawLoot(g, l.k, l.x, l.y + bob, now, l.v);
      g.globalAlpha = 1;
    }
    /* telegraphs */
    for (const f of data.foes) {
      const b = d.balls.find((x) => x.id === f.id);
      if (!b) continue;
      const k = f.s === FS_WIND ? Math.min(1, (t - f.s0) / Math.max(1, f.su - f.s0)) : 0;
      if (f.s === FS_WIND && f.dx !== undefined && (f.k === 'brute' || f.a === 'charge')) {
        /* a charge's lane, filling in as it winds up */
        const len = f.k === 'stoneback' ? 40 : 9, wdt = FOES[f.k].r * 2;
        const ex = b.x + f.dx * len, ey = b.y + (f.dy ?? 0) * len;
        g.save();
        g.lineCap = 'round';
        g.strokeStyle = `rgba(255,70,50,${0.12 + 0.18 * k})`;
        g.lineWidth = wdt;
        g.beginPath();
        g.moveTo(b.x, b.y);
        g.lineTo(ex, ey);
        g.stroke();
        g.strokeStyle = `rgba(255,120,90,${0.5 + 0.4 * k})`;
        g.lineWidth = 0.06;
        g.setLineDash([0.3, 0.2]);
        g.lineDashOffset = -now / 60;
        g.stroke();
        g.restore();
      }
      if (f.s === FS_WIND && f.a === 'wave') ring(g, b.x, b.y, 1.5 + k * 3, `rgba(255,90,90,${0.3 + 0.4 * k})`, 0.08);
      if (f.s === FS_WIND && f.a === 'slam') {
        /* dust rising each side: a wave is coming along the floor */
        g.fillStyle = `rgba(255,180,90,${0.25 + 0.4 * k})`;
        const fy = b.y + FOES[f.k].r;
        for (const s of [-1, 1]) for (let i = 1; i <= 4; i++) {
          g.beginPath();
          g.moveTo(b.x + s * (FOES[f.k].r + i * 0.9), fy);
          g.lineTo(b.x + s * (FOES[f.k].r + i * 0.9 - 0.3), fy - 0.35 * k);
          g.lineTo(b.x + s * (FOES[f.k].r + i * 0.9 + 0.3), fy - 0.35 * k);
          g.fill();
        }
      }
    }
    /* falling rocks' warnings: where they land */
    for (const r of data.rocks) {
      if (t >= r.at) continue;
      const k = 1 - (r.at - t) / (1.1 * TICK_RATE);
      g.fillStyle = `rgba(0,0,0,${0.15 + 0.3 * k})`;
      g.beginPath();
      g.ellipse(r.x, r.y1 + 0.38, 0.35 + 0.25 * k, 0.12, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = `rgba(255,80,60,${0.3 + 0.5 * k})`;
      g.lineWidth = 0.05;
      g.setLineDash([0.2, 0.25]);
      g.beginPath();
      g.moveTo(r.x, r.y0);
      g.lineTo(r.x, r.y1);
      g.stroke();
      g.setLineDash([]);
    }
  }

  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const data = this.data();
    for (const b of d.balls) this.pos.set(b.id, { x: b.x, y: b.y });
    if (!data) return;
    this.diff(data);
    const t = d.renderTick, now = d.now;
    /* the foes */
    for (const f of data.foes) {
      const b = d.balls.find((x) => x.id === f.id);
      if (!b || !d.inView(b.x, b.y)) continue;
      const hit = now - (this.hitAt.get(f.id) ?? -1e9);
      drawFoe(g, f, b.x, b.y, b.vx, b.vy, t, now, hit < 110, d);
      if (!FOES[f.k].boss && f.hp < f.mx) bar(g, b.x, b.y - FOES[f.k].r - 0.28, FOES[f.k].r * 2, f.hp / f.mx, '#ff6b5b');
    }
    /* shots */
    for (const s of data.shots) {
      const at = shotAt(s, t);
      if (at.done || !d.inView(at.x, at.y)) continue;
      if (s.by) drawBolt(g, at.x, at.y, s.dx, s.dy);
      else drawSpit(g, at.x, at.y, now);
    }
    if (this.mine) {
      const theirs = data.shots.some((s) => s.by === this.c.you && s.at >= this.mine!.tick - 30);
      if (theirs || now - this.mine.at > Math.max(this.c.ping, 40) + 450) this.mine = null;
      else {
        const n = Math.round(((now - this.mine.at) / 1000) * TICK_RATE);
        const at = shotAt({ n: 0, x: this.mine.x, y: this.mine.y, dx: this.mine.dx, dy: this.mine.dy, at: 0, sp: DG.bolt.speed, max: this.mine.max, by: this.c.you }, n);
        if (!at.done) drawBolt(g, at.x, at.y, this.mine.dx, this.mine.dy);
      }
    }
    /* shock waves */
    for (const w of data.waves) {
      const { d: dist } = waveAt(w, t);
      if (w.dir) {
        const x = w.x + w.dir * dist;
        const gr = g.createLinearGradient(x, w.y - 1, x, w.y);
        gr.addColorStop(0, 'rgba(255,200,120,0)');
        gr.addColorStop(1, 'rgba(255,150,60,0.9)');
        g.fillStyle = gr;
        g.beginPath();
        g.moveTo(x - w.dir * 1.2, w.y);
        g.quadraticCurveTo(x - w.dir * 0.2, w.y - 1.1, x + w.dir * 0.35, w.y);
        g.closePath();
        g.fill();
      } else {
        ring(g, w.x, w.y, dist, 'rgba(255,120,80,0.85)', 0.22);
        ring(g, w.x, w.y, Math.max(0, dist - 0.3), 'rgba(255,220,160,0.4)', 0.08);
      }
    }
    /* rocks */
    for (const r of data.rocks) {
      const at = rockAt(r, t);
      if (!at.falling) continue;
      drawRock(g, r.x, at.y, r.n);
    }
    /* players: health bars, shields */
    for (const [ids, h] of Object.entries(data.heroes)) {
      const id = Number(ids);
      const b = d.balls.find((x) => x.id === id && x.flags & 1);
      if (!b || !d.inView(b.x, b.y)) continue;
      if (h.sh > 0) {
        g.fillStyle = 'rgba(120,200,255,0.16)';
        g.beginPath();
        g.arc(b.x, b.y, 0.72, 0, Math.PI * 2);
        g.fill();
        ring(g, b.x, b.y, 0.72, `rgba(150,220,255,${0.5 + 0.2 * Math.sin(now / 150)})`, 0.05);
      }
      if (t < h.inv && Math.floor(now / 90) % 2 === 0) ring(g, b.x, b.y, 0.55, 'rgba(255,255,255,0.5)', 0.04);
      bar(g, b.x, b.y + 0.72, 1.1, h.hp / h.mx, h.hp / h.mx > 0.5 ? '#5ee07a' : h.hp / h.mx > 0.25 ? '#ffc43d' : '#ff5d5d', id === d.you);
    }
    /* effects */
    this.fx = this.fx.filter((e) => now - e.at < (e.k === 'num' || e.k === 'text' ? 900 : 420));
    for (const e of this.fx) {
      const a = now - e.at;
      if (e.k === 'num' || e.k === 'text') {
        const k = a / 900;
        g.globalAlpha = 1 - k * k;
        g.font = `800 ${e.k === 'text' ? 0.42 : 0.5}px system-ui, sans-serif`;
        g.textAlign = 'center';
        g.lineWidth = 0.09;
        g.strokeStyle = 'rgba(0,0,0,0.7)';
        const y = e.y - 0.3 - k * 0.9;
        g.strokeText(e.text ?? '', e.x, y);
        g.fillStyle = e.col ?? '#fff';
        g.fillText(e.text ?? '', e.x, y);
        g.globalAlpha = 1;
      } else if (e.k === 'swing') {
        /* your strike: a bright ring snapping out */
        const k = a / 420;
        const me = d.balls.find((x) => x.id === d.you);
        const x = me?.x ?? e.x, y = me?.y ?? e.y;
        ring(g, x, y, 0.5 + k * 0.55, `rgba(255,245,190,${0.85 * (1 - k)})`, 0.12 * (1 - k) + 0.02);
        g.strokeStyle = `rgba(255,255,255,${0.6 * (1 - k)})`;
        g.lineWidth = 0.05;
        for (let i = 0; i < 6; i++) {
          const ang = i * 1.047 + k * 2;
          g.beginPath();
          g.moveTo(x + Math.cos(ang) * (0.55 + k * 0.4), y + Math.sin(ang) * (0.55 + k * 0.4));
          g.lineTo(x + Math.cos(ang) * (0.8 + k * 0.6), y + Math.sin(ang) * (0.8 + k * 0.6));
          g.stroke();
        }
      } else if (e.k === 'spark') {
        const k = a / 420, R = (e.r ?? 1) * (0.25 + k * 0.6);
        g.strokeStyle = e.col ?? '#fff';
        g.globalAlpha = 1 - k;
        g.lineWidth = 0.07;
        for (let i = 0; i < 8; i++) {
          const ang = i * 0.785 + e.x;
          g.beginPath();
          g.moveTo(e.x + Math.cos(ang) * R * 0.4, e.y + Math.sin(ang) * R * 0.4);
          g.lineTo(e.x + Math.cos(ang) * R, e.y + Math.sin(ang) * R);
          g.stroke();
        }
        g.globalAlpha = 1;
      } else if (e.k === 'burst') {
        const k = a / 420;
        g.fillStyle = e.col ?? '#fff';
        g.globalAlpha = 1 - k;
        for (let i = 0; i < 10; i++) {
          const ang = i * 0.628 + e.x * 3;
          const R = (e.r ?? 0.5) * (0.6 + k * 1.8);
          g.beginPath();
          g.arc(e.x + Math.cos(ang) * R, e.y + Math.sin(ang) * R, 0.1 * (1 - k) + 0.03, 0, Math.PI * 2);
          g.fill();
        }
        ring(g, e.x, e.y, (e.r ?? 0.5) * (1 + k), `rgba(255,255,255,${0.6 * (1 - k)})`, 0.06);
        g.globalAlpha = 1;
      }
    }
  }
}

/* ---------- art (original, procedural) ---------- */

const FOE_COL: Record<string, string> = { grub: '#7bd34a', spitter: '#b26cf0', brute: '#c4553a', nest: '#a07a4a', warden: '#5a86c8', stoneback: '#8d8f94' };

function ring(g: CanvasRenderingContext2D, x: number, y: number, r: number, col: string, w: number) {
  if (r <= 0) return;
  g.strokeStyle = col;
  g.lineWidth = w;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
}
function bar(g: CanvasRenderingContext2D, x: number, y: number, w: number, k: number, col: string, mine = false) {
  const h = mine ? 0.15 : 0.12;
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(x - w / 2 - 0.03, y - 0.03, w + 0.06, h + 0.06);
  g.fillStyle = col;
  g.fillRect(x - w / 2, y, w * Math.max(0, Math.min(1, k)), h);
}
function ball(g: CanvasRenderingContext2D, x: number, y: number, r: number, lite: string, mid: string, dark: string) {
  const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  gr.addColorStop(0, lite);
  gr.addColorStop(0.6, mid);
  gr.addColorStop(1, dark);
  g.fillStyle = gr;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}
function eyes(g: CanvasRenderingContext2D, x: number, y: number, r: number, lx: number, ly: number, col = '#fff', pupil = '#111', n = 2) {
  const s = r * 0.22;
  for (let i = 0; i < n; i++) {
    const ox = n === 1 ? 0 : (i ? 1 : -1) * r * 0.32;
    g.fillStyle = col;
    g.beginPath();
    g.arc(x + ox + lx * r * 0.25, y - r * 0.15 + ly * r * 0.2, s, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = pupil;
    g.beginPath();
    g.arc(x + ox + lx * r * 0.33, y - r * 0.15 + ly * r * 0.27, s * 0.5, 0, Math.PI * 2);
    g.fill();
  }
}
function stars(g: CanvasRenderingContext2D, x: number, y: number, r: number, now: number) {
  g.fillStyle = '#ffe36b';
  for (let i = 0; i < 3; i++) {
    const a = now / 300 + i * 2.09;
    const sx = x + Math.cos(a) * r * 0.8, sy = y - r - 0.15 + Math.sin(a) * 0.15;
    g.beginPath();
    for (let j = 0; j < 10; j++) {
      const rr = j % 2 ? 0.06 : 0.15, aa = j * 0.628;
      g.lineTo(sx + Math.cos(aa) * rr, sy + Math.sin(aa) * rr);
    }
    g.fill();
  }
}

function drawFoe(g: CanvasRenderingContext2D, f: DgFoe, x: number, y: number, vx: number, vy: number, t: number, now: number, flash: boolean, d: ModeDraw) {
  const r = FOES[f.k].r;
  const sp = Math.hypot(vx, vy);
  const lx = sp > 0.3 ? vx / sp : 0, ly = sp > 0.3 ? vy / sp : 0;
  const wind = f.s === FS_WIND ? Math.min(1, (t - f.s0) / Math.max(1, f.su - f.s0)) : 0;
  const shake = f.s === FS_WIND ? Math.sin(now / 25) * 0.04 * wind : 0;
  x += shake;
  /* shadow */
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.beginPath();
  g.ellipse(x + 0.06, y + r * 0.85, r * 0.9, r * 0.3, 0, 0, Math.PI * 2);
  g.fill();
  switch (f.k) {
    case 'grub': {
      ball(g, x, y, r, '#c8f59a', '#6cc23a', '#2f6a17');
      g.strokeStyle = 'rgba(30,70,10,0.5)';
      g.lineWidth = 0.04;
      for (let i = 1; i <= 2; i++) {
        g.beginPath();
        g.arc(x - lx * r * 0.3, y - ly * r * 0.3, r * (0.35 + i * 0.22), Math.atan2(ly, lx) + 2, Math.atan2(ly, lx) + 4.3);
        g.stroke();
      }
      /* mandibles, chomping */
      const ch = Math.sin(now / 90) * 0.25;
      g.strokeStyle = '#1f3a0c';
      g.lineWidth = 0.06;
      const ang = Math.atan2(ly || 0.01, lx || 1);
      for (const s of [-1, 1]) {
        g.beginPath();
        g.moveTo(x + Math.cos(ang + s * 0.5) * r * 0.85, y + Math.sin(ang + s * 0.5) * r * 0.85);
        g.lineTo(x + Math.cos(ang + s * (0.2 + ch)) * r * 1.25, y + Math.sin(ang + s * (0.2 + ch)) * r * 1.25);
        g.stroke();
      }
      eyes(g, x, y, r, lx, ly, '#fffbe0', '#1a1a1a');
      break;
    }
    case 'spitter': {
      ball(g, x, y, r, '#e5c4ff', '#a45ee6', '#4a1c78');
      /* its spout points where it's looking: at whoever it means to hit */
      const me = d.balls.find((b) => b.id === d.you);
      const ax = me ? me.x - x : lx, ay = me ? me.y - y : ly, al = Math.hypot(ax, ay) || 1;
      const ux = ax / al, uy = ay / al;
      g.fillStyle = '#5b2391';
      g.beginPath();
      g.arc(x + ux * r * 0.9, y + uy * r * 0.9, r * 0.32, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = wind ? `rgba(220,255,120,${0.5 + 0.5 * wind})` : '#2a0d45';
      g.beginPath();
      g.arc(x + ux * r * 0.98, y + uy * r * 0.98, r * (0.16 + 0.14 * wind), 0, Math.PI * 2);
      g.fill();
      eyes(g, x - ux * 0.05, y - uy * 0.05, r, ux * 0.6, uy * 0.6, '#fff', '#2a0d45', 1);
      break;
    }
    case 'brute': {
      ball(g, x, y, r, '#f2a28a', '#b4432a', '#4d160b');
      /* armor plates */
      g.strokeStyle = 'rgba(40,10,5,0.6)';
      g.lineWidth = 0.05;
      for (let i = 0; i < 5; i++) {
        const a = i * 1.256 + 0.3;
        g.beginPath();
        g.arc(x, y, r * 0.78, a, a + 0.9);
        g.stroke();
      }
      /* horns */
      g.fillStyle = '#efe2c8';
      for (const s of [-1, 1]) {
        g.beginPath();
        g.moveTo(x + s * r * 0.45, y - r * 0.7);
        g.lineTo(x + s * r * 0.95, y - r * 1.2);
        g.lineTo(x + s * r * 0.75, y - r * 0.55);
        g.fill();
      }
      eyes(g, x, y, r, lx, ly, wind ? '#ffef6b' : '#ffd9c9', '#3a0a00');
      if (f.s === FS_CHARGE) ring(g, x, y, r + 0.08, 'rgba(255,80,40,0.7)', 0.08);
      break;
    }
    case 'nest': {
      const pulse = 1 + Math.sin(now / 300) * 0.03 + wind * 0.12;
      ball(g, x, y, r * pulse, '#e0c08a', '#9a7040', '#4a3014');
      g.fillStyle = '#2a1708';
      for (let i = 0; i < 6; i++) {
        const a = i * 1.047 + 0.4, rr = r * (i % 2 ? 0.5 : 0.3);
        g.beginPath();
        g.arc(x + Math.cos(a) * rr, y + Math.sin(a) * rr, r * 0.13, 0, Math.PI * 2);
        g.fill();
      }
      if (wind) ring(g, x, y, r * (1.1 + wind * 0.3), `rgba(140,255,90,${0.6 * wind})`, 0.06);
      break;
    }
    case 'warden': {
      const angry = f.hp < f.mx / 2;
      ball(g, x, y, r, '#c4dcff', angry ? '#7a4f9c' : '#4a78bd', '#14254a');
      /* a turning ring of runes */
      g.strokeStyle = angry ? 'rgba(255,120,120,0.7)' : 'rgba(170,220,255,0.7)';
      g.lineWidth = 0.06;
      for (let i = 0; i < 8; i++) {
        const a = now / 900 + i * 0.785;
        g.beginPath();
        g.arc(x, y, r * 0.82, a, a + 0.45);
        g.stroke();
      }
      /* one big eye */
      const me = d.balls.find((b) => b.id === d.you);
      const ax = me ? me.x - x : 0, ay = me ? me.y - y : 0, al = Math.hypot(ax, ay) || 1;
      g.fillStyle = '#f4f8ff';
      g.beginPath();
      g.ellipse(x, y - r * 0.05, r * 0.42, r * 0.3, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = angry || wind ? '#ff3b3b' : '#1b3a8a';
      g.beginPath();
      g.arc(x + (ax / al) * r * 0.16, y - r * 0.05 + (ay / al) * r * 0.1, r * (0.15 + wind * 0.05), 0, Math.PI * 2);
      g.fill();
      if (f.s === FS_STUN) stars(g, x, y, r, now);
      break;
    }
    case 'stoneback': {
      ball(g, x, y, r, '#d3d4d6', '#8a8c91', '#3b3d42');
      /* cracks */
      g.strokeStyle = 'rgba(30,30,35,0.55)';
      g.lineWidth = 0.05;
      g.beginPath();
      g.moveTo(x - r * 0.6, y + r * 0.1); g.lineTo(x - r * 0.25, y + r * 0.3); g.lineTo(x - r * 0.3, y + r * 0.7);
      g.moveTo(x + r * 0.7, y - r * 0.05); g.lineTo(x + r * 0.35, y + r * 0.25); g.lineTo(x + r * 0.5, y + r * 0.6);
      g.stroke();
      /* moss on its back, and the glowing weak spot on top (land on it) */
      g.fillStyle = '#5f8a3a';
      g.beginPath();
      g.arc(x, y, r * 0.98, Math.PI * 1.15, Math.PI * 1.85);
      g.lineTo(x + r * 0.5, y - r * 0.55);
      g.quadraticCurveTo(x, y - r * 0.4, x - r * 0.5, y - r * 0.55);
      g.closePath();
      g.fill();
      const stun = f.s === FS_STUN;
      const glow = stun ? 0.8 + 0.2 * Math.sin(now / 80) : 0.45 + 0.25 * Math.sin(now / 300);
      g.fillStyle = `rgba(255,${stun ? 220 : 170},60,${glow})`;
      g.beginPath();
      g.moveTo(x, y - r - 0.12);
      g.lineTo(x + 0.22, y - r + 0.25);
      g.lineTo(x, y - r + 0.45);
      g.lineTo(x - 0.22, y - r + 0.25);
      g.closePath();
      g.fill();
      /* eyes, low on its face, toward where it's going */
      eyes(g, x + (lx || 0) * 0.3, y + r * 0.2, r * 0.8, lx, 0, wind ? '#ffef6b' : '#ffe6c0', '#1b1b1b');
      if (f.s === FS_CHARGE) {
        g.fillStyle = 'rgba(255,255,255,0.35)';
        for (let i = 0; i < 4; i++) g.fillRect(x - Math.sign(vx) * (r + 0.3 + i * 0.4), y - r * 0.6 + i * 0.35, -Math.sign(vx) * 0.5, 0.06);
      }
      if (stun) stars(g, x, y, r, now);
      break;
    }
  }
  if (flash) {
    g.fillStyle = 'rgba(255,255,255,0.65)';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
}

function drawBolt(g: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number) {
  const gr = g.createLinearGradient(x, y, x - dx * 1.1, y - dy * 1.1);
  gr.addColorStop(0, 'rgba(140,240,255,0.9)');
  gr.addColorStop(1, 'rgba(140,240,255,0)');
  g.strokeStyle = gr;
  g.lineWidth = DG.bolt.radius * 1.4;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x - dx * 1.1, y - dy * 1.1);
  g.stroke();
  g.fillStyle = '#eaffff';
  g.beginPath();
  g.arc(x, y, DG.bolt.radius, 0, Math.PI * 2);
  g.fill();
}
function drawSpit(g: CanvasRenderingContext2D, x: number, y: number, now: number) {
  const r = DG.shot.radius * (1 + Math.sin(now / 70) * 0.08);
  g.fillStyle = 'rgba(200,255,90,0.25)';
  g.beginPath();
  g.arc(x, y, r * 1.7, 0, Math.PI * 2);
  g.fill();
  ball(g, x, y, r, '#f4ffc8', '#b8f048', '#5b8a12');
}
function drawRock(g: CanvasRenderingContext2D, x: number, y: number, n: number) {
  g.fillStyle = '#6e645a';
  g.strokeStyle = '#2b2620';
  g.lineWidth = 0.05;
  g.beginPath();
  for (let i = 0; i < 7; i++) {
    const a = i * 0.9 + n, rr = 0.42 + ((n * 7 + i * 3) % 5) * 0.025;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
  g.fill();
  g.stroke();
}
function drawLoot(g: CanvasRenderingContext2D, k: string, x: number, y: number, now: number, v?: number) {
  const glow = (col: string, r: number) => {
    g.fillStyle = col;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  };
  switch (k) {
    case 'gold': {
      const sq = Math.abs(Math.cos(now / 260));
      glow('rgba(255,210,60,0.2)', 0.32);
      g.fillStyle = '#ffd23f';
      g.strokeStyle = '#a07400';
      g.lineWidth = 0.04;
      g.beginPath();
      g.ellipse(x, y, 0.2 * (0.3 + 0.7 * sq), 0.2, 0, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      if ((v ?? 1) > 3) {
        g.beginPath();
        g.ellipse(x + 0.12, y + 0.08, 0.16 * (0.3 + 0.7 * sq), 0.16, 0, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
      break;
    }
    case 'heal':
      glow('rgba(90,255,130,0.22)', 0.4);
      ball(g, x, y, 0.24, '#d8ffe0', '#4fdc72', '#167a30');
      g.fillStyle = '#fff';
      g.fillRect(x - 0.05, y - 0.15, 0.1, 0.3);
      g.fillRect(x - 0.15, y - 0.05, 0.3, 0.1);
      break;
    case 'dmg':
      glow('rgba(255,90,70,0.22)', 0.4);
      ball(g, x, y, 0.24, '#ffd1c8', '#ff5a3c', '#8a1a08');
      g.fillStyle = '#fff';
      g.beginPath();
      g.moveTo(x, y - 0.17); g.lineTo(x + 0.06, y + 0.06); g.lineTo(x, y + 0.16); g.lineTo(x - 0.06, y + 0.06);
      g.fill();
      break;
    case 'spd':
      glow('rgba(255,240,90,0.22)', 0.4);
      ball(g, x, y, 0.24, '#fff8c8', '#ffd84a', '#8a6a00');
      g.fillStyle = '#5a4300';
      g.beginPath();
      g.moveTo(x + 0.04, y - 0.17); g.lineTo(x - 0.1, y + 0.03); g.lineTo(x, y + 0.03); g.lineTo(x - 0.04, y + 0.17); g.lineTo(x + 0.1, y - 0.03); g.lineTo(x, y - 0.03);
      g.fill();
      break;
    case 'shield':
      glow('rgba(120,200,255,0.22)', 0.4);
      ball(g, x, y, 0.24, '#e0f4ff', '#62b4ff', '#134a8a');
      g.strokeStyle = '#fff';
      g.lineWidth = 0.04;
      g.beginPath();
      g.moveTo(x, y - 0.15); g.lineTo(x + 0.12, y - 0.08); g.lineTo(x + 0.09, y + 0.07); g.lineTo(x, y + 0.15); g.lineTo(x - 0.09, y + 0.07); g.lineTo(x - 0.12, y - 0.08);
      g.closePath();
      g.stroke();
      break;
  }
}

export const DG_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  dungeon: (c) => new DungeonClient(c),
  bossfight: (c) => new DungeonClient(c),
};
