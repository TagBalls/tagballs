import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { parseMap, type MapCell, type MapDef, type ParsedMap } from '../../shared/map';
import { cellKey, linkPartners, mapLinks } from '../../shared/mapLinks';
import { PIECE, piecesOf } from '../../shared/simData/pieces';
import { useRender } from '../game/renderLoad';
import { drawLinks, PORTAL_COLOR, WIRE_COLOR } from '../game/linkDraw';
import { drawTrackOverlay } from '../editor/trackTool';
import { drawRaceOverlay } from '../editor/raceTool';
import { drawMapPieces } from './mapPreviewDraw';
import { IconPlus, IconX } from './icons';
import './mapViewer.css';

type RenderMod = typeof import('../game/render');
const LINKS_KEY = 'tb.mapView.links';
const readLinks = () => {
  try {
    return localStorage.getItem(LINKS_KEY) === '1';
  } catch {
    return false;
  }
};
/* chunk size in tiles for a resolution (pixels per tile): at most 64 tiles and 1024 pixels a side */
const chunkTiles = (P: number) => Math.max(8, Math.min(64, Math.floor(1024 / P)));
/* pixels a chunk cache may hold, all levels together (about 128 MB) */
const CACHE_PX = 32e6;
const MAX_TILE_PX = 96;

interface View { s: number; ox: number; oy: number }
interface Chunk { c: HTMLCanvasElement; px: number; used: number }

export default function MapViewer({ def, name, thumb, onClose }: { def: MapDef; name: string; thumb: HTMLCanvasElement | null; onClose: () => void }) {
  const r = useRender(false);
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [links, setLinks] = useState(readLinks);
  const linksRef = useRef(links);
  const m = useMemo<ParsedMap | null>(() => {
    try {
      return parseMap(def);
    } catch {
      return null;
    }
  }, [def]);
  const L = useMemo(() => mapLinks(def), [def]);
  /* what the overlay shows on this map, for the legend */
  const has = useMemo(() => {
    const f = m?.features ?? [];
    const pc = m ? piecesOf(m) : null;
    return {
      wires: L.wires.length > 0,
      pairs: L.pairs.length > 0,
      trips: L.trips.length > 0,
      tracks: (def.tracks ?? []).length > 0,
      spawns: f.some((q) => q.type === 'spawn') || (def.spawnZones ?? []).length > 0,
      gates: f.some((q) => q.type === 'gate' && q.team),
      ways: !!(pc && (pc.cannons.length || pc.springs.some((q) => q.ux !== undefined) || pc.fans.some((q) => q.ux !== undefined) || pc.kickers?.length)) || f.some((q) => q.dir),
      race: (def.race?.lines ?? []).length > 0,
    };
  }, [m, L, def]);
  const counts = useMemo(() => {
    const f = m?.features ?? [];
    const n = (t: string) => f.filter((q) => q.type === t).length;
    const part = (k: number, one: string, many: string) => (k ? `${k} ${k === 1 ? one : many}` : '');
    return [part(n('flag'), 'flag', 'flags'), part(n('portal'), 'portal', 'portals'), part(n('boost'), 'boost', 'boosts')].filter(Boolean);
  }, [m]);

  /* the drawing state, outside React: the view, the chunks, the hovered link */
  const st = useRef({ v: { s: 1, ox: 0, oy: 0 } as View, fit: { s: 1, ox: 0, oy: 0 } as View, fitted: true, W: 0, H: 0, dpr: 1, chunks: new Map<string, Chunk>(), pixels: 0, raf: 0, draws: 0, made: 0, focus: null as string | null, partners: [] as MapCell[], tick: 0 });

  /* focus inside on open, back to what opened it on close; the page behind doesn't scroll */
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const html = document.documentElement, ov = html.style.overflow;
    html.style.overflow = 'hidden';
    return () => {
      html.style.overflow = ov;
      was?.focus?.();
    };
  }, []);
  /* Esc closes; Tab stays inside */
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !box.current) return;
      const els = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled])')];
      if (!els.length) return;
      const i = els.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) {
        e.preventDefault();
        els[els.length - 1].focus();
      } else if (!e.shiftKey && (i === els.length - 1 || i < 0)) {
        e.preventDefault();
        els[0].focus();
      }
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [onClose]);

  /* ---------- drawing ---------- */
  /* (through a ref: listeners set up once still draw with the latest code and drawing module) */
  const frameRef = useRef<() => void>(() => {});
  const want = () => {
    const S = st.current;
    if (!S.raf) S.raf = requestAnimationFrame(() => frameRef.current());
  };
  const frame = () => {
    const S = st.current;
    S.raf = 0;
    S.tick++;
    const c = cv.current;
    if (!c || !m || !r) return;
    const { v, dpr } = S;
    const P = Math.min(128, 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(1, v.s * dpr) - 1e-6))));
    const T = chunkTiles(P);
    /* the chunks in view */
    const vx0 = Math.max(0, Math.floor(-v.ox / v.s)), vy0 = Math.max(0, Math.floor(-v.oy / v.s));
    const vx1 = Math.min(m.w, Math.ceil((S.W - v.ox) / v.s)), vy1 = Math.min(m.h, Math.ceil((S.H - v.oy) / v.s));
    const need: [number, number][] = [];
    for (let j = Math.floor(vy0 / T); j * T < vy1; j++) for (let i = Math.floor(vx0 / T); i * T < vx1; i++) need.push([i, j]);
    /* draw the missing ones nearest the middle first, a few milliseconds' worth a frame */
    const cx = (S.W / 2 - v.ox) / v.s / T, cy = (S.H / 2 - v.oy) / v.s / T;
    need.sort((a, b) => Math.hypot(a[0] + 0.5 - cx, a[1] + 0.5 - cy) - Math.hypot(b[0] + 0.5 - cx, b[1] + 0.5 - cy));
    const t0 = performance.now();
    let missing = 0;
    for (const [i, j] of need) {
      const k = `${P}:${i}:${j}`;
      const ch = S.chunks.get(k);
      if (ch) {
        ch.used = S.tick;
        continue;
      }
      if (performance.now() - t0 > 7 && S.made) {
        missing++;
        continue;
      }
      makeChunk(r, m, P, T, i, j, k);
    }
    /* the picture: the page's thumbnail under everything, then any level's chunks, coarse first, then this level's */
    const g = c.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.imageSmoothingEnabled = true;
    const X = (x: number) => Math.round((v.ox + x * v.s) * dpr), Y = (y: number) => Math.round((v.oy + y * v.s) * dpr);
    if (thumb && thumb.width && missing) g.drawImage(thumb, X(0), Y(0), X(m.w) - X(0), Y(m.h) - Y(0));
    const levels = new Set<number>();
    if (missing) for (const ch of S.chunks.values()) levels.add(ch.px);
    for (const lp of [...levels].filter((q) => q !== P).sort((a, b) => a - b)) {
      const lt = chunkTiles(lp);
      for (let j = Math.floor(vy0 / lt); j * lt < vy1; j++) for (let i = Math.floor(vx0 / lt); i * lt < vx1; i++) {
        const ch = S.chunks.get(`${lp}:${i}:${j}`);
        if (ch) g.drawImage(ch.c, X(i * lt), Y(j * lt), X(Math.min(m.w, (i + 1) * lt)) - X(i * lt), Y(Math.min(m.h, (j + 1) * lt)) - Y(j * lt));
      }
    }
    for (const [i, j] of need) {
      const ch = S.chunks.get(`${P}:${i}:${j}`);
      if (ch) g.drawImage(ch.c, X(i * T), Y(j * T), X(Math.min(m.w, (i + 1) * T)) - X(i * T), Y(Math.min(m.h, (j + 1) * T)) - Y(j * T));
    }
    if (linksRef.current) drawOverlay(g, r, m, v, dpr);
    S.draws++;
    c.dataset.draws = String(S.draws);
    c.dataset.chunks = String(S.made);
    c.dataset.view = `${v.s.toFixed(4)},${v.ox.toFixed(1)},${v.oy.toFixed(1)}`;
    c.dataset.ready = missing ? '0' : '1';
    if (missing) want();
    else evict();
  };
  frameRef.current = frame;
  const makeChunk = (r: RenderMod, m: ParsedMap, P: number, T: number, i: number, j: number, k: string) => {
    const S = st.current;
    const x0 = i * T, y0 = j * T, x1 = Math.min(m.w, x0 + T), y1 = Math.min(m.h, y0 + T);
    const c = document.createElement('canvas');
    c.width = (x1 - x0) * P;
    c.height = (y1 - y0) * P;
    const g = c.getContext('2d')!;
    r.drawStatic(g, m, P, false, { x0, y0, x1, y1 });
    g.setTransform(P, 0, 0, P, -x0 * P, -y0 * P);
    drawMapPieces(r, g, m, P, P >= 8, (x, y) => x >= x0 - 2 && y >= y0 - 2 && x <= x1 + 2 && y <= y1 + 2);
    S.chunks.set(k, { c, px: P, used: S.tick });
    S.pixels += c.width * c.height;
    S.made++;
  };
  /* over the cap: the least recently used chunks go, never one in view now */
  const evict = () => {
    const S = st.current;
    if (S.pixels <= CACHE_PX) return;
    const list = [...S.chunks.entries()].sort((a, b) => a[1].used - b[1].used);
    for (const [k, ch] of list) {
      if (S.pixels <= CACHE_PX * 0.75) break;
      if (ch.used === S.tick) continue;
      S.chunks.delete(k);
      S.pixels -= ch.c.width * ch.c.height;
    }
  };

  /* the overlay, in tile units at the screen's resolution */
  const drawOverlay = (g: CanvasRenderingContext2D, r: RenderMod, m: ParsedMap, v: View, dpr: number) => {
    const S = st.current;
    g.save();
    g.setTransform(v.s * dpr, 0, 0, v.s * dpr, v.ox * dpr, v.oy * dpr);
    const px = 1 / v.s;
    const vx0 = -v.ox / v.s - 2, vy0 = -v.oy / v.s - 2, vx1 = (S.W - v.ox) / v.s + 2, vy1 = (S.H - v.oy) / v.s + 2;
    const near = (x: number, y: number, pad = 0) => x >= vx0 - pad && y >= vy0 - pad && x <= vx1 + pad && y <= vy1 + pad;
    const lw = Math.max(0.05, 2 * px);
    const dim = S.focus ? 0.25 : 1;
    g.globalAlpha = dim;
    /* spawns: a ring in the team's color, and how far from it a ball can appear */
    g.setLineDash([]);
    for (const f of m.features) {
      if ((f.layer ?? 0) || !near(f.cx, f.cy, 30)) continue;
      if (f.type === 'spawn') {
        g.strokeStyle = r.teamColor(f.team);
        g.lineWidth = lw;
        g.beginPath();
        g.arc(f.cx, f.cy, 0.45, 0, Math.PI * 2);
        g.stroke();
        if (f.spread) {
          g.setLineDash([lw * 3, lw * 2]);
          g.beginPath();
          g.arc(f.cx, f.cy, f.spread + 0.5, 0, Math.PI * 2);
          g.stroke();
          g.setLineDash([]);
        }
      } else if (f.type === 'gate' && f.team) {
        /* team gates: an edge in their team's color */
        g.strokeStyle = r.teamColor(f.team);
        g.lineWidth = lw * 1.5;
        g.strokeRect(f.x + 0.08, f.y + 0.08, 0.84, 0.84);
      } else if (f.dir) arrow(g, f.cx, f.cy, Math.atan2(f.dir[1], f.dir[0]), 0.7, lw);
    }
    for (const z of m.def.spawnZones ?? []) {
      if (!near(z.x, z.y, z.r)) continue;
      g.strokeStyle = r.teamColor(z.team);
      g.fillStyle = r.teamColor(z.team);
      g.lineWidth = lw;
      g.setLineDash([lw * 3, lw * 2]);
      g.beginPath();
      g.arc(z.x + 0.5, z.y + 0.5, z.r, 0, Math.PI * 2);
      g.globalAlpha = 0.12 * dim;
      g.fill();
      g.globalAlpha = dim;
      g.stroke();
      g.setLineDash([]);
    }
    /* which way pieces send you: cannons' first aim, springs and fans turned some way, kickers, free boosts (above) */
    const pc = piecesOf(m);
    if (pc) {
      for (const q of pc.cannons) if (!q.fl && near(q.cx, q.cy)) arrow(g, q.cx, q.cy, (q.aim0 / PIECE.aimSteps) * Math.PI * 2, 0.9, lw);
      for (const q of pc.springs) if (!q.fl && q.ux !== undefined && near(q.x, q.y)) arrow(g, q.x + 0.5, q.y + 0.5, Math.atan2(q.uy ?? -1, q.ux), 0.7, lw);
      for (const q of pc.fans) if (!q.fl && q.ux !== undefined && near(q.x, q.y)) arrow(g, q.x + 0.5, q.y + 0.5, Math.atan2(q.uy ?? -1, q.ux), 0.7, lw);
      for (const q of pc.kickers ?? []) if (near(q.x, q.y)) arrow(g, q.x + 0.5, q.y + 0.5, (q.dir * Math.PI) / 4, 0.7, lw);
    }
    g.globalAlpha = 1;
    /* tracks and a race's course, as the editor shows them */
    g.globalAlpha = dim;
    drawTrackOverlay(g, px, m.def, null);
    if (m.def.race?.lines?.length) drawRaceOverlay(g, px, m.def, null);
    g.globalAlpha = 1;
    /* wires and portals, with a dot at each end; a hovered one with its partners ringed */
    drawLinks(g, px, m.def, { ends: true, wide: 1.4, focus: S.focus });
    if (S.focus) {
      g.strokeStyle = '#ffffff';
      g.lineWidth = Math.max(0.05, 2 * px);
      const [fx, fy] = S.focus.split(/[,:]/).map(Number);
      for (const p of [[fx, fy] as MapCell, ...S.partners]) {
        g.beginPath();
        g.arc(p[0] + 0.5, p[1] + 0.5, Math.max(0.55, 9 * px), 0, Math.PI * 2);
        g.stroke();
      }
    }
    g.restore();
  };

  /* ---------- the view ---------- */
  const fitView = (): View => {
    const S = st.current;
    if (!m) return S.v;
    const pad = Math.min(24, S.W * 0.03);
    const s = Math.max(0.05, Math.min((S.W - pad * 2) / m.w, (S.H - pad * 2) / m.h));
    return { s, ox: (S.W - m.w * s) / 2, oy: (S.H - m.h * s) / 2 };
  };
  const limits = () => {
    const f = st.current.fit.s;
    return { lo: Math.min(f * 0.6, 1), hi: Math.max(f * 4, MAX_TILE_PX) };
  };
  const setView = (v: View, fitted = false) => {
    const S = st.current;
    const { lo, hi } = limits();
    const s = Math.max(lo, Math.min(hi, v.s));
    /* the map can't leave the window: at least a third of the window keeps some of it */
    let { ox, oy } = v;
    if (m) {
      const mw = m.w * s, mh = m.h * s, kx = Math.min(S.W / 3, mw), ky = Math.min(S.H / 3, mh);
      ox = Math.max(kx - mw, Math.min(S.W - kx, ox));
      oy = Math.max(ky - mh, Math.min(S.H - ky, oy));
    }
    S.v = { s, ox, oy };
    S.fitted = fitted;
    want();
  };
  /* zoom by k about a point on the stage (CSS pixels) */
  const zoomAt = (k: number, px: number, py: number) => {
    const { v } = st.current;
    const { lo, hi } = limits();
    const s = Math.max(lo, Math.min(hi, v.s * k));
    const q = s / v.s;
    setView({ s, ox: px - (px - v.ox) * q, oy: py - (py - v.oy) * q });
  };
  const fit = () => setView((st.current.fit = fitView()), true);

  /* the stage's size: the canvas at the screen's resolution; a fitted view stays fitted */
  useEffect(() => {
    const el = stage.current, c = cv.current;
    if (!el || !c) return;
    /* (another version of the map: its own chunks, fitted again) */
    st.current.chunks.clear();
    st.current.pixels = 0;
    st.current.fitted = true;
    const size = () => {
      const S = st.current;
      const b = el.getBoundingClientRect();
      S.dpr = Math.min(3, window.devicePixelRatio || 1);
      S.W = b.width;
      S.H = b.height;
      c.width = Math.max(1, Math.round(b.width * S.dpr));
      c.height = Math.max(1, Math.round(b.height * S.dpr));
      S.fit = fitView();
      if (S.fitted) S.v = S.fit;
      setView(S.v, S.fitted);
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(st.current.raf);
      st.current.raf = 0;
    };
  }, [m]);
  /* the drawing code arrived, or the switch moved: draw again */
  useEffect(() => {
    linksRef.current = links;
    try {
      localStorage.setItem(LINKS_KEY, links ? '1' : '0');
    } catch {}
    if (!links) {
      st.current.focus = null;
      st.current.partners = [];
    }
    want();
  }, [links, r]);

  /* wheel, drag, pinch, double-click, hover */
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const at = (e: { clientX: number; clientY: number }) => {
      const b = c.getBoundingClientRect();
      return [e.clientX - b.left, e.clientY - b.top] as const;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const [x, y] = at(e);
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-Math.max(-300, Math.min(300, d)) * (e.ctrlKey ? 0.01 : 0.0018)), x, y);
    };
    const ptrs = new Map<number, { x: number; y: number }>();
    let pinch: { d: number; x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      c.setPointerCapture(e.pointerId);
      const [x, y] = at(e);
      ptrs.set(e.pointerId, { x, y });
      c.classList.add('mvw-grab');
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
    };
    const move = (e: PointerEvent) => {
      const [x, y] = at(e);
      const p = ptrs.get(e.pointerId);
      if (!p) {
        hover(x, y);
        return;
      }
      if (ptrs.size === 2 && pinch) {
        p.x = x;
        p.y = y;
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const { v } = st.current;
        setView({ ...v, ox: v.ox + mx - pinch.x, oy: v.oy + my - pinch.y });
        zoomAt(d / pinch.d, mx, my);
        pinch = { d, x: mx, y: my };
        return;
      }
      const { v } = st.current;
      setView({ ...v, ox: v.ox + x - p.x, oy: v.oy + y - p.y });
      p.x = x;
      p.y = y;
    };
    const up = (e: PointerEvent) => {
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (!ptrs.size) c.classList.remove('mvw-grab');
    };
    /* hovering a linked piece (Show links on): its links stand out, its partners ringed */
    const hover = (x: number, y: number) => {
      const S = st.current;
      if (!linksRef.current || !m) return;
      const tx = Math.floor((x - S.v.ox) / S.v.s), ty = Math.floor((y - S.v.oy) / S.v.s);
      const cell = [tx, ty] as MapCell;
      const ps = tx >= 0 && ty >= 0 && tx < m.w && ty < m.h ? linkPartners(L, cell) : [];
      const k = ps.length ? cellKey(cell) : null;
      if (k === S.focus) return;
      S.focus = k;
      S.partners = ps;
      c.classList.toggle('mvw-hot', !!k);
      want();
    };
    const leave = () => {
      const S = st.current;
      if (!S.focus) return;
      S.focus = null;
      S.partners = [];
      c.classList.remove('mvw-hot');
      want();
    };
    const dbl = (e: MouseEvent) => {
      e.preventDefault();
      fit();
    };
    c.addEventListener('wheel', wheel, { passive: false });
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', leave);
    c.addEventListener('dblclick', dbl);
    return () => {
      c.removeEventListener('wheel', wheel);
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', up);
      c.removeEventListener('pointerleave', leave);
      c.removeEventListener('dblclick', dbl);
    };
  }, [m, L]);

  const mid = () => [st.current.W / 2, st.current.H / 2] as const;
  const legend: [string, string, string][] = [
    has.wires ? ['wire', 'Button wires', `rgb(${WIRE_COLOR})`] : null,
    has.pairs ? ['pair', 'Portal pairs', `rgb(${PORTAL_COLOR})`] : null,
    has.trips ? ['trip', 'One-way portals', `rgb(${PORTAL_COLOR})`] : null,
    has.tracks ? ['track', 'Moving pieces’ paths', 'rgb(120,230,255)'] : null,
    has.race ? ['race', 'Race course', 'rgb(255,210,63)'] : null,
    has.spawns ? ['spawn', 'Spawns', '#ff4d6d'] : null,
    has.gates ? ['gate', 'Team gates', '#3fa7ff'] : null,
    has.ways ? ['way', 'Launch ways', '#ffffff'] : null,
  ].filter((x): x is [string, string, string] => !!x);
  /* (on the page's body, over everything: a parent with a transform or filter would hold a fixed layer inside it) */
  return createPortal(
    <div className="mvw-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mvw-box" ref={box} role="dialog" aria-modal="true" aria-label="Map view" tabIndex={-1}>
        <div className="mvw-top">
          <div className="mvw-name">
            <b>{name}</b>
            {m && <span className="mvw-size">{[`${m.w} × ${m.h} tiles`, ...counts].join(' · ')}</span>}
          </div>
          <button type="button" className="mvw-x" aria-label="Close" onClick={onClose}><IconX size={18} /></button>
        </div>
        <div className="mvw-stage" ref={stage}>
          <canvas ref={cv} className="mvw-canvas" data-testid="map-view-canvas" />
          {!m && <p className="mvw-none">This map can't be drawn.</p>}
          {links && (
            <ul className="mvw-legend" data-testid="map-view-legend">
              {legend.length ? legend.map(([k, label, col]) => (
                <li key={k}><i className={`mvw-key mvw-key-${k}`} style={{ color: col }} />{label}</li>
              )) : <li className="mvw-legend-none">No links on this map</li>}
            </ul>
          )}
        </div>
        <div className="mvw-tools">
          <div className="mvw-zoom">
            <button type="button" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.6, ...mid())}><span aria-hidden>−</span></button>
            <button type="button" aria-label="Zoom in" onClick={() => zoomAt(1.6, ...mid())}><IconPlus size={16} /></button>
            <button type="button" className="mvw-fit" onClick={fit}>Fit</button>
          </div>
          <button type="button" role="switch" aria-checked={links} className={`mvw-switch${links ? ' on' : ''}`} onClick={() => setLinks(!links)}>
            <span className="mvw-track" aria-hidden><span /></span>Show links
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* an arrow from (x, y) its way, white with a dark edge */
function arrow(g: CanvasRenderingContext2D, x: number, y: number, a: number, len: number, lw: number) {
  const ex = x + Math.cos(a) * len * 0.5, ey = y + Math.sin(a) * len * 0.5;
  const sx = x - Math.cos(a) * len * 0.5, sy = y - Math.sin(a) * len * 0.5;
  const h = Math.min(0.28, len * 0.45);
  const path = () => {
    g.beginPath();
    g.moveTo(sx, sy);
    g.lineTo(ex, ey);
    g.moveTo(ex - Math.cos(a - 0.55) * h, ey - Math.sin(a - 0.55) * h);
    g.lineTo(ex, ey);
    g.lineTo(ex - Math.cos(a + 0.55) * h, ey - Math.sin(a + 0.55) * h);
  };
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(8,10,20,0.7)';
  g.lineWidth = lw * 2.4;
  path();
  g.stroke();
  g.strokeStyle = '#ffffff';
  g.lineWidth = lw;
  path();
  g.stroke();
  g.restore();
}
