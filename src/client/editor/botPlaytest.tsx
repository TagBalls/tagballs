/* Bot playtest: the editor's Check tab plays one quick bot game on the map being edited (unsaved changes too) and
   shows what happened. It sits beside the quality score and never changes it (that score is static and shared with
   the server's sorts).

   For a "Test with bots" button elsewhere in the editor (e.g. next to the quality breakdown):

     import { requestBotPlaytest } from '../editor/botPlaytest';
     <button onClick={requestBotPlaytest}>Test with bots</button>

   requestBotPlaytest() dispatches the window event BOT_PLAYTEST_EVENT ('tagballs:bot-playtest'); sending that event
   any other way works the same. The editor opens its Check tab on it (useBotPlaytestRequest) and the panel there
   starts a run on the current map, unless one is already running or the map has red problems.

   Mount points in Editor.tsx: <BotPlaytest> in the Check tab, useBotPlaytestRequest() to open the tab,
   useBotPlaytestOverlay() so the canvas redraws when the overlay changes, and drawBotPlaytestOverlay() in draw().
   The game runs in a Web Worker (botPlaytest.worker.ts) so the editor never freezes; results live in this module,
   so they survive switching tabs. */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { MapDef } from '../../shared/map';
import { PLAYTEST_DEFAULTS, clock, readResult, summarize, type PlaytestResult, type Verdict } from './botPlaytestCore';
import { IconBot, IconEye, IconPlay } from '../ui/icons';
import './botPlaytest.css';
import { prefetchRoomRs } from '../game/roomRsPrefetch';
/* (the Rust room's module the run plays on, fetched as the pointer or focus reaches Run) */
const preRoomRs = () => prefetchRoomRs('playtest');

const BOT_PLAYTEST_EVENT = 'tagballs:bot-playtest';

/* ---------- the run, kept outside React so it outlives the tab ---------- */

interface State {
  status: 'idle' | 'running' | 'done' | 'error';
  progress: number;
  result: PlaytestResult | null;
  /* the map the result is for (mapKey) */
  key: string | null;
  show: boolean;
  error: string | null;
}

let state: State = { status: 'idle', progress: 0, result: null, key: null, show: false, error: null };
let worker: Worker | null = null;
let pending = false;
const subs = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  for (const fn of subs) fn();
};
const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => void subs.delete(fn);
};
const snapshot = () => state;

/* What the game depends on: everything but the map's name and words. */
const keys = new WeakMap<MapDef, string>();
function mapKey(def: MapDef) {
  let k = keys.get(def);
  if (k === undefined) {
    const { name: _n, description: _d, author: _a, id: _i, ...rest } = def;
    k = JSON.stringify(rest);
    keys.set(def, k);
  }
  return k;
}

function startRun(def: MapDef) {
  worker?.terminate();
  const key = mapKey(def);
  set({ status: 'running', progress: 0, error: null });
  const w = new Worker(new URL('./botPlaytest.worker.ts', import.meta.url), { type: 'module', name: 'tagballs-playtest' });
  worker = w;
  w.onmessage = (e: MessageEvent<{ t: 'progress'; p: number } | { t: 'done'; result: PlaytestResult } | { t: 'error'; msg: string }>) => {
    if (worker !== w) return;
    const m = e.data;
    if (m.t === 'progress') set({ progress: m.p });
    else {
      w.terminate();
      worker = null;
      if (m.t === 'done') set({ status: 'done', result: m.result, key, progress: 1 });
      else set({ status: state.result ? 'done' : 'error', error: m.msg });
    }
  };
  w.onerror = (e) => {
    if (worker !== w) return;
    w.terminate();
    worker = null;
    set({ status: state.result ? 'done' : 'error', error: e.message || 'The game could not run.' });
  };
  w.postMessage({ t: 'run', def: JSON.parse(JSON.stringify(def)) as MapDef, opts: PLAYTEST_DEFAULTS });
}

function cancelRun() {
  worker?.terminate();
  worker = null;
  set({ status: state.result ? 'done' : 'idle', progress: 0 });
}

/* Opens the editor's Check tab and starts a bot playtest there. Safe to call from anywhere in the editor. */
export function requestBotPlaytest() {
  window.dispatchEvent(new CustomEvent(BOT_PLAYTEST_EVENT));
}
/* the event itself is the request, whoever sends it: the panel picks it up once it's showing */
if (typeof window !== 'undefined') {
  window.addEventListener(BOT_PLAYTEST_EVENT, () => {
    pending = true;
    set({});
  });
}

/* The editor: open the Check tab when a playtest is asked for. */
export function useBotPlaytestRequest(open: () => void) {
  const ref = useRef(open);
  ref.current = open;
  useEffect(() => {
    const on = () => ref.current();
    window.addEventListener(BOT_PLAYTEST_EVENT, on);
    return () => window.removeEventListener(BOT_PLAYTEST_EVENT, on);
  }, []);
}

/* The editor: re-render (and so redraw the canvas) when the overlay or its data changes. */
export function useBotPlaytestOverlay() {
  const s = useSyncExternalStore(subscribe, snapshot);
  return s.show ? s.result : null;
}

/* ---------- the overlay on the editor's canvas ---------- */

let heatImg: { result: PlaytestResult; c: HTMLCanvasElement } | null = null;

/* Heat: blue (a little) to yellow (a lot), on a log scale; unused floor in red. One pixel per tile. */
function heatCanvas(r: PlaytestResult, walls: boolean) {
  const c = document.createElement('canvas');
  c.width = r.w;
  c.height = r.h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(r.w, r.h);
  let max = 1;
  for (const v of r.heat) if (v > max) max = v;
  const lm = Math.log(max + 1);
  for (let k = 0; k < r.w * r.h; k++) {
    const o = k * 4;
    const v = r.heat[k];
    if (r.floor[k] && !v) {
      img.data.set([255, 77, 109, walls ? 255 : 130], o);
    } else if (v) {
      const t = Math.log(v + 1) / lm;
      /* #1d6fd1 → #3fa7ff → #ffd23f */
      const [r0, g0, b0] = t < 0.5 ? [29, 111, 209] : [63, 167, 255];
      const [r1, g1, b1] = t < 0.5 ? [63, 167, 255] : [255, 210, 63];
      const u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
      img.data.set([r0 + (r1 - r0) * u, g0 + (g1 - g0) * u, b0 + (b1 - b0) * u, walls ? 255 : 50 + 110 * t], o);
    } else if (walls) {
      img.data.set([18, 26, 43, 255], o);
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/* Called from the editor's draw(), with the context already in tile units (1 = one tile) and px = one CSS pixel. */
export function drawBotPlaytestOverlay(g: CanvasRenderingContext2D, px: number, w: number, h: number) {
  const r = state.show ? state.result : null;
  if (!r || r.w !== w || r.h !== h) return;
  if (heatImg?.result !== r) heatImg = { result: r, c: heatCanvas(r, false) };
  g.save();
  g.imageSmoothingEnabled = false;
  g.drawImage(heatImg.c, 0, 0, w, h);
  g.imageSmoothingEnabled = true;
  /* stuck spots: a ring and how many times */
  const lw = Math.max(0.08, 2.5 * px);
  g.font = `800 ${Math.max(0.7, 12 * px)}px 'Inter Variable', system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const s of r.stuck) {
    const x = s.x + 0.5, y = s.y + 0.5;
    g.lineWidth = lw * 2;
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.beginPath();
    g.arc(x, y, 1.1, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = lw;
    g.strokeStyle = '#ffd23f';
    g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.75)';
    g.beginPath();
    g.arc(x, y, 0.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffd23f';
    g.fillText(String(s.times), x, y + 0.03);
  }
  g.restore();
}

/* ---------- the panel ---------- */

const VERDICT: Record<Verdict, string> = { good: 'Good', ok: 'OK', bad: 'Problem', none: '' };

function MiniHeat({ r }: { r: PlaytestResult }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const src = heatCanvas(r, true);
    const s = Math.max(1, Math.floor(Math.min(560 / r.w, 360 / r.h)));
    c.width = r.w * s;
    c.height = r.h * s;
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    g.drawImage(src, 0, 0, c.width, c.height);
    for (const p of r.stuck) {
      g.strokeStyle = '#ffd23f';
      g.lineWidth = Math.max(1.5, s * 0.3);
      g.beginPath();
      g.arc((p.x + 0.5) * s, (p.y + 0.5) * s, Math.max(4, s * 1.1), 0, Math.PI * 2);
      g.stroke();
    }
  }, [r]);
  return <canvas ref={ref} className="bpt-mini" aria-label="Where the balls went" role="img" />;
}

export function BotPlaytest({ def, blocked }: { def: MapDef; blocked: boolean }) {
  const s = useSyncExternalStore(subscribe, snapshot);
  const defRef = useRef(def);
  defRef.current = def;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const box = useRef<HTMLDivElement>(null);

  /* a "Test with bots" request: run now (this tab is open, or just opened for it) */
  useEffect(() => {
    if (!pending) return;
    pending = false;
    if (!blockedRef.current && state.status !== 'running') startRun(defRef.current);
    box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [s]);

  const r = s.result;
  const stale = !!r && s.key !== mapKey(def);
  const readings = useMemo(() => (r ? readResult(r) : []), [r]);
  const running = s.status === 'running';
  const secs = PLAYTEST_DEFAULTS.seconds;

  return (
    <div className="bpt" ref={box} data-testid="bot-playtest">
      <div className="bpt-head">
        <h3><IconBot size={15} />Bot playtest</h3>
        <span className="bpt-meta">{PLAYTEST_DEFAULTS.size}v{PLAYTEST_DEFAULTS.size} Expert, {clock(secs)}</span>
      </div>
      {running ? (
        <div className="bpt-run" role="status">
          <div className="bpt-bar"><span style={{ width: `${Math.round(s.progress * 100)}%` }} /></div>
          <span className="bpt-at">{clock(Math.round(s.progress * secs))}</span>
          <button className="btn sm ghost" onClick={cancelRun} data-tip="Cancel: stops the bot game" data-testid="bpt-cancel">Cancel</button>
        </div>
      ) : (
        <div className="bpt-actions">
          <button className="btn sm blue-btn" disabled={blocked} onClick={() => startRun(def)} onPointerEnter={preRoomRs} onFocus={preRoomRs} data-tip={blocked ? 'Fix the red problems first' : `Run: expert bots play one quick ${PLAYTEST_DEFAULTS.size}v${PLAYTEST_DEFAULTS.size} game on the map as it is now, unsaved changes too, then show how it went`} data-testid="bpt-run">
            <IconPlay size={14} />{r ? 'Run again' : 'Run'}
          </button>
          {r && (
            <button className={`btn sm ghost bpt-show${s.show ? ' on' : ''}`} aria-pressed={s.show} onClick={() => set({ show: !s.show })} data-tip="Show on map: colours the map by where the balls went, from quiet to busy, and marks floor nobody used" data-testid="bpt-show">
              <IconEye size={14} />Show on map
            </button>
          )}
        </div>
      )}
      {s.error && <p className="bpt-err">{s.error}</p>}
      {r && (
        <div className={`bpt-out${stale ? ' stale' : ''}`} data-testid="bpt-result" data-on={r.on}>
          {stale && <div className="bpt-stale">Map changed since this run</div>}
          {r.cut && <div className="bpt-stale">Stopped at {clock(r.seconds)}</div>}
          {r.gap && <div className="bpt-stale">Not all of this map plays here yet: {r.gap}</div>}
          <p className="bpt-sum">{summarize(r)}</p>
          <MiniHeat r={r} />
          <div className="bpt-legend" aria-hidden>
            <span><i className="heat" />Quiet to busy</span>
            <span><i className="dead" />Unused</span>
            {r.stuck.length > 0 && <span><i className="stuck" />Stuck</span>}
          </div>
          <ul className="bpt-list">
            {readings.map((x) => (
              <li key={x.key} className={x.verdict}>
                <span className="bpt-what"><span className="bpt-label">{x.label}</span> <b className="bpt-val">{x.value}</b></span>
                {x.verdict !== 'none' && <em>{VERDICT[x.verdict]}</em>}
                <span className="bpt-mean">{x.meaning}</span>
              </li>
            ))}
          </ul>
          <p className="bpt-foot">Played {clock(r.seconds)} in {(r.wallMs / 1000).toFixed(1)} s. The quality score doesn't use this.</p>
        </div>
      )}
    </div>
  );
}
