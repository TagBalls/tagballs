/* A map's links drawn over it, in tile units: wires from buttons to what they control (yellow), portal pairs (purple)
   and one-way trips (purple arrows, each with its chance when a portal has several). The editor draws them with every
   tool (pages/Editor.tsx, the View panel's Wires); the map viewer draws them under "Show links" (ui/mapViewer.tsx),
   with a dot at each end and a dark edge so they read on any floor. `px` is one screen pixel in tiles. */
import type { MapCell, MapDef } from '../../shared/map';
import { cellKey } from '../../shared/mapLinks';
import { TEAM_HEX } from '../../shared/fourTeams';

type P = MapCell;
export const WIRE_COLOR = '255,226,122';
export const PORTAL_COLOR = '180,140,255';

interface LinkDrawOpts {
  /* a link with an end on another layer: false skips it (the editor marks such ends with their layer's name) */
  far?: (a: P, b: P) => boolean;
  /* a button whose wires stand out (the editor's Wire tool) */
  from?: P | null;
  /* the viewer: a dot at each end, a dark edge on every line, lines this many times as wide */
  ends?: boolean;
  wide?: number;
  /* the viewer: a hovered cell; its links stand out and every other link dims */
  focus?: string | null;
}

export function drawLinks(g: CanvasRenderingContext2D, px: number, d: MapDef, o: LinkDrawOpts = {}) {
  const lw = Math.max(0.06, 1.5 * px) * (o.wide ?? 1);
  const far = o.far ?? (() => true);
  const hot = (a: P, b: P) => !o.focus || cellKey(a) === o.focus || cellKey(b) === o.focus;
  const dots: { p: P; col: string; on: boolean }[] = [];
  let base = 1;
  /* one line: under a dark edge in the viewer, faded when another link is hovered */
  const line = (a: P, b: P, col: string, alpha: number, w: number, arrow = false) => {
    const on = hot(a, b);
    const ax = a[0] + 0.5, ay = a[1] + 0.5, bx = b[0] + 0.5, by = b[1] + 0.5;
    const ang = Math.atan2(by - ay, bx - ax);
    const path = () => {
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      if (arrow) {
        g.moveTo(bx - Math.cos(ang - 0.5) * 0.6, by - Math.sin(ang - 0.5) * 0.6);
        g.lineTo(bx, by);
        g.lineTo(bx - Math.cos(ang + 0.5) * 0.6, by - Math.sin(ang + 0.5) * 0.6);
      }
    };
    g.globalAlpha = base * (on ? 1 : 0.18);
    if (o.ends) {
      g.strokeStyle = 'rgba(8,10,20,0.6)';
      g.lineWidth = w * 2.2;
      g.setLineDash([]);
      path();
      g.stroke();
    }
    g.strokeStyle = `rgba(${col},${alpha})`;
    g.lineWidth = w;
    g.setLineDash([lw * 3, lw * 2]);
    path();
    g.stroke();
    if (o.ends) dots.push({ p: a, col, on }, { p: b, col, on });
  };
  g.save();
  /* (the editor's View panel may have dimmed the whole set) */
  base = g.globalAlpha;
  g.lineCap = o.ends ? 'round' : 'butt';
  for (const l of d.links ?? []) {
    const on = !!o.from && cellKey(l.button) === cellKey(o.from);
    for (const t of l.targets) if (far(l.button, t)) line(l.button, t, WIRE_COLOR, on ? 1 : o.ends ? 0.95 : 0.7, on ? lw * 2 : lw);
  }
  /* contraptions' motors wired to a button: to the anchor */
  for (const c of o.ends ? d.contraptions ?? [] : []) {
    if (!c.wire) continue;
    const l = c.layer ?? 0;
    const b = (l ? [c.wire[0], c.wire[1], l] : [c.wire[0], c.wire[1]]) as P;
    const t = (l ? [c.x - 0.5, c.y - 0.5, l] : [c.x - 0.5, c.y - 0.5]) as P;
    if (far(b, t)) line(b, t, WIRE_COLOR, 0.95, lw);
  }
  for (const [a, b] of d.portals ?? []) if (far(a, b)) line(a, b, PORTAL_COLOR, 0.9, lw);
  /* a portal with several exits: each arrow says its chance; a routed one (MapDef.portalRoute) its exit's number, or
     for Team the team's colour that takes it */
  const tripW = new Map<string, number>();
  const tripN = new Map<string, number>();
  const tripK = new Map<string, string[]>();
  const wOf = (a: P, b: P) => d.oneWayWeight?.[`${cellKey(a)}>${cellKey(b)}`] ?? 1;
  for (const [a, b] of d.oneWay ?? []) {
    const k = `${a[0]},${a[1]}`;
    tripW.set(k, (tripW.get(k) ?? 0) + wOf(a, b));
    tripN.set(k, (tripN.get(k) ?? 0) + 1);
    const ks = tripK.get(k) ?? [];
    if (!ks.includes(cellKey(b))) ks.push(cellKey(b));
    tripK.set(k, ks);
  }
  for (const [a, b] of d.oneWay ?? []) {
    if (!far(a, b)) continue;
    line(a, b, PORTAL_COLOR, 0.9, lw, true);
    const k = `${a[0]},${a[1]}`;
    if ((tripN.get(k) ?? 0) > 1) {
      const ax = a[0] + 0.5, ay = a[1] + 0.5, bx = b[0] + 0.5, by = b[1] + 0.5;
      const route = a[2] ? undefined : d.portalRoute?.[k], ks = tripK.get(k) ?? [], ki = ks.indexOf(cellKey(b));
      const label = route === 'team' ? '' : route ? String(ki + 1) : `${Math.round((wOf(a, b) / (tripW.get(k) || 1)) * 100)}%`;
      const lx = ax + (bx - ax) * 0.6, ly = ay + (by - ay) * 0.6;
      g.save();
      g.setLineDash([]);
      if (route === 'team') {
        let j = 0;
        for (let t = 1; t <= 4; t++) if ((t - 1) % ks.length === ki) {
          g.fillStyle = TEAM_HEX[t];
          g.strokeStyle = 'rgba(10,10,20,0.85)';
          g.lineWidth = 2 * px;
          g.beginPath();
          g.arc(lx + (j++ - 0.5) * 10 * px, ly, 4.5 * px, 0, Math.PI * 2);
          g.fill();
          g.stroke();
        }
      }
      g.font = `700 ${12 * px}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineWidth = 3 * px;
      g.strokeStyle = 'rgba(10,10,20,0.85)';
      g.strokeText(label, lx, ly);
      g.fillStyle = '#e6dcff';
      g.fillText(label, lx, ly);
      g.restore();
    }
  }
  /* the viewer: a dot at each end, ringed dark */
  g.setLineDash([]);
  /* (no bigger than a third of a tile, so a dot never hides the piece it marks) */
  const r = Math.max(2.5 * px, Math.min(0.32, 3.5 * px * (o.wide ?? 1)));
  for (const { p, col, on } of dots) {
    g.globalAlpha = base * (on ? 1 : 0.18);
    g.fillStyle = `rgb(${col})`;
    g.strokeStyle = 'rgba(8,10,20,0.85)';
    g.lineWidth = Math.max(0.03, 1.5 * px);
    g.beginPath();
    g.arc(p[0] + 0.5, p[1] + 0.5, r, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  }
  g.restore();
}
