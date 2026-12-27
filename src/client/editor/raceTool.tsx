/* The Race course tool (key Z): the lines a race runs through (MapDef.race.lines, shared/modes.ts RaceCourse). Line 1
 on the list is the start and finish, the rest are checkpoints in the order they must be crossed.

 Click two points to lay a line across the track (they snap to half tiles; Alt: anywhere). The first line laid is the
 start and finish, every next one the next checkpoint. Click a line to select it: drag its ends, Delete removes it.
 The panel reorders them (up, down, make it the start) and turns the map into a Race map. The lines are drawn with
 every tool on a Race map, numbered, so the order is easy to read. */
import { useEffect, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { RACE_LINES_MAX } from '../../shared/modes';
import { FoldBtn } from './panelFold';

interface RaceHost {
  def: () => MapDef;
  commit: (next: MapDef, group?: string) => void;
  say: (text: string, err?: boolean) => void;
  redraw: () => void;
  /* pixels per tile */
  scale: () => number;
}
type Pt = [number, number];
type Line = [number, number, number, number];
interface Mods { shiftKey: boolean; altKey: boolean; button?: number }

const linesOf = (def: MapDef): Line[] => def.race?.lines ?? [];
const withLines = (def: MapDef, lines: Line[]): MapDef => ({ ...def, race: lines.length ? { lines } : undefined });
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function segDist(p: Pt, l: Line) {
  const ex = l[2] - l[0], ey = l[3] - l[1], l2 = ex * ex + ey * ey;
  const k = l2 ? Math.max(0, Math.min(1, ((p[0] - l[0]) * ex + (p[1] - l[1]) * ey) / l2)) : 0;
  return Math.hypot(l[0] + ex * k - p[0], l[1] + ey * k - p[1]);
}
/* a line's label: S for the start and finish, else its checkpoint number */
export const raceLineLabel = (i: number) => (i === 0 ? 'Start and finish' : `Checkpoint ${i}`);

export class RaceTool {
  sel = -1;
  /* the first end of a line being laid */
  first: Pt | null = null;
  hover: Pt | null = null;
  /* an end dragged, or the whole line (end -1: from start, as it was) */
  drag: { i: number; end: 0 | 1 | -1; group: string; start?: Pt; base?: Line } | null = null;
  private seq = 0;
  private subs = new Set<() => void>();
  constructor(private host: RaceHost) {}
  on(f: () => void) {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }
  private changed() {
    for (const f of this.subs) f();
    this.host.redraw();
  }
  lines() { return linesOf(this.host.def()); }
  select(i: number) {
    this.sel = i;
    this.changed();
  }
  cancel() {
    this.first = null;
    this.drag = null;
    this.changed();
  }
  snap(p: Pt, e?: Mods): Pt {
    if (e?.altKey) return [Math.round(p[0] * 64) / 64, Math.round(p[1] * 64) / 64];
    return [Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2];
  }
  private set(lines: Line[], group?: string) {
    const d = this.host.def();
    /* laying the course makes it a Race map */
    this.host.commit({ ...withLines(d, lines), ...(lines.length && d.mode !== 'race' ? { mode: 'race' as const } : {}) }, group);
  }
  move(i: number, to: number) {
    const L = [...this.lines()];
    if (i < 0 || i >= L.length || to < 0 || to >= L.length || i === to) return;
    const [x] = L.splice(i, 1);
    L.splice(to, 0, x);
    this.set(L);
    this.sel = to;
    this.changed();
  }
  remove(i = this.sel) {
    const L = this.lines();
    if (i < 0 || i >= L.length) return;
    this.set(L.filter((_, k) => k !== i));
    this.sel = -1;
    this.changed();
  }
  /* the line within a few pixels of p, and which end (if one is close) */
  near(p: Pt): { i: number; end: 0 | 1 | -1 } | null {
    const tol = Math.max(0.25, 8 / this.host.scale());
    const L = this.lines();
    let best: { i: number; end: 0 | 1 | -1 } | null = null, bd = tol;
    L.forEach((l, i) => {
      const e0 = dist(p, [l[0], l[1]]), e1 = dist(p, [l[2], l[3]]);
      if (e0 < bd) { bd = e0; best = { i, end: 0 }; }
      if (e1 < bd) { bd = e1; best = { i, end: 1 }; }
      const s = segDist(p, l);
      if (s < bd) { bd = s; best = { i, end: -1 }; }
    });
    return best;
  }
  onDown(w: Pt, e: Mods) {
    const p = this.snap(w, e);
    if (this.first) {
      if (e.button === 2) return this.cancel();
      if (dist(this.first, p) < 0.5) return this.host.say('A line needs some length: click further away.', true);
      const L = this.lines();
      this.set([...L, [this.first[0], this.first[1], p[0], p[1]]]);
      this.host.say(L.length ? `Checkpoint ${L.length} laid. Click two points for the next one.` : 'Start and finish laid. Now the checkpoints, in order.');
      this.first = null;
      this.sel = L.length;
      return this.changed();
    }
    const n = this.near(w);
    if (n) {
      if (e.button === 2) return this.remove(n.i);
      this.sel = n.i;
      this.drag = n.end >= 0 ? { i: n.i, end: n.end as 0 | 1, group: `race-drag-${++this.seq}` } : { i: n.i, end: -1, group: `race-move-${++this.seq}`, start: p, base: [...this.lines()[n.i]] as Line };
      return this.changed();
    }
    if (e.button === 2) return;
    if (this.lines().length >= RACE_LINES_MAX) return this.host.say(`A course can have ${RACE_LINES_MAX} lines.`, true);
    this.sel = -1;
    this.first = p;
    this.changed();
  }
  onMove(w: Pt, e: Mods) {
    this.hover = this.snap(w, e);
    if (this.drag) {
      const { i, end, group, start, base } = this.drag;
      const p = this.hover;
      if (end < 0 && start && base) {
        const dx = p[0] - start[0], dy = p[1] - start[1];
        if (dx || dy) this.set(this.lines().map((l, k) => (k !== i ? l : [base[0] + dx, base[1] + dy, base[2] + dx, base[3] + dy])), group);
      } else this.set(this.lines().map((l, k) => (k !== i ? l : end === 0 ? [p[0], p[1], l[2], l[3]] : [l[0], l[1], p[0], p[1]])), group);
    }
    this.host.redraw();
  }
  onUp() {
    if (this.drag) {
      this.drag = null;
      this.changed();
    }
  }
  /* true when it used the key */
  onKey(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') {
      if (this.first) return this.cancel(), true;
      if (this.sel >= 0) return this.select(-1), true;
      return false;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel >= 0) {
      this.remove();
      return true;
    }
    return false;
  }
}

/* ---------- on the map ---------- */
/* The course: the start and finish line checkered, each checkpoint dashed with its number in a disc, and the way from
   one to the next as a faint arrow (brighter, with handles, in the Race course tool). */
export function drawRaceOverlay(g: CanvasRenderingContext2D, px: number, def: MapDef, tool: RaceTool | null) {
  const L = linesOf(def);
  if (def.mode !== 'race' && !L.length && !tool?.first) return;
  const lw = Math.max(0.05, 2.5 * px);
  g.save();
  g.lineCap = 'round';
  const mid = (l: Line): Pt => [(l[0] + l[2]) / 2, (l[1] + l[3]) / 2];
  /* the order: arrows from each line to the next (and the last back to the start) */
  if (L.length > 1) {
    g.strokeStyle = `rgba(255,210,63,${tool ? 0.45 : 0.25})`;
    g.lineWidth = lw * 0.7;
    g.setLineDash([lw * 3, lw * 3]);
    for (let i = 0; i < L.length; i++) {
      const a = mid(L[i]), b = mid(L[(i + 1) % L.length]);
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
      g.stroke();
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), s = Math.max(0.2, 7 * px);
      const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
      g.save();
      g.setLineDash([]);
      g.fillStyle = g.strokeStyle;
      g.beginPath();
      g.moveTo(cx + Math.cos(ang) * s, cy + Math.sin(ang) * s);
      g.lineTo(cx + Math.cos(ang + 2.5) * s, cy + Math.sin(ang + 2.5) * s);
      g.lineTo(cx + Math.cos(ang - 2.5) * s, cy + Math.sin(ang - 2.5) * s);
      g.closePath();
      g.fill();
      g.restore();
    }
    g.setLineDash([]);
  }
  L.forEach((l, i) => {
    const sel = tool?.sel === i;
    const len = Math.hypot(l[2] - l[0], l[3] - l[1]) || 1;
    if (i === 0) {
      /* checkered: alternating black and white along it */
      const n = Math.max(2, Math.round(len / 0.35));
      g.lineWidth = Math.max(0.16, 6 * px);
      for (let k = 0; k < n; k++) {
        g.strokeStyle = k % 2 ? '#111' : '#f4f4f4';
        g.beginPath();
        g.moveTo(l[0] + ((l[2] - l[0]) * k) / n, l[1] + ((l[3] - l[1]) * k) / n);
        g.lineTo(l[0] + ((l[2] - l[0]) * (k + 1)) / n, l[1] + ((l[3] - l[1]) * (k + 1)) / n);
        g.stroke();
      }
    } else {
      g.strokeStyle = sel ? '#ffd23f' : 'rgba(255,210,63,0.85)';
      g.lineWidth = lw;
      g.setLineDash([lw * 2.5, lw * 1.6]);
      g.beginPath();
      g.moveTo(l[0], l[1]);
      g.lineTo(l[2], l[3]);
      g.stroke();
      g.setLineDash([]);
    }
    if (sel) {
      g.strokeStyle = '#ffffff';
      g.lineWidth = Math.max(0.03, 1.2 * px);
      g.beginPath();
      g.moveTo(l[0], l[1]);
      g.lineTo(l[2], l[3]);
      g.stroke();
    }
    /* its number in a disc at the middle (S for the start) */
    const [mx, my] = mid(l);
    const r = Math.max(0.32, 10 * px);
    g.fillStyle = i === 0 ? '#111' : sel ? '#ffd23f' : '#2a2210';
    g.strokeStyle = i === 0 ? '#f4f4f4' : '#ffd23f';
    g.lineWidth = Math.max(0.03, 1.5 * px);
    g.beginPath();
    g.arc(mx, my, r, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = i === 0 ? '#f4f4f4' : sel ? '#2a2210' : '#ffd23f';
    g.font = `700 ${r * 1.15}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(i === 0 ? 'S' : String(i), mx, my + r * 0.06);
    /* handles in the tool */
    if (tool) for (const [x, y] of [[l[0], l[1]], [l[2], l[3]]]) {
      const s = Math.max(0.08, (sel ? 4.5 : 3) * px);
      g.fillStyle = sel ? '#ffffff' : 'rgba(255,210,63,0.9)';
      g.strokeStyle = '#0b1020';
      g.fillRect(x - s, y - s, s * 2, s * 2);
      g.strokeRect(x - s, y - s, s * 2, s * 2);
    }
  });
  /* the line being laid, out to the cursor */
  if (tool?.first) {
    const h = tool.hover ?? tool.first;
    g.strokeStyle = '#f2f6ff';
    g.lineWidth = lw;
    g.beginPath();
    g.moveTo(tool.first[0], tool.first[1]);
    g.lineTo(h[0], h[1]);
    g.stroke();
    const s = Math.max(0.08, 4 * px);
    g.fillStyle = '#ffd23f';
    g.fillRect(tool.first[0] - s, tool.first[1] - s, s * 2, s * 2);
  } else if (tool?.hover && !tool.drag) {
    g.fillStyle = 'rgba(255,255,255,0.6)';
    g.beginPath();
    g.arc(tool.hover[0], tool.hover[1], Math.max(0.06, 3 * px), 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/* ---------- the panel ---------- */
const BTN = { height: 24, minWidth: 24, padding: '0 6px', fontSize: 12 } as const;
export function RacePanel({ tool, def }: { tool: RaceTool; def: MapDef }) {
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  const L = linesOf(def);
  return (
    <div className="cad-panel obj-panel" role="dialog" aria-label="Race course" data-testid="race-panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cad-head">
        <FoldBtn />
        <b>Race course</b>
        <p className="muted small cad-hint">
          {tool.first ? 'Click the other end of the line. Esc stops.'
            : L.length ? 'Click two points for the next checkpoint. Click a line to move its ends.'
              : 'Click two points across the track for the start and finish line.'}
        </p>
      </div>
      {def.mode !== 'race' && L.length > 0 && <p className="muted small cad-empty">Set the map’s mode to Race to play it.</p>}
      <div className="cad-sec">
        <div className="cad-sec-h"><b>Lines, in order</b><span className="muted small">{L.length}</span></div>
        {L.length ? (
          <ul className="cad-list" aria-label="Race lines" data-testid="race-lines">
            {L.map((_, i) => (
              <li key={i} className={`cad-li${tool.sel === i ? ' on' : ''}`} onClick={() => tool.select(i)}>
                <span className="cad-li-name">{raceLineLabel(i)}</span>
                <span className="race-li-btns" style={{ display: 'flex', gap: 4, marginLeft: 'auto' }}>
                  <button className="btn sm" style={BTN} disabled={i === 0} aria-label="Earlier" data-tip="Moves this line one earlier in the order racers must cross them." onClick={(e) => { e.stopPropagation(); tool.move(i, i - 1); }}>↑</button>
                  <button className="btn sm" style={BTN} disabled={i === L.length - 1} aria-label="Later" data-tip="Moves this line one later in the order racers must cross them." onClick={(e) => { e.stopPropagation(); tool.move(i, i + 1); }}>↓</button>
                  {i > 0 && <button className="btn sm" style={BTN} data-tip="Makes this line the start and finish; the others keep their order after it." onClick={(e) => { e.stopPropagation(); tool.move(i, 0); }}>Start</button>}
                  <button className="btn sm" style={BTN} aria-label="Delete" data-tip="Removes this line." onClick={(e) => { e.stopPropagation(); tool.remove(i); }}>✕</button>
                </span>
              </li>
            ))}
          </ul>
        ) : <p className="muted small cad-empty">None yet.</p>}
        {L.length === 1 && <p className="muted small cad-empty">Add at least one checkpoint.</p>}
      </div>
    </div>
  );
}

/* the tool's icon: a checkered flag */
export function IRace({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 21V4" />
      <path d="M5 4h13l-2 4 2 4H5" />
      <path d="M9 4v8M13 4v8M5 8h13" strokeWidth={1.2} />
    </svg>
  );
}
