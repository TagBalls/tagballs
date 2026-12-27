/* Tilt switches' art (shared/tiltSwitch.ts), in tile units: the switch (a round plate with a chevron along its arrow,
 lit while its tilt is on), and while the floor is tilted, faint chevrons drifting across the floor the way it tilts
 plus a big arrow by your ball (pulsing during the creak before it starts). render.ts calls drawTiltLive with the
 floor's tilt (GameState.tiltSw); the plate's still part is drawn with the map's objects (objectArt.ts). */
import { cleanTiltNow, tiltOn, tiltPadsOf, type TiltNow, type TiltPad } from '../../shared/tiltSwitch';
import type { MapDef } from '../../shared/map';

export interface TiltDraw { now: TiltNow; pads: readonly TiltPad[] }
/* Tilt switches (shared/tiltSwitch.ts): what the renderer draws for the floor's tilt, from the state's tiltSw */
export function tiltDraw(v: unknown, def: MapDef | null | undefined): TiltDraw | undefined {
  const now = v ? cleanTiltNow(v) : null;
  return now ? { now, pads: tiltPadsOf(def) } : undefined;
}

const GOLD = '#ffd25a';
/* the plate: a steel dish, a ring, a chevron pointing along (ux, uy); lit: glowing gold */
export function drawTiltPad(g: CanvasRenderingContext2D, x: number, y: number, ux: number, uy: number, lit = false, now = 0) {
  g.save();
  g.translate(x, y);
  g.fillStyle = 'rgba(18,23,37,0.9)';
  g.beginPath();
  g.arc(0, 0, 0.44, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = lit ? GOLD : 'rgba(255,210,90,0.55)';
  g.lineWidth = 0.06;
  g.beginPath();
  g.arc(0, 0, 0.38, 0, Math.PI * 2);
  g.stroke();
  if (lit) {
    g.globalAlpha = 0.35 + 0.25 * Math.sin(now / 140);
    g.fillStyle = GOLD;
    g.beginPath();
    g.arc(0, 0, 0.33, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
  }
  g.rotate(Math.atan2(uy, ux));
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = lit ? '#1b1405' : GOLD;
  g.lineWidth = 0.09;
  for (const ox of [-0.13, 0.08]) {
    g.beginPath();
    g.moveTo(ox - 0.1, -0.17);
    g.lineTo(ox + 0.08, 0);
    g.lineTo(ox - 0.1, 0.17);
    g.stroke();
  }
  g.restore();
}

/* while tilted: chevrons across the visible floor drifting downhill; the active switch lit; an arrow by your ball.
   view: the visible box in tiles; me: your ball (or the middle of the view) */
export function drawTiltLive(g: CanvasRenderingContext2D, d: TiltDraw, tick: number, view: { x0: number; y0: number; x1: number; y1: number }, me: { x: number; y: number } | null, now: number, quiet: boolean) {
  const t = d.now;
  const on = tiltOn(t, tick), coming = !on && tick < t.from;
  if (!on && !coming) return;
  const ang = Math.atan2(t.y, t.x);
  if (on) {
    /* the floor: a lattice of chevrons, 3 tiles apart, sliding along the tilt (a share of a tile per second by its push) */
    const sp = quiet ? 0 : ((now / 1000) * (0.6 + t.a * 0.25)) % 3;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const cx = (view.x0 + view.x1) / 2, cy = (view.y0 + view.y1) / 2, rad = Math.ceil((Math.hypot(view.x1 - view.x0, view.y1 - view.y0) / 2 + 3) / 3) * 3;
    g.save();
    g.beginPath();
    g.rect(view.x0, view.y0, view.x1 - view.x0, view.y1 - view.y0);
    g.clip();
    g.strokeStyle = 'rgba(255,210,90,0.16)';
    g.lineWidth = 0.1;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (let u = -rad - ((cx * ca + cy * sa) % 3) + sp; u <= rad; u += 3) {
      for (let v = -rad - ((-cx * sa + cy * ca) % 3); v <= rad; v += 3) {
        const x = cx + u * ca - v * sa, y = cy + u * sa + v * ca;
        if (x < view.x0 - 0.5 || x > view.x1 + 0.5 || y < view.y0 - 0.5 || y > view.y1 + 0.5) continue;
        g.beginPath();
        g.moveTo(x + (-0.25 * ca - -0.35 * sa), y + (-0.25 * sa + -0.35 * ca));
        g.lineTo(x + 0.2 * ca, y + 0.2 * sa);
        g.lineTo(x + (-0.25 * ca - 0.35 * sa), y + (-0.25 * sa + 0.35 * ca));
        g.stroke();
      }
    }
    g.restore();
    const pd = t.pad >= 0 ? d.pads[t.pad] : undefined;
    if (pd) drawTiltPad(g, pd.x, pd.y, t.x, t.y, true, now);
  }
  if (me) {
    /* an arrow by your ball: gold while tilted, pulsing red during the creak */
    const pulse = coming ? 0.45 + 0.45 * Math.abs(Math.sin(now / 90)) : 0.9;
    const s = 0.46, x = me.x + t.x * 1.15, y = me.y + t.y * 1.15;
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.fillStyle = coming ? `rgba(255,120,90,${pulse})` : `rgba(255,214,90,${pulse})`;
    g.strokeStyle = 'rgba(10,12,20,0.6)';
    g.lineWidth = 0.04;
    g.beginPath();
    g.moveTo(s, 0);
    g.lineTo(-s * 0.5, s * 0.6);
    g.lineTo(-s * 0.2, 0);
    g.lineTo(-s * 0.5, -s * 0.6);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
  }
}
