/* The editor's light parts of its four big tools (cadTool, objectTool, contraptionTool, artTool): the palette's
   icons and lists, the tools' rail icons, and the contraptions drawn on the map under every tool. Editor.tsx draws
   these at once; each tool's own file loads the first time it's used (editor/toolLoad.ts). */
import { memo, useEffect, useRef } from 'react';
import type { MapDef } from '../../shared/map';
import type { ObjKind } from '../../shared/objects';
import { CT, bodyOf, contraptionsOf, partsOf, reachOf, type Contraption, type CtKind } from '../../shared/simData/contraptions';
import { ARROWS_TILT_LIVE } from '../../shared/arrowsTiltLive';
import { drawContraptions } from '../game/contraptionArt';
import { drawFeatureIdle } from '../game/render';
import { drawObjectIcon } from '../game/objectArt';
import { drawCannonIcon } from '../game/pieceArt';
import type { CtTool } from './contraptionTool';

/* ---------- free objects (objectTool.tsx) ---------- */

export const KIND_ORDER: ObjKind[] = ['conveyor', 'fan', 'spring', 'boost', 'kicker', 'rail', 'band', 'bumper', 'gate', 'magnet', 'block', 'anvil', 'portal', 'cannon', 'spike', 'blackhole', 'whitehole', 'powerup', 'lowg', 'flip', 'water', 'sign',
  /* the hazards pack (shared/traps.ts) */
  'laser', 'trap', 'saw', 'crusher', 'platform', 'mfloor',
  /* map balls (shared/spares.ts) */
  'ball',
  /* item pads (shared/items.ts) */
  'item',
  /* tilt switches (shared/tiltSwitch.ts), while ARROWS_TILT_LIVE */
  ...(ARROWS_TILT_LIVE ? (['tilt'] as const) : [])];
export const FEATURE_OF: Partial<Record<ObjKind, string>> = { boost: 'boost', bumper: 'bumper', blackhole: 'spike', whitehole: 'whitehole', portal: 'portal', powerup: 'powerup' };

export const KindIcon = memo(function KindIcon({ kind }: { kind: ObjKind }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), S = 26;
    c.width = c.height = S * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(S * dpr * 0.8, 0, 0, S * dpr * 0.8, S * dpr * 0.1, S * dpr * 0.1);
    g.fillStyle = '#1b2236';
    g.fillRect(0, 0, 1, 1);
    const f = FEATURE_OF[kind];
    if (kind === 'spike') {
      g.fillStyle = '#ff3b5c';
      g.beginPath();
      for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2, rr = i % 2 ? 0.24 : 0.36; g.lineTo(0.5 + Math.cos(a) * rr, 0.5 + Math.sin(a) * rr); }
      g.fill();
    } else if (kind === 'cannon') drawCannonIcon(g, 0.5, 0.5, 1);
    else if (f) drawFeatureIdle(g, { type: f, team: 0, x: 0, y: 0, cx: 0.5, cy: 0.5, hole: kind === 'blackhole' });
    else drawObjectIcon(g, kind, 0.5, 0.5);
  }, [kind]);
  return <canvas ref={ref} style={{ width: 26, height: 26, borderRadius: 6 }} aria-hidden />;
});

/* the tool's icon: a turned square over a dot grid (placed anywhere, at any angle) */
export function IObjects({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" aria-hidden>
      <path d="M12 4.5 18.5 9 15 16.5 7.5 15 5.5 8z" />
      <path d="M12 4.5v-2M18.5 9l2-1" strokeLinecap="round" />
      <circle cx="5" cy="20" r="1" fill="currentColor" stroke="none" /><circle cx="12" cy="20" r="1" fill="currentColor" stroke="none" /><circle cx="19" cy="20" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

/* ---------- contraptions (contraptionTool.tsx) ---------- */

export const CT_ORDER: CtKind[] = ['spinner', 'pendulum', 'turnstile', 'flap', 'slider', 'crate', 'glass', 'tramp', 'seesaw', 'bridge', 'dropper', 'launcher', 'catapult'];

/* the palette group's entries (Editor.tsx shows them under "Contraptions") */
export const CT_PALETTE = CT_ORDER.map((k) => ({ id: k, name: CT[k].name, tip: CT[k].tip, gravity: !!CT[k].gravity }));


export const CtIcon = memo(function CtIcon({ kind, size = 26 }: { kind: CtKind; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = cv.height = size * dpr;
    const g = cv.getContext('2d')!;
    g.fillStyle = '#1b2236';
    g.fillRect(0, 0, cv.width, cv.height);
    /* one of the kind in the middle of a little room, drawn as the game would */
    const c: Contraption = { id: 'i', kind, x: 10, y: 10, angle: kind === 'pendulum' ? 90 : kind === 'flap' ? 60 : kind === 'spinner' ? -30 : kind === 'turnstile' ? 20 : 0, ...(kind === 'bridge' ? { ex: 16, ey: 10, segs: 5, len: 1.12 } : {}) };
    const parts = kind === 'bridge' ? [] : partsOf(bodyOf(c));
    const reach = kind === 'bridge' ? 3.5 : kind === 'launcher' ? 1.3 : Math.max(1, reachOf(parts));
    const S = (size * dpr) / (reach * 2.3);
    const cx = kind === 'bridge' ? 13 : kind === 'flap' ? 10 + reach * 0.25 : kind === 'launcher' ? 9.8 : 10, cy = kind === 'pendulum' ? 10 + reach * 0.55 : kind === 'flap' ? 10 + reach * 0.4 : 10;
    g.setTransform(S, 0, 0, S, (size * dpr) / 2 - cx * S, (size * dpr) / 2 - cy * S);
    const tiles = Array.from({ length: 20 }, () => '.'.repeat(20));
    const fake = { def: { contraptions: [c], tiles }, grid: tiles.map((r) => r.split('')), gravity: 0, w: 20, h: 20 } as never;
    drawContraptions(g, fake, undefined, 0, { wall: '#6a7aa0', wallTop: '#8e9cc0', wallEdge: '#2c3449', light: false, red: '#ff3b55' }, () => true, 0);
  }, [kind, size]);
  return <canvas ref={ref} style={{ width: size, height: size, borderRadius: 6 }} aria-hidden />;
});

/* the contraptions themselves (every tool shows them), at their start pose or turning when the preview runs */
/* (canon: the map itself, not the editor's layer view; only those on the layer being edited) */
export function drawCtMap(g: CanvasRenderingContext2D, canon: MapDef, layer: number, tool: CtTool | null, light: boolean) {
  const all = contraptionsOf(canon);
  if (!all.length) return;
  const t = tool?.tick() ?? 0;
  drawContraptions(g, all, undefined, t, { wall: light ? '#8f9bb3' : '#4b5878', wallTop: light ? '#b8c2d6' : '#6a7aa0', wallEdge: light ? '#5d6884' : '#2c3449', light, red: '#ff3b55' }, () => true, performance.now() / 1000, layer);
}

/* ---------- map art (artTool.tsx) ---------- */

/* the tool's icon: a brush over a wavy stroke */
/* the Decor tool (decorTool.tsx): a lamp post by a bush */
/* the Hints tool: an arrow over a dashed route */
export function IHints({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 20c3-1 4-4 7-5s5 0 8-3" strokeDasharray="2.2 2.6" />
      <path d="M12 3v8M8.5 6.5L12 3l3.5 3.5" />
    </svg>
  );
}
export function IDecor({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M7 21V6c0-1.5 1-2.5 2.5-2.5S12 4.5 12 6" />
      <path d="M10.5 7h3" />
      <path d="M4 21h16" />
      <path d="M14 21c-.5-3 1-5 3-5s3.5 2 3 5" />
    </svg>
  );
}
export function IArt({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 18c2-3 4-3 6-1s4 2 6-1" />
      <path d="M14 11l6-7 1 1-6 7" />
      <path d="M14 11c-1.5 0-2.5 1-2.5 2.5S10 16 9 16c2 1 6 0 5-5z" fill="currentColor" stroke="none" />
    </svg>
  );
}
