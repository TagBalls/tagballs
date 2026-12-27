/* The Height tool (key H): smooth terrain on a top-down map (MapDef.terrain, shared/terrain.ts).

 Brushes: Raise and Lower (drag; right-click or Alt lowers with Raise), Smooth, and Flatten (to the height where the
 stroke starts). Size with [ and ]. Stamps (shared/terrain.ts stamp): Hill, Ridge, Crater, Wedge, Quarter pipe, Mesa
 and Half-pipe placed with a click, each with a size, a width (the long ones), a height (below 0 digs) and a turn (R),
 added to the ground or set (the ground under it becomes the shape on the level at its middle); a preview follows the
 cursor, and with symmetry on the other side gets its mirror. Box shapes: Hill, Bowl, Halfpipe and Bank around: drag a
 box and the shape fills it (a bowl raises its rim and a bank the box's edge, so they work on flat ground). A whole
 stroke, stamp or shape is one undo step.
 While the tool is on, the map is tinted by height (blue low, orange high) with the corner levels under the brush, over
 the game's own hillshade and contour lines. Playtest plays the terrain as the game does. */
import { useEffect, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { PRESET_NAMES, STAMPS, STAMP_NAMES, STAMP_WIDE, TERRAIN, brush, fitTerrain, heightAt, levelsOf, preset, rowsOf, stamp, stampDeltas, stampOutline, terrainOf, type Brush, type Levels, type StampOpts, type TerrainPreset, type TerrainStamp } from '../../shared/terrain';
import { FoldBtn } from './panelFold';

interface HeightHost {
  def: () => MapDef;
  commit: (next: MapDef, group?: string) => void;
  say: (text: string, err?: boolean) => void;
  redraw: () => void;
  scale: () => number;
  /* the editor's symmetry (M): a stamp's mirror goes on the other side too */
  sym?: () => 'none' | 'mirror' | 'rotate';
}
type Pt = [number, number];
interface Mods { shiftKey: boolean; altKey: boolean; button?: number }
type HeightMode = Brush | TerrainPreset | TerrainStamp;
const HEIGHT_BRUSHES: Brush[] = ['raise', 'lower', 'smooth', 'flatten'];
const HEIGHT_SHAPES: TerrainPreset[] = ['hill', 'bowl', 'halfpipe', 'bank'];
const isStamp = (m: HeightMode): m is TerrainStamp => (STAMPS as string[]).includes(m);
const BRUSH_NAMES: Record<Brush, string> = { raise: 'Raise', lower: 'Lower', smooth: 'Smooth', flatten: 'Flatten' };
const sizeOf = (def: MapDef) => ({ w: Math.max(0, ...def.tiles.map((r) => r.length)), h: def.tiles.length });
/* hover tips (editorTips.tsx) */
const BRUSH_TIPS: Record<Brush, string> = {
  raise: 'Drag to build the ground up under the brush. Right-click or Alt lowers instead.', lower: 'Drag to dig the ground down under the brush.',
  smooth: 'Drag to even out bumps and sharp edges.', flatten: 'Drag to level the ground out to the height where the stroke starts.',
};
const STAMP_TIPS: Record<TerrainStamp, string> = {
  'st-hill': 'Click to place a round hill.', 'st-ridge': 'Click to place a long hill with rounded ends.', 'st-crater': 'Click to place a round rim curving up from a flat middle, like a small bowl.',
  'st-wedge': 'Click to place a straight ramp rising the way it\'s turned.', 'st-quarter': 'Click to place a ramp curving up to nearly upright, with a short deck on top. Put its back to a wall.',
  'st-mesa': 'Click to place a round hill with a flat top.', 'st-channel': 'Click to place two curved ramps facing each other with a flat bottom between, like a skate half-pipe.',
};
const SHAPE_TIPS: Record<TerrainPreset, string> = {
  hill: 'Drag a box and a round hill fills it.', bowl: 'Drag a box for a round bowl: a rim that curves down to a flat middle. Works on flat ground.',
  halfpipe: 'Drag a box for two curved ramps facing each other across its short side.', bank: 'Drag a box and its edge curves up all round, like a rink.',
};
/* terrain can go on top-down maps with one layer only */
const heightAllowed = (def: MapDef) => !def.gravity && !def.layers?.length;

export class HeightTool {
  mode: HeightMode = 'raise';
  /* brush radius in tiles, how many levels a dab moves, and a shape's height in levels */
  size = 2;
  strength = 1;
  height = 8;
  /* a stamp's length and width (tiles), height (levels, below 0 digs), turn (degrees) and whether it sets the ground */
  stampSize = 8;
  stampWidth = 4;
  stampHeight = 6;
  turn = 0;
  setGround = false;
  hover: Pt | null = null;
  /* a stroke under way: its levels (edited in place), the flatten level, where the last dab went, its undo group */
  private stroke: { L: Levels; to: number; last: Pt; group: string; lower: boolean } | null = null;
  /* a shape's box being dragged, in tiles */
  box: { a: Pt; b: Pt } | null = null;
  private seq = 0;
  private subs = new Set<() => void>();
  constructor(private host: HeightHost) {}
  on(f: () => void) {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }
  private changed() {
    for (const f of this.subs) f();
    this.host.redraw();
  }
  set(p: Partial<Pick<HeightTool, 'mode' | 'size' | 'strength' | 'height' | 'stampSize' | 'stampWidth' | 'stampHeight' | 'turn' | 'setGround'>>) {
    Object.assign(this, p);
    this.changed();
  }
  cancel() {
    this.stroke = null;
    this.box = null;
    this.changed();
  }
  /* the height level of the nearest corner */
  levelAt(p: Pt) {
    const d = this.host.def(), { w, h } = sizeOf(d);
    const x = Math.max(0, Math.min(w, Math.round(p[0]))), y = Math.max(0, Math.min(h, Math.round(p[1])));
    return levelsOf(d.terrain, w, h).v[y * (w + 1) + x];
  }
  private apply(L: Levels) {
    const d = this.host.def();
    const rows = rowsOf(L);
    this.host.commit({ ...d, terrain: rows }, this.stroke?.group);
  }
  private dab(p: Pt) {
    const s = this.stroke!;
    const kind: Brush = this.mode === 'raise' && s.lower ? 'lower' : (this.mode as Brush);
    if (brush(s.L, kind, p[0], p[1], this.size, this.strength, s.to)) this.apply(s.L);
    s.last = p;
  }
  /* the stamp at p as it stands, and its mirror with symmetry on (none when it lands on itself) */
  stampsAt(p: Pt): StampOpts[] {
    const d = this.host.def(), { w, h } = sizeOf(d);
    const o: StampOpts = { kind: this.mode as TerrainStamp, x: p[0], y: p[1], size: this.stampSize, width: this.stampWidth, height: this.stampHeight, turn: this.turn, set: this.setGround };
    const sym = this.host.sym?.() ?? 'none';
    if (sym === 'none') return [o];
    const m: StampOpts = sym === 'mirror' ? { ...o, x: w - o.x, turn: 180 - o.turn } : { ...o, x: w - o.x, y: h - o.y, turn: o.turn + 180 };
    return Math.hypot(m.x - o.x, m.y - o.y) < 0.01 && ((m.turn - o.turn) % 360 + 360) % 360 === 0 ? [o] : [o, m];
  }
  onDown(p: Pt, e: Mods) {
    const d = this.host.def();
    if (!heightAllowed(d)) return this.host.say('Terrain is for top-down maps with one layer.', true);
    const { w, h } = sizeOf(d);
    this.hover = p;
    if (isStamp(this.mode)) {
      const L = levelsOf(d.terrain ? fitTerrain(d.terrain, w, h) : undefined, w, h);
      const at = this.stampsAt(p);
      if (!stamp(L, at)) return this.host.say(this.stampHeight < 0 ? 'Nothing to dig: raise the ground first.' : 'No change there.');
      this.host.commit({ ...d, terrain: rowsOf(L) }, `height:${++this.seq}`);
      this.host.say(`${STAMP_NAMES[this.mode]} added${at.length > 1 ? ', and its mirror' : ''}.`);
      return this.changed();
    }
    if ((HEIGHT_SHAPES as string[]).includes(this.mode)) {
      const c: Pt = [Math.floor(p[0]), Math.floor(p[1])];
      this.box = { a: c, b: c };
      return this.changed();
    }
    const L = levelsOf(d.terrain ? fitTerrain(d.terrain, w, h) : undefined, w, h);
    this.stroke = { L, to: this.levelAt(p), last: p, group: `height:${++this.seq}`, lower: e.button === 2 || e.altKey };
    this.dab(p);
  }
  onMove(p: Pt, e: Mods) {
    this.hover = p;
    if (this.box) {
      this.box.b = [Math.floor(p[0]), Math.floor(p[1])];
      return this.changed();
    }
    const s = this.stroke;
    if (s) {
      /* a dab every third of the brush along the drag */
      const step = Math.max(0.3, this.size * 0.35), dd = Math.hypot(p[0] - s.last[0], p[1] - s.last[1]);
      for (let k = 1; k * step <= dd; k++) {
        const t = (k * step) / dd;
        this.dab([s.last[0] + (p[0] - s.last[0]) * t, s.last[1] + (p[1] - s.last[1]) * t]);
      }
    }
    void e;
    /* (the panel shows the height under the cursor) */
    this.changed();
  }
  onUp() {
    if (this.box) {
      const d = this.host.def(), { w, h } = sizeOf(d);
      const L = levelsOf(d.terrain ? fitTerrain(d.terrain, w, h) : undefined, w, h);
      const { a, b } = this.box;
      preset(L, this.mode as TerrainPreset, a[0], a[1], b[0], b[1], this.height);
      this.box = null;
      this.host.commit({ ...d, terrain: rowsOf(L) }, `height:${++this.seq}`);
      this.host.say(`${PRESET_NAMES[this.mode as TerrainPreset]} added.`);
    }
    this.stroke = null;
    this.changed();
  }
  onKey(e: KeyboardEvent): boolean {
    if (e.key === '[' || e.key === ']') {
      this.set({ size: Math.max(0.5, Math.min(8, this.size + (e.key === ']' ? 0.5 : -0.5))) });
      return true;
    }
    if ((e.key === 'r' || e.key === 'R') && isStamp(this.mode) && !e.ctrlKey && !e.metaKey) {
      this.set({ turn: (((this.turn + (e.shiftKey ? -15 : 15)) % 360) + 360) % 360 });
      return true;
    }
    if (e.key === 'Escape' && (this.box || this.stroke)) {
      this.cancel();
      return true;
    }
    return false;
  }
  clear() {
    const d = this.host.def();
    if (!d.terrain) return;
    this.host.commit({ ...d, terrain: undefined }, `height:${++this.seq}`);
    this.host.say('Terrain cleared.');
    this.changed();
  }
}

/* ---------- the overlay: height tint, the brush, a shape's box ---------- */
const tint = (u: number) => {
  /* blue (low) through teal and sand to orange (high) */
  const stops = [[40, 90, 200], [40, 170, 170], [220, 200, 110], [240, 120, 40]];
  const x = Math.max(0, Math.min(0.9999, u)) * (stops.length - 1), i = Math.floor(x), f = x - i;
  return stops[i].map((c, k) => Math.round(c + (stops[i + 1][k] - c) * f));
};
export function drawHeightOverlay(g: CanvasRenderingContext2D, px: number, def: MapDef, tool: HeightTool | null, view: { x0: number; y0: number; x1: number; y1: number }) {
  const T = terrainOf(def);
  const { w, h } = sizeOf(def);
  g.save();
  if (T && tool) {
    /* the height tint, half a tile at a time */
    const x0 = Math.max(0, Math.floor(view.x0)), y0 = Math.max(0, Math.floor(view.y0)), x1 = Math.min(w, Math.ceil(view.x1)), y1 = Math.min(h, Math.ceil(view.y1));
    const top = Math.max(T.top, 1);
    for (let y = y0; y < y1; y += 0.5) for (let x = x0; x < x1; x += 0.5) {
      const [r, gg, b] = tint(heightAt(T, x + 0.25, y + 0.25) / top);
      g.fillStyle = `rgba(${r},${gg},${b},0.32)`;
      g.fillRect(x, y, 0.5 + px, 0.5 + px);
    }
  }
  if (tool?.hover && heightAllowed(def)) {
    const [hx, hy] = tool.hover;
    if (isStamp(tool.mode)) {
      /* the stamp's preview: each corner it changes tinted by how much (orange up, blue down), its outline, an arrow
         the way it's turned */
      const d = def, { w: W, h: H } = sizeOf(d);
      const L = levelsOf(d.terrain ? fitTerrain(d.terrain, W, H) : undefined, W, H);
      const at = tool.stampsAt([hx, hy]);
      const top = Math.max(1, Math.abs(tool.stampHeight));
      for (const o of at) {
        for (const [i, dv] of stampDeltas(L, o)) {
          const was = L.v[i], now = Math.max(0, Math.min(TERRAIN.maxLevel, was + dv)), k = (now - was) / top;
          if (Math.abs(k) < 0.04) continue;
          const x = i % L.cw, y = (i - x) / L.cw;
          g.fillStyle = k > 0 ? `rgba(255,150,40,${Math.min(0.75, 0.15 + k * 0.6)})` : `rgba(60,140,255,${Math.min(0.75, 0.15 - k * 0.6)})`;
          g.beginPath();
          g.arc(x, y, 0.18 + Math.min(1, Math.abs(k)) * 0.22, 0, Math.PI * 2);
          g.fill();
        }
        const pts = stampOutline(o);
        g.strokeStyle = '#ffd23f';
        g.lineWidth = 2 * px;
        g.setLineDash([6 * px, 4 * px]);
        g.beginPath();
        pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.closePath();
        g.stroke();
        g.setLineDash([]);
        const a = (o.turn * Math.PI) / 180, r = Math.min(o.size / 2, 2.5);
        g.beginPath();
        g.moveTo(o.x, o.y);
        g.lineTo(o.x + Math.cos(a) * r, o.y + Math.sin(a) * r);
        g.stroke();
      }
    } else if (tool.box) {
      const { a, b } = tool.box;
      const bx = Math.min(a[0], b[0]), by = Math.min(a[1], b[1]), bw = Math.abs(a[0] - b[0]) + 1, bh = Math.abs(a[1] - b[1]) + 1;
      g.strokeStyle = '#ffd23f';
      g.lineWidth = 2 * px;
      g.setLineDash([6 * px, 4 * px]);
      g.strokeRect(bx, by, bw, bh);
      g.setLineDash([]);
    } else if ((HEIGHT_BRUSHES as string[]).includes(tool.mode)) {
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.lineWidth = 1.5 * px;
      g.beginPath();
      g.arc(hx, hy, tool.size, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = 'rgba(0,0,0,0.5)';
      g.lineWidth = px;
      g.beginPath();
      g.arc(hx, hy, tool.size + 1.5 * px, 0, Math.PI * 2);
      g.stroke();
    }
    /* the corner levels round the cursor, when zoomed in enough to read them */
    if (1 / px >= 22) {
      const L = levelsOf(def.terrain, w, h);
      g.font = `600 ${11 * px}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const r = Math.ceil((tool.box ? 0 : isStamp(tool.mode) ? 0 : tool.size) + 1);
      for (let y = Math.max(0, Math.round(hy) - r); y <= Math.min(h, Math.round(hy) + r); y++) for (let x = Math.max(0, Math.round(hx) - r); x <= Math.min(w, Math.round(hx) + r); x++) {
        const v = Math.round(L.v[y * (w + 1) + x]);
        g.fillStyle = 'rgba(0,0,0,0.55)';
        g.fillText(String(v), x + px, y + px);
        g.fillStyle = v ? '#fff' : 'rgba(255,255,255,0.5)';
        g.fillText(String(v), x, y);
      }
    }
  }
  g.restore();
}

/* ---------- the panel ---------- */
const BTN = { height: 26, padding: '0 8px', fontSize: 12 } as const;
export function HeightPanel({ tool, def }: { tool: HeightTool; def: MapDef }) {
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  const ok = heightAllowed(def);
  const T = terrainOf(def);
  const shape = (HEIGHT_SHAPES as string[]).includes(tool.mode);
  const st = isStamp(tool.mode);
  const under = tool.hover && T ? heightAt(T, tool.hover[0], tool.hover[1]) : 0;
  return (
    <div className="cad-panel obj-panel" role="dialog" aria-label="Height" data-testid="height-panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cad-head">
        <FoldBtn />
        <b>Height</b>
        <p className="muted small cad-hint">
          {!ok ? 'Terrain is for top-down maps with one layer.'
            : st ? 'Click to place. R turns it.'
            : shape ? 'Drag a box for the shape.'
              : tool.mode === 'raise' ? 'Drag to raise. Right-click lowers. [ ] size.'
                : tool.mode === 'flatten' ? 'Drag to level out to where you start.'
                  : 'Drag over the ground. [ ] size.'}
        </p>
      </div>
      {ok && (
        <>
          <div className="cad-sec">
            <div className="cad-sec-h"><b>Brush</b></div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {HEIGHT_BRUSHES.map((b) => <button key={b} className={`btn sm${tool.mode === b ? ' primary' : ''}`} style={BTN} data-testid={`height-${b}`} aria-pressed={tool.mode === b} data-tip={BRUSH_TIPS[b]} onClick={() => tool.set({ mode: b })}>{BRUSH_NAMES[b]}</button>)}
            </div>
          </div>
          <div className="cad-sec">
            <div className="cad-sec-h"><b>Stamps</b></div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {STAMPS.map((p) => <button key={p} className={`btn sm${tool.mode === p ? ' primary' : ''}`} style={BTN} data-testid={`height-${p}`} aria-pressed={tool.mode === p} data-tip={STAMP_TIPS[p]} onClick={() => tool.set({ mode: p })}>{STAMP_NAMES[p]}</button>)}
            </div>
          </div>
          <div className="cad-sec">
            <div className="cad-sec-h"><b>Box shapes</b></div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {HEIGHT_SHAPES.map((p) => <button key={p} className={`btn sm${tool.mode === p ? ' primary' : ''}`} style={BTN} data-testid={`height-${p}`} aria-pressed={tool.mode === p} data-tip={SHAPE_TIPS[p]} onClick={() => tool.set({ mode: p })}>{PRESET_NAMES[p]}</button>)}
            </div>
          </div>
          <div className="cad-sec">
            {st ? (
              <>
                <label className="cad-row" data-tip={STAMP_WIDE.has(tool.mode as TerrainStamp) ? 'How long it is along its turn, in tiles.' : 'How wide it is across, in tiles.'}>
                  <span>{STAMP_WIDE.has(tool.mode as TerrainStamp) ? 'Length' : 'Size'}</span>
                  <input type="range" min={2} max={24} step={1} value={tool.stampSize} data-testid="stamp-size" onChange={(e) => tool.set({ stampSize: Number(e.target.value) })} />
                  <span className="muted small">{tool.stampSize}</span>
                </label>
                {STAMP_WIDE.has(tool.mode as TerrainStamp) && (
                  <label className="cad-row" data-tip="How wide it is across its turn, in tiles.">
                    <span>Width</span>
                    <input type="range" min={1} max={16} step={1} value={tool.stampWidth} data-testid="stamp-width" onChange={(e) => tool.set({ stampWidth: Number(e.target.value) })} />
                    <span className="muted small">{tool.stampWidth}</span>
                  </label>
                )}
                <label className="cad-row" data-tip="How high it rises, in tiles. Below 0 digs down instead (never below flat ground).">
                  <span>Height</span>
                  <input type="range" min={-20} max={20} step={1} value={tool.stampHeight} data-testid="stamp-height" onChange={(e) => tool.set({ stampHeight: Number(e.target.value) })} />
                  <span className="muted small">{(tool.stampHeight * TERRAIN.step).toFixed(2)}</span>
                </label>
                <label className="cad-row" data-tip="Which way it points, clockwise from right. A wedge and a quarter pipe rise that way · R">
                  <span>Turn</span>
                  <input type="range" min={0} max={345} step={15} value={tool.turn} data-testid="stamp-turn" onChange={(e) => tool.set({ turn: Number(e.target.value) })} />
                  <span className="muted small">{tool.turn}°</span>
                </label>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button className={`btn sm${!tool.setGround ? ' primary' : ''}`} style={BTN} data-testid="stamp-add" aria-pressed={!tool.setGround} data-tip="Adds the shape on top of the ground already there, so it follows the hills under it." onClick={() => tool.set({ setGround: false })}>Add</button>
                  <button className={`btn sm${tool.setGround ? ' primary' : ''}`} style={BTN} data-testid="stamp-set" aria-pressed={tool.setGround} data-tip="Replaces the ground under it with the shape, built up from the level at its middle." onClick={() => tool.set({ setGround: true })}>Set</button>
                </div>
              </>
            ) : shape ? (
              <label className="cad-row" data-tip="How high the shape rises, in tiles.">
                <span>Height</span>
                <input type="range" min={1} max={20} step={1} value={tool.height} onChange={(e) => tool.set({ height: Number(e.target.value) })} />
                <span className="muted small">{(tool.height * TERRAIN.step).toFixed(2)}</span>
              </label>
            ) : (
              <>
                <label className="cad-row" data-tip="The brush's radius, in tiles · [ and ]">
                  <span>Size</span>
                  <input type="range" min={0.5} max={8} step={0.5} value={tool.size} onChange={(e) => tool.set({ size: Number(e.target.value) })} />
                  <span className="muted small">{tool.size}</span>
                </label>
                {tool.mode !== 'smooth' && tool.mode !== 'flatten' && (
                  <label className="cad-row" data-tip="How much each dab raises or lowers, in quarter-tile steps.">
                    <span>Strength</span>
                    <input type="range" min={1} max={4} step={1} value={tool.strength} onChange={(e) => tool.set({ strength: Number(e.target.value) })} />
                    <span className="muted small">{tool.strength}</span>
                  </label>
                )}
              </>
            )}
          </div>
          <div className="cad-sec">
            <p className="muted small cad-empty">{T ? `Here: ${under.toFixed(2)} tiles up. Highest: ${T.top.toFixed(2)}.` : 'Flat so far.'}</p>
            {def.terrain && <button className="btn sm" style={BTN} data-testid="height-clear" data-tip="Removes all terrain: the whole map goes back to flat ground." onClick={() => tool.clear()}>Flatten all</button>}
          </div>
        </>
      )}
    </div>
  );
}

/* the tool's icon: two hills */
export function IHeight({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 19c3 0 4-9 8-9s4 6 6 6 3-4 6-4" />
      <path d="M2 21h20" strokeWidth={1.2} />
    </svg>
  );
}
