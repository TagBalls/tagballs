/* Art for abilities (shared/abilities.ts), in tile units. Under the balls: ropes, your aim line while you hold the
 Grapple key with nothing caught, arrows stuck in walls. Over them: a heavy ball's iron rim, the thruster craft (heading,
 nozzles, flames, fuel), the bow's draw with your aim and the arc it will fly, and arrows in flight. render.ts calls
 these with client.abView(). */
import { ABIL, GM_EMPTY, aimRad, arrowAt, grappleDown, type Arrow } from '../../shared/simData/abilities';
import { BF_ALIVE, BF_FROZEN, BF_STUN } from '../../shared/protocol';
import { GRAPPLE_METER_RUN } from '../../shared/grappleMeterLive';
import { arrowFxOf, arrowHpOf } from '../../shared/arrowAim';
import { METER } from './ballStack';
import type { AbilityView } from './client';

interface ABall { id: number; x: number; y: number; flags: number }
const ROPE = '#e6c07b';
const SHAFT = '#d9c7a3';
/* Grapple can't fire (shared/grappleMeterLive.ts): the rope, the aim line and the meter go this red */
const DOWN = '#ff5a4a';
/* the last rope each ball had, and ropes just snapped (drawn whipping back for SNAP_MS) */
const lastRope = new Map<number, { x: number; y: number }>();
const snaps = new Map<number, { hx: number; hy: number; bx: number; by: number; at: number }>();
const SNAP_MS = 320;
export function resetAbilityArt() {
  lastRope.clear();
  snaps.clear();
}
const stunnedFlags = (flags: number) => (flags & (BF_STUN | BF_FROZEN)) !== 0;
const R = 0.475;

const ballsById = (balls: readonly ABall[], hidden?: (id: number) => boolean) => {
  const m = new Map<number, ABall>();
  for (const b of balls) if (b.flags & BF_ALIVE && !hidden?.(b.id)) m.set(b.id, b);
  return m;
};

export function drawAbilitiesUnder(g: CanvasRenderingContext2D, balls: readonly ABall[], v: AbilityView, o: { quiet: boolean; hidden?: (id: number) => boolean }) {
  const at = ballsById(balls, o.hidden);
  g.save();
  g.lineCap = 'round';
  /* ropes (and ropes just snapped by a big hit, shared/grappleMeterLive.ts) */
  const now = performance.now();
  if (GRAPPLE_METER_RUN.on) {
    for (const [id, s] of v.balls) {
      const b = at.get(id), was = lastRope.get(id);
      /* (a rope gone with a wait set: snapped; run dry or let go sets none) */
      if (b && was && !s.hook && s.gl > 0) snaps.set(id, { hx: was.x, hy: was.y, bx: b.x, by: b.y, at: now });
      if (s.hook) lastRope.set(id, { x: s.hook.x, y: s.hook.y });
      else lastRope.delete(id);
    }
    for (const id of [...lastRope.keys()]) if (!v.balls.has(id)) lastRope.delete(id);
    for (const [id, sn] of snaps) {
      const k = (now - sn.at) / SNAP_MS;
      if (k >= 1 || k < 0) {
        snaps.delete(id);
        continue;
      }
      drawSnap(g, sn, at.get(id) ?? { x: sn.bx, y: sn.by }, k);
    }
  }
  for (const [id, s] of v.balls) {
    const b = at.get(id), h = s.hook;
    if (!b || !h) continue;
    const d = Math.hypot(h.x - b.x, h.y - b.y), taut = d > h.len - 0.15;
    /* red while it hangs on but can't pull (frozen), and flashing its last half second of meter */
    const low = GRAPPLE_METER_RUN.on && s.gm < 30 && Math.floor(now / 90) % 2 === 0;
    const red = (GRAPPLE_METER_RUN.on && stunnedFlags(b.flags)) || low;
    g.strokeStyle = 'rgba(10,12,20,0.7)';
    g.lineWidth = taut ? 0.085 : 0.1;
    g.beginPath();
    if (taut) {
      g.moveTo(b.x, b.y);
      g.lineTo(h.x, h.y);
    } else {
      /* slack: a little sag */
      const mx = (b.x + h.x) / 2, my = (b.y + h.y) / 2 + Math.min(0.8, (h.len - d) * 0.5);
      g.moveTo(b.x, b.y);
      g.quadraticCurveTo(mx, my, h.x, h.y);
    }
    g.stroke();
    g.strokeStyle = red ? DOWN : taut && !o.quiet ? '#fff1cf' : ROPE;
    g.lineWidth = taut ? 0.04 : 0.05;
    g.stroke();
    /* the claw in the rock */
    g.fillStyle = '#c9ccd6';
    g.strokeStyle = 'rgba(10,12,20,0.85)';
    g.lineWidth = 0.03;
    g.beginPath();
    g.arc(h.x, h.y, 0.1, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  }
  /* your aim while holding the Grapple key with nothing caught: a faint line to the rope's reach */
  const me = at.get(v.you), ms = v.balls.get(v.you), gk = v.cfg.slot.grapple;
  if (me && ms && gk && ms.k & gk && !ms.hook) {
    const a = v.aim ? aimRad(v.aim) : -Math.PI / 2;
    g.setLineDash([0.18, 0.18]);
    /* (red: no rope to be had now, shared/grappleMeterLive.ts) */
    g.strokeStyle = grappleDown(ms, stunnedFlags(me.flags)) ? 'rgba(255,90,74,0.7)' : 'rgba(230,192,123,0.55)';
    g.lineWidth = 0.04;
    g.beginPath();
    g.moveTo(me.x + Math.cos(a) * R, me.y + Math.sin(a) * R);
    g.lineTo(me.x + Math.cos(a) * v.cfg.rope, me.y + Math.sin(a) * v.cfg.rope);
    g.stroke();
    g.setLineDash([]);
  }
  /* arrows that stuck in a wall or dropped */
  for (const a of v.arrows) {
    if (a.hit !== undefined || v.tick < a.end) continue;
    const left = a.end + ABIL.arrow.stay - v.tick;
    drawArrow(g, a, v.tick, Math.max(0, Math.min(1, left / 60)), o.quiet);
  }
  g.restore();
}

/* The meters under a ball, yours only, as bits in the order they stack: thrusters' fuel while it isn't full, Heavy's
   meter (Knockout, AbCfg.meter) while it isn't full, Grapple's (shared/grappleMeterLive.ts) while it isn't full or you
   can't grapple. render.ts counts them into the stack of marks under the ball (ballStack.ts). */
export const METER_THRUST = 1, METER_HEAVY = 2, METER_GRAPPLE = 4;
const METER_GAP = 0.05;
export function abilityMeters(v: AbilityView, id: number, flags: number): number {
  const s = v.balls.get(id);
  if (!s || id !== v.you) return 0;
  let m = 0;
  if (v.cfg.kinds.includes('thrusters') && v.cfg.fuel && s.fuel < ABIL.thrust.fuel) m |= METER_THRUST;
  if (v.cfg.meter && Math.min(s.fuel, v.cfg.meter) < v.cfg.meter) m |= METER_HEAVY;
  if (GRAPPLE_METER_RUN.on && v.cfg.slot.grapple && (grappleDown(s, stunnedFlags(flags)) || s.gm < ABIL.grapple.meter)) m |= METER_GRAPPLE;
  return m;
}

/* (meterTop: where the first meter's top goes under a ball, tiles below its center: render.ts's stack of marks) */
export function drawAbilitiesOver(g: CanvasRenderingContext2D, balls: readonly ABall[], v: AbilityView, color: (id: number) => string, o: { quiet: boolean; gravity: number; now: number; hidden?: (id: number) => boolean; meterTop?: (id: number) => number | undefined }) {
  const at = ballsById(balls, o.hidden);
  const thrusters = v.cfg.kinds.includes('thrusters');
  const hpGame = !!v.cfg.slot.arrows && arrowFxOf(v.cfg) === 'damage', hp = arrowHpOf(v.cfg);
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [id, s] of v.balls) {
    const b = at.get(id);
    if (!b) continue;
    /* Heavy: an iron rim and rivets */
    if (s.hv) {
      g.strokeStyle = 'rgba(40,44,56,0.9)';
      g.lineWidth = 0.11;
      g.beginPath();
      g.arc(b.x, b.y, R + 0.02, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = '#9aa2b4';
      g.lineWidth = 0.04;
      g.stroke();
      g.fillStyle = '#d7dbe6';
      for (let i = 0; i < 6; i++) {
        const t = (i / 6) * Math.PI * 2 + 0.3;
        g.beginPath();
        g.arc(b.x + Math.cos(t) * (R + 0.02), b.y + Math.sin(t) * (R + 0.02), 0.03, 0, Math.PI * 2);
        g.fill();
      }
    }
    if (thrusters) drawCraft(g, b, s.th, s.thr, color(id), o.now, o.quiet);
    /* the meters under your ball, one row each in this order (abilityMeters), where render.ts's stack of marks under
       the ball puts them (ballStack.ts; o.meterTop) or, without one, from R + 0.32 down */
    const meters = id === v.you ? abilityMeters(v, id, b.flags) : 0;
    if (meters) {
      const w = METER.w, h = METER.h;
      let y = b.y + (o.meterTop?.(id) ?? R + 0.32);
      const bar = (k: number, fill: string) => {
        g.fillStyle = 'rgba(10,12,20,0.6)';
        g.fillRect(b.x - w / 2, y, w, h);
        g.fillStyle = fill;
        g.fillRect(b.x - w / 2, y, w * k, h);
      };
      if (meters & METER_THRUST) {
        const k = s.fuel / ABIL.thrust.fuel;
        bar(k, k < 0.25 ? '#ff6b5a' : '#7fe0ff');
        y += h + METER_GAP;
      }
      /* Heavy's meter (Knockout, AbCfg.meter) */
      if (meters & METER_HEAVY) {
        const k = Math.min(s.fuel, v.cfg.meter!) / v.cfg.meter!;
        bar(k, k < 0.2 ? '#ff6b5a' : '#c9d1e2');
        y += h + METER_GAP;
      }
      /* Grapple's meter (shared/grappleMeterLive.ts): red while you can't grapple */
      if (meters & METER_GRAPPLE) {
        const down = grappleDown(s, stunnedFlags(b.flags));
        bar(Math.max(0, Math.min(1, s.gm / ABIL.grapple.meter)), down ? DOWN : ROPE);
        /* (the mark a dry meter must refill to) */
        if (s.gf & GM_EMPTY) {
          g.fillStyle = 'rgba(255,255,255,0.75)';
          g.fillRect(b.x - w / 2 + (w * ABIL.grapple.rearm) / ABIL.grapple.meter - 0.012, y - 0.02, 0.024, 0.14);
        }
      }
    }
    /* the bow's draw (yours with Arrow aim: Keys shows its aim while the key is held, even resting between shots;
       others' with the aim they send, shared/arrowAim.ts) */
    const mine = id === v.you;
    if (v.cfg.slot.arrows && (s.chg > 0 || (mine && v.keyAim))) drawDraw(g, b, s.chg, mine ? v.aim : (v.aims?.get(id) ?? 0), mine, o.gravity, color(id), mine && !!v.keyAim);
    /* hit points (arrows with hit points): pips over the ball, lit for each one left */
    if (hpGame) drawHpPips(g, b, hp - Math.min(hp, s.dmg ?? 0), hp, o.now, o.quiet);
  }
  /* arrows in flight */
  for (const a of v.arrows) {
    if (v.tick >= a.end) continue;
    if (a.hit !== undefined && v.tick >= a.hit) continue;
    drawArrow(g, a, v.tick, 1, o.quiet);
  }
  g.restore();
}

/* a rope snapped by a big hit: both ends whip back, red, fading, with a spark where it broke */
function drawSnap(g: CanvasRenderingContext2D, sn: { hx: number; hy: number; bx: number; by: number }, b: { x: number; y: number }, k: number) {
  const dx = sn.hx - b.x, dy = sn.hy - b.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
  const mx = (sn.hx + b.x) / 2, my = (sn.hy + b.y) / 2;
  /* the halves pull back toward their ends, curling as they go */
  const left = Math.max(0, 1 - k) * (d / 2);
  const curl = 0.35 * k * d * 0.25;
  g.save();
  g.globalAlpha = 1 - k;
  g.strokeStyle = DOWN;
  g.lineWidth = 0.05;
  g.beginPath();
  g.moveTo(sn.hx, sn.hy);
  g.quadraticCurveTo(sn.hx - ux * left * 0.5 - uy * curl, sn.hy - uy * left * 0.5 + ux * curl, sn.hx - ux * left, sn.hy - uy * left + curl);
  g.moveTo(b.x, b.y);
  g.quadraticCurveTo(b.x + ux * left * 0.5 + uy * curl, b.y + uy * left * 0.5 - ux * curl, b.x + ux * left, b.y + uy * left + curl);
  g.stroke();
  /* the spark */
  g.strokeStyle = '#fff1cf';
  g.lineWidth = 0.035;
  const r0 = 0.08 + k * 0.25, r1 = r0 + 0.18 * (1 - k);
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const t = (i / 6) * Math.PI * 2 + 0.4;
    g.moveTo(mx + Math.cos(t) * r0, my + Math.sin(t) * r0);
    g.lineTo(mx + Math.cos(t) * r1, my + Math.sin(t) * r1);
  }
  g.stroke();
  g.restore();
}

/* the craft: a frame round the ball along its heading with a nose, two nozzles low on each side, flames when they fire */
function drawCraft(g: CanvasRenderingContext2D, b: ABall, th: number, thr: number, team: string, now: number, quiet: boolean) {
  g.save();
  g.translate(b.x, b.y);
  g.rotate(th);
  /* the frame: a ring over the top, struts down to the nozzles */
  g.strokeStyle = 'rgba(10,12,20,0.8)';
  g.lineWidth = 0.13;
  g.beginPath();
  g.arc(0, 0, R + 0.12, Math.PI * 0.85, Math.PI * 2.15);
  g.stroke();
  g.strokeStyle = '#dfe4ee';
  g.lineWidth = 0.06;
  g.stroke();
  /* the nose, in the team's color */
  g.fillStyle = team;
  g.strokeStyle = 'rgba(10,12,20,0.85)';
  g.lineWidth = 0.03;
  g.beginPath();
  g.moveTo(0, -R - 0.42);
  g.lineTo(0.16, -R - 0.1);
  g.lineTo(-0.16, -R - 0.1);
  g.closePath();
  g.fill();
  g.stroke();
  for (const side of [-1, 1]) {
    const x = side * (R + 0.1), y = R * 0.45;
    const on = side < 0 ? thr & 1 : thr & 2;
    if (on) {
      const fl = 0.75 + (quiet ? 0 : Math.sin(now / 35 + side) * 0.12);
      const grd = g.createLinearGradient(x, y, x, y + fl);
      grd.addColorStop(0, 'rgba(255,252,220,1)');
      grd.addColorStop(0.35, 'rgba(255,180,70,0.95)');
      grd.addColorStop(1, 'rgba(255,80,30,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.moveTo(x - 0.13, y + 0.12);
      g.quadraticCurveTo(x, y + 0.2, x + 0.13, y + 0.12);
      g.lineTo(x, y + 0.12 + fl);
      g.closePath();
      g.fill();
    }
    /* the nozzle: a bell, dark steel */
    g.fillStyle = '#4a5164';
    g.strokeStyle = 'rgba(10,12,20,0.9)';
    g.lineWidth = 0.03;
    g.beginPath();
    g.moveTo(x - 0.14, y + 0.14);
    g.lineTo(x + 0.14, y + 0.14);
    g.lineTo(x + 0.08, y - 0.16);
    g.lineTo(x - 0.08, y - 0.16);
    g.closePath();
    g.fill();
    g.stroke();
  }
  g.restore();
}

/* hit points: a row of pips over the ball, a gap between each; the last one left pulses */
function drawHpPips(g: CanvasRenderingContext2D, b: ABall, left: number, hp: number, now: number, quiet: boolean) {
  const r = 0.085, gap = 0.235, y = b.y - R - 0.2, x0 = b.x - ((hp - 1) * gap) / 2;
  for (let i = 0; i < hp; i++) {
    const x = x0 + i * gap, on = i < left;
    g.fillStyle = 'rgba(10,12,20,0.75)';
    g.beginPath();
    g.arc(x, y, r + 0.035, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = on ? (left === 1 && !quiet ? `rgba(255,96,80,${0.7 + 0.3 * Math.sin(now / 90)})` : left <= hp / 3 ? '#ff7a5a' : '#7cf0a0') : 'rgba(255,255,255,0.14)';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
}

/* drawing the bow: a ring filling with the draw; for you, the aim and the arc the shot will fly (with key aim, a bold
   line out along the aim that grows with the draw); for others, a short line the way they aim */
function drawDraw(g: CanvasRenderingContext2D, b: ABall, chg: number, aim: number, mine: boolean, gravity: number, team: string, keyAim = false) {
  const k = Math.min(1, chg / ABIL.arrow.charge);
  const full = k >= 1;
  if (!mine) {
    if (aim) {
      const a = aimRad(aim), L = 0.55 + 0.55 * k;
      g.strokeStyle = 'rgba(10,12,20,0.6)';
      g.lineWidth = 0.09;
      g.beginPath();
      g.moveTo(b.x + Math.cos(a) * (R + 0.1), b.y + Math.sin(a) * (R + 0.1));
      g.lineTo(b.x + Math.cos(a) * (R + 0.1 + L), b.y + Math.sin(a) * (R + 0.1 + L));
      g.stroke();
      g.strokeStyle = team;
      g.lineWidth = 0.045;
      g.stroke();
    }
  }
  if (keyAim && aim) {
    /* the key aim: a bold line from the ball, longer with the draw, with a head; its colour turns warm at full draw */
    const a = aimRad(aim), ux = Math.cos(a), uy = Math.sin(a);
    const x0 = b.x + ux * (R + 0.12), y0 = b.y + uy * (R + 0.12), L = 1.3 + 2.2 * k;
    const x1 = x0 + ux * L, y1 = y0 + uy * L;
    g.strokeStyle = 'rgba(10,12,20,0.55)';
    g.lineWidth = 0.15;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
    g.strokeStyle = full ? '#ffe27a' : 'rgba(255,255,255,0.85)';
    g.lineWidth = 0.07;
    g.stroke();
    g.fillStyle = full ? '#ffe27a' : '#ffffff';
    g.strokeStyle = 'rgba(10,12,20,0.7)';
    g.lineWidth = 0.03;
    g.beginPath();
    g.moveTo(x1 + ux * 0.3, y1 + uy * 0.3);
    g.lineTo(x1 - uy * 0.17, y1 + ux * 0.17);
    g.lineTo(x1 + uy * 0.17, y1 - ux * 0.17);
    g.closePath();
    g.fill();
    g.stroke();
  }
  if (chg <= 0) return;
  g.strokeStyle = 'rgba(10,12,20,0.6)';
  g.lineWidth = 0.09;
  g.beginPath();
  g.arc(b.x, b.y, R + 0.18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
  g.stroke();
  g.strokeStyle = full ? '#fff6c8' : team;
  g.lineWidth = 0.05;
  g.stroke();
  /* (the dotted arc: the mouse's aim, and the key aim's drop on gravity maps) */
  if (!mine || (keyAim && !gravity)) return;
  const a = aim ? aimRad(aim) : 0;
  const sp = ABIL.arrow.speedMin + (ABIL.arrow.speedMax - ABIL.arrow.speedMin) * k;
  const vx = Math.cos(a) * sp, vy = Math.sin(a) * sp, gg = gravity * ABIL.arrow.grav;
  g.fillStyle = 'rgba(255,246,200,0.7)';
  for (let i = 1; i <= 10; i++) {
    const t = i * 0.05;
    g.beginPath();
    g.arc(b.x + vx * t, b.y + vy * t + 0.5 * gg * t * t, 0.045 * (1 - i / 14), 0, Math.PI * 2);
    g.fill();
  }
}

/* an arrow at a tick: shaft along its flight, a steel head, fletching */
function drawArrow(g: CanvasRenderingContext2D, a: Arrow, tick: number, alpha: number, quiet: boolean) {
  const p = arrowAt(a, tick);
  const sp = Math.hypot(p.vx, p.vy) || 1, ux = p.vx / sp, uy = p.vy / sp, L = ABIL.arrow.len;
  const tx = p.x, ty = p.y, bx = tx - ux * L, by = ty - uy * L;
  g.globalAlpha = alpha;
  if (p.flying && !quiet) {
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    g.lineWidth = 0.05;
    g.beginPath();
    g.moveTo(bx, by);
    g.lineTo(bx - ux * 0.6, by - uy * 0.6);
    g.stroke();
  }
  g.strokeStyle = 'rgba(10,12,20,0.85)';
  g.lineWidth = 0.1;
  g.beginPath();
  g.moveTo(bx, by);
  g.lineTo(tx, ty);
  g.stroke();
  g.strokeStyle = SHAFT;
  g.lineWidth = 0.05;
  g.stroke();
  g.fillStyle = '#cfd5e2';
  g.strokeStyle = 'rgba(10,12,20,0.85)';
  g.lineWidth = 0.02;
  g.beginPath();
  g.moveTo(tx + ux * 0.18 - uy * 0.12, ty + uy * 0.18 + ux * 0.12);
  g.lineTo(tx + ux * 0.18 + uy * 0.12, ty + uy * 0.18 - ux * 0.12);
  g.lineTo(tx - ux * 0.02 + uy * 0.12, ty - uy * 0.02 - ux * 0.12);
  g.lineTo(tx - ux * 0.02 - uy * 0.12, ty - uy * 0.02 + ux * 0.12);
  g.closePath();
  g.fill();
  g.stroke();
  /* fletching, the shooter's team color */
  g.fillStyle = a.team === 1 ? '#ff6b6b' : a.team === 2 ? '#6bb8ff' : '#f2d36b';
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(bx + ux * 0.24, by + uy * 0.24);
    g.lineTo(bx - uy * 0.13 * s, by + ux * 0.13 * s);
    g.lineTo(bx + ux * 0.02 - uy * 0.13 * s, by + uy * 0.02 + ux * 0.13 * s);
    g.closePath();
    g.fill();
  }
  g.globalAlpha = 1;
}
