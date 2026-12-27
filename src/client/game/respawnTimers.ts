import { TICK_RATE } from '../../shared/constants';

/* the host's pick, read from the room's rules as the room sends them (cleaned: only values off their default) */
export const timersOffByHost = (rules: unknown): boolean => {
  const v = rules && typeof rules === 'object' ? (rules as Record<string, unknown>).respawnTimers : undefined;
  return v === 1 || v === true;
};
/* whether this screen draws them: the player's switch, unless the game's host turned them off */
export const timersShown = (s: { respawnTimers?: boolean }, rules: unknown): boolean => s.respawnTimers === true && !timersOffByHost(rules);

/* the game this tab is in turned them off (Play.tsx sets it each frame, clears it on leaving): Settings locks the switch */
let hostOff = false;
export const setTimersHostOff = (v: boolean) => {
  hostOff = v;
};
export const timersHostOff = () => hostOff;
export const TIMERS_LOCK_TIP = 'The host turned respawn timers off for this game';

/* the pieces that get one */
const TIMER_KINDS: ReadonlySet<string> = new Set(['powerup', 'boost', 'bomb']);
/* whole seconds left (1 in the last one), 0 once it's due */
const timerSecs = (u: number, tick: number) => (u > tick ? Math.ceil((u - tick) / TICK_RATE) : 0);
/* the number's height in tiles (two digits; three shrink to fit) and the rim's width */
const timerSize = (secs: number) => (secs >= 100 ? 0.34 : 0.44);
const TIMER_RIM = 0.1;

type Ctx = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'beginPath' | 'rect' | 'clip' | 'strokeText' | 'fillText'> & {
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  lineJoin: CanvasLineJoin;
  lineWidth: number;
  strokeStyle: CanvasRenderingContext2D['strokeStyle'];
  fillStyle: CanvasRenderingContext2D['fillStyle'];
};

/* one piece's seconds on the tile centred at (cx, cy), in tile units */
function drawRespawnSecs(g: Ctx, cx: number, cy: number, secs: number) {
  const size = timerSize(secs), txt = String(secs);
  g.save();
  g.beginPath();
  g.rect(cx - 0.5, cy - 0.5, 1, 1);
  g.clip();
  g.font = `800 ${size}px "Inter Variable", system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = TIMER_RIM;
  g.strokeStyle = 'rgba(8,10,16,0.92)';
  g.strokeText(txt, cx, cy);
  g.fillStyle = '#ffffff';
  g.fillText(txt, cx, cy);
  g.restore();
}

type Feat = { type: string; i: number; cx: number; cy: number };
/* every used powerup's, boost's and bomb's seconds; keep: the ones in view on this floor */
export function drawRespawnTimers(g: Ctx, feats: readonly Feat[], st: ArrayLike<{ s: number; u: number } | undefined>, tick: number, keep: (f: Feat) => boolean) {
  for (let k = 0; k < feats.length; k++) {
    const f = feats[k];
    if (!TIMER_KINDS.has(f.type)) continue;
    const s = st[f.i];
    if (!s || s.s || !s.u) continue;
    const secs = timerSecs(s.u, tick);
    if (secs > 0 && keep(f)) drawRespawnSecs(g, f.cx, f.cy, secs);
  }
}
