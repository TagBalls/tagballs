/* The 3D camera widget, under the minimap on the right: which way the camera faces
   and how far it tilts, buttons to turn, tilt, zoom and reset it (Free camera, the 'manual' view), and a one-line hint with your own keys and
   mouse. The hint fades after a few seconds without camera use and comes back on hover or a view switch. Settings >
   Display > Camera > Camera controls: Show, Hint only, Hide. While mouse look holds the mouse, a small crosshair marks
   the middle of the screen (the aim). Behind CAM3D_MORE_LIVE (cam3dLive.ts). */
import { useEffect, useRef, useState } from 'react';
import { keyLabel, setSettings, useSettings } from '../../lib/settings';
import { PITCH_MAX, PITCH_MIN, orbit } from './orbit';
import { LOOK_TILT_ANGLE, LOOK_TILT_LABEL, LOOK_TILT_ORDER, lookOn, nextLookTilt, type LookTilt } from './cam3dMore';
import type { View3DMode } from './view3d';
import './camWidget.css';

/* the hint stays this long after the camera last moved (or the view changed, or the mouse left the widget) */
const HINT_MS = 4000;

const KEY_GLYPH: Record<string, string> = { Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`', Backslash: '\\' };
const keyName = (code: string) => KEY_GLYPH[code] ?? keyLabel(code);

interface CamWidgetProps {
  /* the 3D view drawing now (null: none, the widget hides) */
  mode: View3DMode | null;
  /* the chase and first person facing (map frame) */
  heading: () => number;
  /* mouse look: holding the mouse now, and when it last moved the view */
  look: () => { locked: boolean; usedAt: number };
  /* the , . keys turn the free camera here (the game; replays use the keys for themselves) */
  keys?: boolean;
  /* mouse look can take the free camera (the game; replays keep the left drag for panning it) */
  manualLook?: boolean;
  /* a change brings the hint back (the game's phase: it shows again as play starts after the countdown) */
  wake?: unknown;
}

export function CamWidget({ mode, heading, look, keys = true, manualLook = true, wake }: CamWidgetProps) {
  const s = useSettings();
  const show = s.camControls ?? 'show';
  const [locked, setLocked] = useState(false);
  const [hover, setHover] = useState(false);
  const cone = useRef<SVGGElement>(null);
  const tilt = useRef<SVGGElement>(null);
  const hint = useRef<HTMLDivElement>(null);
  const shownAt = useRef(0);
  /* a view switch brings the hint back */
  useEffect(() => {
    shownAt.current = performance.now();
  }, [mode, show, wake, s.lookTilt]);
  useEffect(() => {
    if (hover) shownAt.current = performance.now();
  }, [hover]);
  /* each frame: the dial and the tilt gauge, the hint's fade, and whether mouse look holds the mouse */
  useEffect(() => {
    if (!mode) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const l = look();
      if (l.locked !== locked) setLocked(l.locked);
      const yaw = mode === 'manual' ? orbit.yaw : heading() + (l.locked ? 0 : orbit.lookYaw);
      /* (the dial draws north up: the map's yaw -90° points up the screen) */
      cone.current?.setAttribute('transform', `rotate(${((yaw + Math.PI / 2) * 180) / Math.PI} 32 32)`);
      if (tilt.current) {
        tilt.current.setAttribute('transform', `rotate(${(-orbit.pitch * 180) / Math.PI} 6 34)`);
      }
      const used = Math.max(orbit.usedAt, l.usedAt, shownAt.current);
      const on = hover || performance.now() - used < HINT_MS;
      hint.current?.classList.toggle('off', !on);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mode, locked, hover, heading, look]);

  if (!mode || (mode !== 'manual' && mode !== 'chase' && mode !== 'first')) return null;
  const lookable = lookOn(s.mouseLook, mode) && (manualLook || mode !== 'manual');
  /* (the free camera's middle is your ball itself: no crosshair there) */
  const cross = locked && lookable && mode !== 'manual' ? <div className="cam-cross" aria-hidden /> : null;
  if (show === 'hide') return cross;

  const k = s.keys;
  /* the turn keys as bound (none bound: left out) */
  const turnKeys = keys ? [k.camLeft[0], k.camRight[0]].filter(Boolean) : [];
  const turnPart = turnKeys.length ? <>{turnKeys.map((c) => <kbd key={c}>{keyName(c)}</kbd>)} turn</> : null;
  /* mouse look's tilt (third person and free camera): free or held at a preset, with the Tilt key when bound */
  const tilt3 = lookable && mode !== 'first' ? ((s.lookTilt ?? 'free') as LookTilt) : null;
  const held = !!tilt3 && tilt3 !== 'free';
  const tiltKey = keys ? k.camTilt?.[0] : undefined;
  const tiltPart = tilt3 ? <>{tiltKey && <kbd>{keyName(tiltKey)}</kbd>} Tilt: {LOOK_TILT_LABEL[tilt3]}</> : null;
  const parts: React.ReactNode[] = mode === 'manual'
    ? lookable && locked ? [held ? 'Mouse turns round you' : 'Mouse turns the camera', tiltPart, 'Wheel zooms', <><kbd>Esc</kbd> frees it</>]
      : lookable ? ['Click to turn with the mouse', tiltPart, 'Right-drag turns', 'Wheel zooms', turnPart]
      : ['Right-drag turns', 'Wheel zooms', turnPart, 'Double right-click resets']
    : !lookable ? ['Hold right mouse to look around']
    : locked ? [held ? 'Mouse turns round you' : 'Mouse looks around', tiltPart, <><kbd>Esc</kbd> frees it</>]
    : ['Click to look with the mouse', tiltPart, <><kbd>Esc</kbd> frees it</>];
  /* one line each */
  const hintEl = (
    <div ref={hint} className="cam-hint" role="status">
      {parts.filter(Boolean).map((p, i) => <span key={i} className="cam-part">{p}</span>)}
    </div>
  );
  if (show === 'hint') return <>{cross}<div className="cam-w hint-only">{hintEl}</div></>;

  /* Manual's buttons: press to step, hold to keep going */
  const hold = (fn: (dt: number) => void, step: () => void) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      /* (no focus: Space must stay the game's) */
      e.preventDefault();
      if (e.button !== 0) return;
      step();
      const el = e.currentTarget;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* (a synthetic pointer) */
      }
      let last = performance.now(), raf = 0, held = false;
      const begin = setTimeout(() => {
        held = true;
        last = performance.now();
        const go = (now: number) => {
          fn(Math.min(0.05, (now - last) / 1000));
          last = now;
          raf = requestAnimationFrame(go);
        };
        raf = requestAnimationFrame(go);
      }, 260);
      const stop = () => {
        clearTimeout(begin);
        if (held) cancelAnimationFrame(raf);
        el.removeEventListener('pointerup', stop);
        el.removeEventListener('pointercancel', stop);
        el.removeEventListener('lostpointercapture', stop);
      };
      el.addEventListener('pointerup', stop);
      el.addEventListener('pointercancel', stop);
      el.addEventListener('lostpointercapture', stop);
    },
  });
  const mouseLookBtn = (
    <button
      className={`cam-chip${lookable ? ' on' : ''}`}
      aria-pressed={lookable}
      title="Click the game, then the mouse turns your view"
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => {
        const m = s.mouseLook ?? 'off';
        if (mode === 'first') setSettings({ mouseLook: m === 'off' ? 'first' : 'off' });
        /* (third person and free camera take the mouse only with All) */
        else setSettings({ mouseLook: m === 'both' ? 'first' : 'both' });
      }}
    >
      Mouse look
    </button>
  );

  return (
    <>
      {cross}
      <div className={`cam-w${locked ? ' locked' : ''}`} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} onContextMenu={(e) => e.preventDefault()}>
        <div className="cam-panel">
          <div className={`cam-dial${mode === 'manual' ? ' pad' : ''}`} title="Facing (north up)">
            {/* the camera's facing from above, north up */}
            <svg viewBox="0 0 64 64" aria-hidden>
              <circle cx="32" cy="32" r="24" className="cam-ring" />
              <text x="32" y="15" className="cam-n">N</text>
              <g ref={cone}>
                <path d="M32 32 L24.5 17.9 A16 16 0 0 1 39.5 17.9 Z" className="cam-cone" />
                <circle cx="32" cy="32" r="3.2" className="cam-eye" />
              </g>
            </svg>
            {mode === 'manual' && (
              <>
                <button className="cam-arrow l" title="Turn left" aria-label="Turn left" {...hold((dt) => orbit.rotate(-2.1 * dt, 0), () => orbit.rotate(-0.12, 0))}>◀</button>
                <button className="cam-arrow r" title="Turn right" aria-label="Turn right" {...hold((dt) => orbit.rotate(2.1 * dt, 0), () => orbit.rotate(0.12, 0))}>▶</button>
                {/* (a held tilt: a step to the next preset up or down) */}
                <button className="cam-arrow u" title="Higher" aria-label="Higher" {...(held ? hold(() => {}, () => stepTilt(s.lookTilt, 1)) : hold((dt) => orbit.rotate(0, 1.1 * dt), () => orbit.rotate(0, 0.07)))}>▲</button>
                <button className="cam-arrow d" title="Lower" aria-label="Lower" {...(held ? hold(() => {}, () => stepTilt(s.lookTilt, -1)) : hold((dt) => orbit.rotate(0, -1.1 * dt), () => orbit.rotate(0, -0.07)))}>▼</button>
              </>
            )}
          </div>
          {mode === 'manual' ? (
            <>
              <div className="cam-mid">
                {/* the tilt from the side: the camera on its arc over the floor */}
                {/* (with mouse look: a click steps the tilt, Free then the presets, marked on the arc; right click back) */}
                <svg className={`cam-tilt${tilt3 ? ' pick' : ''}${held ? ' held' : ''}`} viewBox="0 0 40 40" aria-hidden onPointerDown={(e) => e.preventDefault()} onClick={() => tilt3 && setSettings({ lookTilt: nextLookTilt(tilt3) })} onContextMenu={(e) => tilt3 && setSettings({ lookTilt: nextLookTilt(tilt3, -1) })}>
                  <title>{tilt3 ? `Tilt: ${LOOK_TILT_LABEL[tilt3]}` : 'Tilt'}</title>
                  <path d={`M6 34 L36 34`} className="cam-floor" />
                  <path d={arc(PITCH_MIN, PITCH_MAX)} className="cam-arc" />
                  {tilt3 && LOOK_TILT_ORDER.slice(1).map((t) => <path key={t} d={tick(LOOK_TILT_ANGLE[t as Exclude<LookTilt, 'free'>].manual)} className={`cam-tick${t === tilt3 ? ' on' : ''}`} />)}
                  <g ref={tilt}>
                    <path d="M6 34 L32 34" className="cam-ray" />
                    <circle cx="32" cy="34" r="3.4" className="cam-eye" />
                  </g>
                </svg>
                {/* mouse look for this view (All), off again keeps it for first person */}
                {manualLook && (
                  <button className={`cam-look${lookable ? ' on' : ''}`} title="Mouse look: click the game, then the mouse turns the camera" aria-label="Mouse look" aria-pressed={lookable} onPointerDown={(e) => e.preventDefault()} onClick={() => setSettings({ mouseLook: lookable ? 'first' : 'both' })}>
                    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden><rect x="4" y="1.5" width="8" height="13" rx="4" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M8 4v3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
                  </button>
                )}
              </div>
              <div className="cam-btns">
                <button title="Zoom in" aria-label="Zoom in" {...hold((dt) => orbit.zoomBy(Math.exp(-1.2 * dt)), () => orbit.zoomBy(1 / 1.1))}>+</button>
                <button title="Zoom out" aria-label="Zoom out" {...hold((dt) => orbit.zoomBy(Math.exp(1.2 * dt)), () => orbit.zoomBy(1.1))}>−</button>
                <button title="Reset camera" aria-label="Reset camera" onPointerDown={(e) => e.preventDefault()} onClick={() => orbit.reset()}>⟲</button>
              </div>
            </>
          ) : (
            <div className="cam-side">
              <span className="cam-label">{mode === 'first' ? 'First person' : 'Third person'}</span>
              {mouseLookBtn}
              {/* mouse look's tilt here: a click steps it (Free, Low, Mid, High, Overhead), a right click goes back */}
              {tilt3 && (
                <button className={`cam-chip cam-tiltchip${held ? ' on' : ''}`} title="Mouse look tilt" onPointerDown={(e) => e.preventDefault()} onClick={() => setSettings({ lookTilt: nextLookTilt(tilt3) })} onContextMenu={() => setSettings({ lookTilt: nextLookTilt(tilt3, -1) })}>
                  Tilt: {LOOK_TILT_LABEL[tilt3]}
                </button>
              )}
            </div>
          )}
        </div>
        {hintEl}
      </div>
    </>
  );
}

/* a held tilt's step from the widget's up and down arrows: the next preset that way, staying held (Low to Overhead) */
function stepTilt(t: LookTilt | undefined, dir: 1 | -1) {
  const i = LOOK_TILT_ORDER.indexOf(t ?? 'free');
  const j = Math.max(1, Math.min(LOOK_TILT_ORDER.length - 1, i + dir));
  if (j !== i) setSettings({ lookTilt: LOOK_TILT_ORDER[j] });
}
/* a preset's mark on the gauge's arc: a short tick outward from radius 26 */
function tick(a: number) {
  const p = (r: number) => `${(6 + Math.cos(a) * r).toFixed(2)} ${(34 - Math.sin(a) * r).toFixed(2)}`;
  return `M${p(23.5)} L${p(28.5)}`;
}
/* the gauge's arc, from the lowest tilt to the highest, round the floor point (6, 34) at radius 26 */
function arc(a0: number, a1: number) {
  const p = (a: number) => `${(6 + Math.cos(a) * 26).toFixed(2)} ${(34 - Math.sin(a) * 26).toFixed(2)}`;
  return `M${p(a0)} A26 26 0 0 0 ${p(a1)}`;
}
