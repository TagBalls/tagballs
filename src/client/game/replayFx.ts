import { POWER, PHYS, type Team } from '../../shared/constants';
import type { Feature, ParsedMap } from '../../shared/map';
import { BF_BLAST, type GameEvent } from '../../shared/protocol';
import { puCode, puName } from '../../shared/puInfo';
import { dustTone } from './portalPuff';
import { portalTrip } from './portalTrip';
import { rangeFlash, rangeOf } from './rangeRings';
import { COLORS, puColor, teamColor, type Renderer } from './render';
import { SLOW_COLOR, addSlowWave } from './slowArt';
import { addSwapLine } from './tetherArt';
import { addBlink, addZap } from './zapArt';

type PuffRenderer = Pick<Renderer, 'clouds' | 'low'>;
type FxRenderer = PuffRenderer & Pick<Renderer, 'ring' | 'burst' | 'sandBlast' | 'gpFx' | 'squash' | 'puWord'>;
interface FxBall { x: number; y: number; flags: number; fl?: number }
interface FxEnv {
  renderer: FxRenderer;
  map: ParsedMap;
  /* Fewer effects (lib/visualToggles.ts viewSettings reduceEffects) */
  reduce: boolean;
  teamOf: (id: number) => number;
  /* the ball as drawn now (undefined: not drawn) and on the frame before the event (for what it held) */
  ball: (id: number) => FxBall | undefined;
  before: (id: number) => FxBall | undefined;
  /* Settings: Powerup names */
  puWords: boolean;
}

const GP_MOVES = new Set<string>(['air', 'wall', 'jet', 'pound']);

/* Renderer.portalPuff's cloud, made wherever the spot is: the game makes one only where the fair view shows it, but a
   replay hides nothing, and a camera following the ball pans to a far exit after the trip (it would find nothing there).
   Low quality: no entrance puff, as in the game. */
function puff(r: PuffRenderer, x: number, y: number, color: string, big: boolean, l?: number) {
  if ((typeof document !== 'undefined' && document.hidden) || (!big && r.low)) return;
  r.clouds.add({ x, y, born: performance.now(), big, tone: dustTone(color), seed: Math.random() * Math.PI * 2, ...(l ? { l } : {}) });
}

/* the puffs of a portal trip, as Play.tsx makes them: returns whether any was asked for */
function portalPuffs(r: PuffRenderer, ev: Extract<GameEvent, { k: 'portal' }>, features: readonly Feature[], at: { x: number; y: number } | undefined) {
  const tr = portalTrip(ev, features, at);
  if (!tr) return false;
  const pf = features[ev.from];
  const ink = pf?.team ? teamColor(pf.team as Team) : COLORS.portal, l = pf?.layer;
  puff(r, tr.bx, tr.by, ink, true, features[ev.to]?.layer ?? l);
  puff(r, tr.ax, tr.ay, ink, false, l);
  return true;
}

/* A file can say anything (a shared or imported replay): an event whose spot or size is not a finite number is left
   out, picture and sound, so a canvas gradient or an audio gain never gets NaN */
const NUMS = ['x', 'y', 'x0', 'y0', 'x1', 'y1', 'ax', 'ay', 'bx', 'by', 'r'] as const;
export function finiteEv(ev: GameEvent): boolean {
  const o = ev as unknown as Record<string, unknown>;
  for (const k of NUMS) if (k in o && !(typeof o[k] === 'number' && Number.isFinite(o[k] as number) && Math.abs(o[k] as number) < 1e6)) return false;
  return true;
}

/* one event's look; false: not one of these */
export function replayEventFx(ev: GameEvent, e: FxEnv): boolean {
  const { renderer: r, reduce } = e;
  const fl = (id: number) => e.ball(id)?.fl ?? e.before(id)?.fl ?? 0;
  switch (ev.k) {
    case 'portal': {
      /* (a hidden ball's trip shows nothing: only a ball drawn now) */
      const b = e.ball(ev.id);
      if (!reduce && b) portalPuffs(r, ev, e.map.features, b);
      return true;
    }
    case 'bomb':
      if (ev.f < 0) rangeFlash('mine', ev.x, ev.y);
      if (!reduce) {
        r.ring(ev.x, ev.y, PHYS.bombRadius, '#ff7a59', 0.5, 0.25);
        r.burst(ev.x, ev.y, '#ffb347', 40, 10);
      }
      r.sandBlast(e.map, ev.x, ev.y, reduce);
      return true;
    case 'blast': {
      /* the Rolling Bomb's reach, or the Bomb item's when the ball held no Rolling Bomb on the frame before */
      const bk = (e.before(ev.id)?.flags ?? BF_BLAST) & BF_BLAST ? 'blast' : 'bomb';
      rangeFlash(bk, ev.x, ev.y, fl(ev.id));
      if (!reduce) {
        r.ring(ev.x, ev.y, rangeOf(bk), COLORS.blast, 0.5, 0.25);
        r.burst(ev.x, ev.y, COLORS.blast, 30, 8);
      }
      return true;
    }
    case 'bbBlast':
      if (!reduce) {
        r.ring(ev.x, ev.y, ev.r, teamColor(ev.team as Team), 0.8, 0.4, false);
        r.burst(ev.x, ev.y, teamColor(ev.team as Team), 36, Math.min(ev.r, 6) * 1.6);
      }
      return true;
    case 'freeze':
      rangeFlash('freeze', ev.x, ev.y, fl(ev.id));
      if (!reduce) {
        r.ring(ev.x, ev.y, POWER.freezeRadius, '#8fe3ff', 0.6, 0.3);
        r.burst(ev.x, ev.y, '#dff7ff', 34, 7);
      }
      return true;
    case 'shock':
      addZap(ev.id, ev.x, ev.y, Array.isArray(ev.hit) ? ev.hit : []);
      rangeFlash('shock', ev.x, ev.y, fl(ev.id));
      r.ring(ev.x, ev.y, POWER.shockRadius, '#fff35c', 0.45, 0.16);
      if (!reduce) {
        r.ring(ev.x, ev.y, POWER.shockRadius * 0.8, '#ffffff', 0.32, 0.06);
        r.burst(ev.x, ev.y, '#fff6a8', 28, 9);
      }
      return true;
    case 'slowmo':
      addSlowWave(ev.x, ev.y);
      rangeFlash('slowmo', ev.x, ev.y, fl(ev.id));
      r.ring(ev.x, ev.y, POWER.slowRadius, SLOW_COLOR, 0.3, 0.1);
      return true;
    case 'blink':
      addBlink(ev.id, ev.x0, ev.y0, ev.x1, ev.y1, teamColor(e.teamOf(ev.id) as Team));
      if (!reduce) {
        r.burst(ev.x0, ev.y0, '#e2b8ff', 12, 3);
        r.burst(ev.x1, ev.y1, teamColor(e.teamOf(ev.id) as Team), 16, 4.5);
      }
      return true;
    case 'gpu':
      /* (a file can say anything: only a known move) */
      if (!GP_MOVES.has(ev.what)) return true;
      r.gpFx.set(ev.id, { k: ev.what, at: performance.now() });
      if (ev.what === 'pound') {
        if (!reduce) r.burst(ev.x, ev.y + 0.45, '#d9c7a8', 22, 7);
        rangeFlash('pound', ev.x, ev.y, fl(ev.id));
      }
      return true;
    case 'pu':
      if (e.puWords) r.puWord(ev.id, puName(ev.kind), puColor(puCode(ev.kind)));
      return true;
    case 'swapped': {
      const ca = teamColor(e.teamOf(ev.id) as Team), cb = teamColor(e.teamOf(ev.to) as Team);
      addSwapLine(ev.ax, ev.ay, ev.bx, ev.by, ca, cb);
      if (!reduce) {
        r.ring(ev.ax, ev.ay, 1.1, ca, 0.35, 0.1);
        r.ring(ev.bx, ev.by, 1.1, cb, 0.35, 0.1);
        r.burst(ev.ax, ev.ay, ca, 12, 5);
        r.burst(ev.bx, ev.by, cb, 12, 5);
      }
      return true;
    }
    case 'swapPad': {
      const ca = teamColor(e.teamOf(ev.a) as Team), cb = teamColor(e.teamOf(ev.b) as Team);
      addSwapLine(ev.ax, ev.ay, ev.bx, ev.by, ca, cb);
      if (!reduce) {
        r.ring(ev.ax, ev.ay, 1.1, ca, 0.35, 0.1);
        r.ring(ev.bx, ev.by, 1.1, cb, 0.35, 0.1);
      }
      return true;
    }
    case 'shuffle':
      if (!Array.isArray(ev.moves)) return true;
      for (const m of ev.moves) {
        if (!Array.isArray(m)) continue;
        const [id, ax, ay, bx, by] = m;
        const c = teamColor(e.teamOf(id) as Team);
        addSwapLine(ax, ay, bx, by, c, c);
        if (!reduce) r.ring(bx, by, 1, c, 0.3, 0.1);
      }
      return true;
    case 'hook':
      if (!reduce) r.burst(ev.x, ev.y, '#e6c07b', 6, 3);
      return true;
    case 'guardSave':
      if (!reduce) {
        r.ring(ev.x, ev.y, 1.2, teamColor(e.teamOf(ev.id) as Team), 0.4, 0.12);
        r.burst(ev.x, ev.y, '#ffffff', 14, 6);
      }
      return true;
    case 'stomp':
      if (!ev.pop) r.squash(ev.id);
      return true;
  }
  return false;
}
