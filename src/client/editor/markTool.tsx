/* Mode pieces in the editor (MapDef.marks, shared/minis/marks.ts): the spots a mini-game reads from the map, such as
 the hill for King of the hill, ball spots, targets, chair pads, serve spots and the puck spot. Pick a piece in the
 palette's Mode pieces section, click the map to place it (it snaps to tile middles; Alt: half tiles), drag one to
 move it, right-click or Delete to remove it. Team pieces (targets, serve spots) take the team picked in the panel.
 Drawn with every tool on a mini-game map. */
import { memo, useEffect, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { MARKS, MARKS_MAX, type MarkKind, type ModeMark } from '../../shared/minis/marks';
import { GOAL_SIZE, goalBoxes } from '../../shared/goal';
import { GOAL_ON } from '../../shared/goalLive';
import { drawGoalBox } from '../game/modes/goalArt';
import { FoldBtn } from './panelFold';

interface MarkHost {
  def: () => MapDef;
  commit: (next: MapDef, group?: string) => void;
  say: (text: string, err?: boolean) => void;
  redraw: () => void;
  scale: () => number;
}
type Pt = [number, number];
interface Mods { altKey: boolean; button?: number }

const marksIn = (def: MapDef): ModeMark[] => def.marks ?? [];
const withMarks = (def: MapDef, list: ModeMark[]): MapDef => ({ ...def, marks: list.length ? list : undefined });

export class MarkTool {
  kind: MarkKind = 'hill';
  team: 1 | 2 = 1;
  sel = -1;
  hover: Pt | null = null;
  /* the pointer is on a piece: a click picks it (to change or drag), so no ghost of the next one */
  over = false;
  drag: { i: number; group: string } | null = null;
  /* a Goal being sized: dragged out from the tile it was placed on (shared/goal.ts) */
  sizing: { i: number; cx: number; cy: number; group: string } | null = null;
  private seq = 0;
  private subs = new Set<() => void>();
  constructor(private host: MarkHost) {}
  on(f: () => void) {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }
  private changed() {
    for (const f of this.subs) f();
    this.host.redraw();
  }
  arm(k: MarkKind) {
    this.kind = k;
    this.sel = -1;
    this.changed();
  }
  setTeam(t: 1 | 2) {
    this.team = t;
    this.changed();
  }
  cancel() {
    this.drag = null;
    this.sel = -1;
    this.changed();
  }
  snap(p: Pt, e?: Mods): Pt {
    if (e?.altKey) return [Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2];
    return [Math.floor(p[0]) + 0.5, Math.floor(p[1]) + 0.5];
  }
  /* the piece under p, or -1 (the Pointer picks with it) */
  nearAt(p: Pt) { return this.near(p); }
  private near(p: Pt) {
    const tol = Math.max(0.35, 10 / this.host.scale());
    let bi = -1, bd = tol;
    marksIn(this.host.def()).forEach((m, i) => {
      const d = Math.hypot(m.x - p[0], m.y - p[1]);
      if (d < bd) { bd = d; bi = i; }
    });
    /* (a Goal: anywhere on its box) */
    if (bi < 0) marksIn(this.host.def()).forEach((m, i) => {
      if (bi < 0 && m.k === 'goal' && Math.abs(p[0] - m.x) <= (m.w ?? 1) / 2 && Math.abs(p[1] - m.y) <= (m.h ?? 1) / 2) bi = i;
    });
    return bi;
  }
  remove(i = this.sel) {
    const L = marksIn(this.host.def());
    if (i < 0 || i >= L.length) return;
    this.host.commit(withMarks(this.host.def(), L.filter((_, k) => k !== i)));
    this.sel = -1;
    this.changed();
  }
  onDown(w: Pt, e: Mods) {
    const i = this.near(w);
    if (i >= 0) {
      if (e.button === 2) return this.remove(i);
      this.sel = i;
      this.drag = { i, group: `mark-drag-${++this.seq}` };
      return this.changed();
    }
    if (e.button === 2) return;
    const L = marksIn(this.host.def());
    if (L.length >= MARKS_MAX) return this.host.say(`A map can have ${MARKS_MAX} mode pieces.`, true);
    const [x, y] = this.snap(w, e);
    const m: ModeMark = { k: this.kind, x, y, ...(MARKS[this.kind].team ? { team: this.team } : {}) };
    let next = withMarks(this.host.def(), [...L, m]);
    /* the first Goal on a flag map makes it a Reach the goal map (Map > Win by) */
    if (m.k === 'goal' && GOAL_ON && !next.goal && (next.mode === 'ctf' || next.mode === 'nf')) {
      next = { ...next, goal: {}, holdWin: undefined };
      this.host.say('Win by: Reach the goal.');
    }
    const group = `mark-size-${++this.seq}`;
    this.host.commit(next, group);
    this.sel = L.length;
    /* (drag on to make it bigger) */
    if (m.k === 'goal') this.sizing = { i: L.length, cx: Math.floor(w[0]), cy: Math.floor(w[1]), group };
    this.changed();
  }
  onMove(w: Pt, e: Mods) {
    this.hover = this.snap(w, e);
    this.over = this.near(w) >= 0;
    if (this.sizing) {
      /* a box of whole tiles from the first tile to this one */
      const { i, cx, cy, group } = this.sizing;
      const tx = Math.floor(w[0]), ty = Math.floor(w[1]);
      const x0 = Math.min(cx, tx), x1 = Math.max(cx, tx) + 1, y0 = Math.min(cy, ty), y1 = Math.max(cy, ty) + 1;
      const bw = Math.min(GOAL_SIZE.hi, x1 - x0), bh = Math.min(GOAL_SIZE.hi, y1 - y0);
      this.host.commit(withMarks(this.host.def(), marksIn(this.host.def()).map((m, k) => (k === i ? { ...m, x: x0 + bw / 2, y: y0 + bh / 2, w: bw === 1 ? undefined : bw, h: bh === 1 ? undefined : bh } : m))), group);
    } else if (this.drag) {
      const [x, y] = this.hover;
      const { i, group } = this.drag;
      this.host.commit(withMarks(this.host.def(), marksIn(this.host.def()).map((m, k) => (k === i ? { ...m, x, y } : m))), group);
    }
    this.host.redraw();
  }
  onUp() {
    if (this.sizing) {
      this.sizing = null;
      this.changed();
    }
    if (this.drag) {
      this.drag = null;
      this.changed();
    }
  }
  /* a Goal's box, from the panel (tiles) */
  resize(i: number, bw: number, bh: number) {
    const clamp = (v: number) => Math.round(Math.max(GOAL_SIZE.lo, Math.min(GOAL_SIZE.hi, v)) * 2) / 2;
    const W = clamp(bw), H = clamp(bh);
    this.host.commit(withMarks(this.host.def(), marksIn(this.host.def()).map((m, k) => (k === i ? { ...m, w: W === 1 ? undefined : W, h: H === 1 ? undefined : H } : m))));
    this.changed();
  }
  onKey(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.sel >= 0) return this.cancel(), true;
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel >= 0) return this.remove(), true;
    return false;
  }
}

/* a piece's mark: a disc in its color with a small glyph, a team ring for team pieces */
function drawMark(g: CanvasRenderingContext2D, m: Pick<ModeMark, 'k' | 'x' | 'y' | 'team' | 'w' | 'h'>, r: number, sel = false) {
  const meta = MARKS[m.k];
  /* a Goal is its pad (game/modes/goalArt.ts), outlined white when picked; a coin its coin */
  if (m.k === 'goal') {
    const [b] = goalBoxes({ marks: [m as ModeMark] });
    drawGoalBox(g, b);
    if (sel) {
      g.save();
      g.strokeStyle = '#ffffff';
      g.lineWidth = Math.max(0.04, r * 0.18);
      g.setLineDash([r * 0.5, r * 0.3]);
      g.strokeRect(b.x0 - 0.06, b.y0 - 0.06, b.x1 - b.x0 + 0.12, b.y1 - b.y0 + 0.12);
      g.restore();
    }
    return;
  }
  g.save();
  if (m.k === 'hill' || m.k === 'target') {
    /* rings show their size: the hill's 2.6 tiles, a house's 2 */
    const R = m.k === 'hill' ? 2.6 : 2;
    g.fillStyle = `${meta.color}22`;
    g.strokeStyle = `${meta.color}aa`;
    g.lineWidth = Math.max(0.04, r * 0.15);
    g.setLineDash([r * 0.5, r * 0.35]);
    g.beginPath();
    g.arc(m.x, m.y, R, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.setLineDash([]);
  }
  g.fillStyle = meta.color;
  g.strokeStyle = sel ? '#ffffff' : '#0b1020';
  g.lineWidth = Math.max(0.03, r * (sel ? 0.22 : 0.14));
  g.beginPath();
  g.arc(m.x, m.y, r, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  if (m.team) {
    g.strokeStyle = m.team === 1 ? '#ff5468' : '#4aa3ff';
    g.lineWidth = Math.max(0.04, r * 0.25);
    g.beginPath();
    g.arc(m.x, m.y, r * 1.3, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = '#0b1020';
  g.font = `700 ${r * 1.15}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(GLYPH[m.k] ?? '•', m.x, m.y + r * 0.06);
  g.restore();
}
const GLYPH: Partial<Record<MarkKind, string>> = { hill: 'H', ball: '●', target: '◎', hoop: 'O', core: '◆', coin: '$', pin: 'I', pad: '▣', serve: 'S', puck: 'P', boost: '↑', boostbig: '⇑', goal: 'G' };

/* every piece on the map (brighter, with the one under the cursor, in the tool) */
export function drawMarkOverlay(g: CanvasRenderingContext2D, px: number, def: MapDef, tool: MarkTool | null) {
  const L = marksIn(def);
  if (!L.length && !tool) return;
  const r = Math.max(0.26, 9 * px);
  g.save();
  if (!tool) g.globalAlpha = 0.85;
  L.forEach((m, i) => drawMark(g, m, r, tool?.sel === i));
  if (tool?.hover && !tool.drag && !tool.sizing && !tool.over) {
    g.globalAlpha = 0.45;
    drawMark(g, { k: tool.kind, x: tool.hover[0], y: tool.hover[1], team: MARKS[tool.kind].team ? tool.team : undefined }, r);
  }
  g.restore();
}

/* the palette's icon for a piece */
export const MarkIcon = memo(function MarkIcon({ k, size = 26 }: { k: MarkKind; size?: number }) {
  const meta = MARKS[k];
  /* a Goal: a checkered pad with a pennant */
  if (k === 'goal') return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden>
      <rect x="3" y="3" width="20" height="20" rx="2" fill="#f5f7f0" stroke={meta.color} strokeWidth="2" />
      {[0, 1, 2, 3].flatMap((y) => [0, 1, 2, 3].filter((x) => (x + y) % 2).map((x) => <rect key={`${x}-${y}`} x={4 + x * 4.5} y={4 + y * 4.5} width="4.5" height="4.5" fill="#1a2230" opacity="0.55" />))}
      <path d="M13 20V6" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M13.5 6q4 1 6.5 3q-2.5 2-6.5 3z" fill={meta.color} stroke="#0b1020" strokeWidth="0.8" />
    </svg>
  );
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden>
      {(k === 'hill' || k === 'target') && <circle cx="13" cy="13" r="11.5" fill={`${meta.color}33`} stroke={meta.color} strokeDasharray="3 2" />}
      <circle cx="13" cy="13" r="7" fill={meta.color} stroke="#0b1020" strokeWidth="1.2" />
      <text x="13" y="16.5" textAnchor="middle" fontSize="9" fontWeight="700" fill="#0b1020">{GLYPH[k]}</text>
    </svg>
  );
});

/* the floating panel while the tool is on: which piece, its team, how many there are */
export function MarkPanel({ tool, def, kinds }: { tool: MarkTool; def: MapDef; kinds: MarkKind[] }) {
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  const L = marksIn(def);
  const meta = MARKS[tool.kind];
  return (
    <div className="cad-panel obj-panel" role="dialog" aria-label="Mode pieces" data-testid="mark-panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cad-head">
        <FoldBtn />
        <b>Mode pieces</b>
        <p className="muted small cad-hint">Click to place a {meta.name.toLowerCase()}. Drag to move, right-click to remove.</p>
      </div>
      <div className="cad-sec">
        <div className="seg cad-seg" role="group" aria-label="Piece">
          {kinds.map((k) => <button key={k} className={tool.kind === k ? 'on' : ''} data-tip={`${MARKS[k].tip} Click the map to place one.`} onClick={() => tool.arm(k)}>{MARKS[k].name}</button>)}
        </div>
        {meta.team && (
          <div className="seg cad-seg" role="group" aria-label="Team">
            <button className={tool.team === 1 ? 'on' : ''} data-tip={`The next ${meta.name.toLowerCase()} you place is red's.`} onClick={() => tool.setTeam(1)}>Red</button>
            <button className={tool.team === 2 ? 'on' : ''} data-tip={`The next ${meta.name.toLowerCase()} you place is blue's.`} onClick={() => tool.setTeam(2)}>Blue</button>
          </div>
        )}
        <p className="muted small cad-empty">{meta.tip}</p>
        {/* a picked Goal's box, in tiles */}
        {L[tool.sel]?.k === 'goal' && (
          <div className="cad-row" data-testid="goal-size">
            <label data-tip="How wide the goal box is, in tiles, from 0.5 to 60.">Width<input type="number" min={GOAL_SIZE.lo} max={GOAL_SIZE.hi} step={0.5} value={L[tool.sel].w ?? 1} onChange={(e) => tool.resize(tool.sel, Number(e.target.value) || 1, L[tool.sel].h ?? 1)} /></label>
            <label data-tip="How tall the goal box is, in tiles, from 0.5 to 60.">Height<input type="number" min={GOAL_SIZE.lo} max={GOAL_SIZE.hi} step={0.5} value={L[tool.sel].h ?? 1} onChange={(e) => tool.resize(tool.sel, L[tool.sel].w ?? 1, Number(e.target.value) || 1)} /></label>
          </div>
        )}
      </div>
      <div className="cad-sec">
        <div className="cad-sec-h"><b>On this map</b><span className="muted small">{L.length}</span></div>
        {L.length ? (
          <ul className="cad-list" data-testid="mark-list">
            {L.map((m, i) => (
              <li key={i} className={`cad-li${tool.sel === i ? ' on' : ''}`}>
                <span className="cad-li-name">{MARKS[m.k].name}{m.team ? (m.team === 1 ? ' · red' : ' · blue') : ''}</span>
                <button className="btn sm" style={{ height: 24, padding: '0 6px', fontSize: 12 }} aria-label="Delete" data-tip="Removes this piece. Right-clicking it on the map does the same." onClick={() => tool.remove(i)}>✕</button>
              </li>
            ))}
          </ul>
        ) : <p className="muted small cad-empty">None yet.</p>}
      </div>
    </div>
  );
}
