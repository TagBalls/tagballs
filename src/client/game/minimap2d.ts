/* The 2D view's minimap (MINIMAP2D_LIVE, shared/minimap.ts): the whole map in the top right corner, north up, under
 the ping (where the 3D chase camera keeps its round radar). Walls and floor are the map's still picture, made once per
 map, layer, pack and size; each frame adds the race course (your next checkpoint lit), Reach the goal's goals, powerup
 orbs, flags with their carriers, the balls it may show and the box your screen sees.

 Who sees it, and which balls, is shared/minimap.ts: in competitive modes only the balls within your fair view (a
 carried flag whose carrier is out of view shows faded at home, as taken). Drawing is a blit and a few dozen dots. */
import './minimap2d.css';
import { BF_ALIVE, BF_BLUE_FLAG, BF_INVIS, BF_NEUTRAL_FLAG, BF_RED_FLAG } from '../../shared/protocol';
import { PUCK_ID, TEAM_BLUE, TEAM_RED, isMarsId } from '../../shared/constants';
import { EGG_ID } from '../../shared/simData/eggball';
import { PU_HIDDEN } from '../../shared/puMystery';
import { isLayered, isPlaneLayer } from '../../shared/mapLayers';
import { raceLines } from '../../shared/race';
import { goalBoxes, goalOn } from '../../shared/goal';
import { inFairView, minimapOn, minimapSeesAll, type MinimapPref, type MinimapSize } from '../../shared/minimap';
import type { ParsedMap } from '../../shared/map';
import type { BallView, GameClient } from './client';
import { currentPack, puColor, teamColor, type DrawInput, type Renderer } from './render';
import { miniDot, miniFlag } from './view3d/minimap';
import { teamMarksOn } from '../lib/colorVision';
import { getSettings } from '../lib/settings';

interface Mini2DFrame {
  client: GameClient;
  din: DrawInput;
  renderer: Renderer;
  /* the ball the view follows (yours, or the one watched); none for a free spectator camera */
  follow: BallView | undefined;
  spectating: boolean;
  /* the 2D view is what's drawn (a 3D view has its own radar) */
  in2d: boolean;
  pref?: MinimapPref;
  size?: MinimapSize;
}

/* the longer side in CSS px: desktop, and narrow screens */
const SIDE = { small: 150, medium: 210 } as const;
const SIDE_PHONE = { small: 104, medium: 136 } as const;
const PAD = 5;
const NEXT = '#ffd65a';

export class Minimap2D {
  readonly el: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  /* the still picture fitted to the box (device px), and what it was made for */
  private walls: HTMLCanvasElement | null = null;
  private wallsKey = '';
  private mapRef: ParsedMap | null = null;
  private fit = { k: 1, ox: 0, oy: 0 };
  private cssW = 0;
  private cssH = 0;
  private on = false;
  /* a narrow screen (as the CSS's 640 px), read without a layout */
  private narrow = window.matchMedia('(max-width: 640px)');
  /* ms a frame, smoothed (tests read it) */
  workMs = 0;
  /* flags and carrier marks drawn last frame (tests: scripts/flag-marks-e2e.mjs) */
  flagMarks = 0;
  /* the balls drawn last frame, by id (tests read it) */
  readonly shownIds: number[] = [];
  /* and what they were picked from (references only) */
  last: { all: boolean; at: { x: number; y: number }; balls: readonly BallView[] } | null = null;

  constructor(canvas2d: HTMLCanvasElement) {
    this.el = document.createElement('canvas');
    this.el.className = 'mm2d';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.style.display = 'none';
    canvas2d.parentElement!.insertBefore(this.el, canvas2d.nextSibling);
    this.g = this.el.getContext('2d')!;
    (globalThis as { __mini2d?: Minimap2D }).__mini2d = this;
  }

  get shown() {
    return this.on;
  }

  private show(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.el.style.display = on ? '' : 'none';
  }

  frame(o: Mini2DFrame) {
    const t0 = performance.now();
    const c = o.client, m = c.map, def = c.mapDef;
    const want = !!m && !!def && o.in2d && c.state.phase !== 'ended' && !o.renderer.showOverview && !o.renderer.intro
      && minimapOn({ pref: o.pref, rules: c.room?.settings.rules, def });
    this.show(want);
    if (!want || !m || !def) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    /* the box: the map's shape, the longer side by the size setting */
    const side = (this.narrow.matches ? SIDE_PHONE : SIDE)[o.size ?? 'small'];
    const aspect = Math.max(0.5, Math.min(2.2, m.w / m.h));
    const cw = aspect >= 1 ? side : Math.round(side * aspect), ch = aspect >= 1 ? Math.round(side / aspect) : side;
    if (cw !== this.cssW || ch !== this.cssH) {
      this.cssW = cw;
      this.cssH = ch;
      this.el.style.width = `${cw}px`;
      this.el.style.height = `${ch}px`;
    }
    const W = Math.round(cw * dpr), H = Math.round(ch * dpr);
    if (this.el.width !== W || this.el.height !== H) {
      this.el.width = W;
      this.el.height = H;
    }
    const layer = o.din.viewLayer ?? 0;
    const key = `${def.id}|${m.w}x${m.h}|${layer}|${currentPack()}|${W}x${H}`;
    if (key !== this.wallsKey || m !== this.mapRef) this.makeWalls(o.renderer, m, layer, W, H, dpr, key);
    const g = this.g;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    g.drawImage(this.walls!, 0, 0);
    const { k, ox, oy } = this.fit;
    const X = (x: number) => ox + x * k, Y = (y: number) => oy + y * k;
    const d = o.din;
    /* everything after stays inside the frame */
    g.save();
    g.beginPath();
    g.roundRect(1.5 * dpr, 1.5 * dpr, W - 3 * dpr, H - 3 * dpr, 9 * dpr);
    g.clip();

    /* the box your screen sees */
    /* (from the canvas's pixel size, not its layout box: no layout read each frame) */
    const S = o.renderer.scale * o.renderer.dpr;
    const vw = o.renderer.canvas.width / S / 2, vh = o.renderer.canvas.height / S / 2;
    if (vw > 0 && vh > 0 && !o.renderer.arena) {
      g.strokeStyle = 'rgba(255,255,255,0.32)';
      g.lineWidth = Math.max(1, dpr);
      g.strokeRect(X(d.camera.x - vw), Y(d.camera.y - vh), vw * 2 * k, vh * 2 * k);
    }

    /* Race: the course, your next line lit */
    const lines = def.mode === 'race' ? raceLines(def) : [];
    if (lines.length) {
      const st = c.state.mode?.k === 'race' ? c.state.mode : undefined;
      const who = o.follow?.id ?? c.you;
      const run = st?.runs.find((r) => r.id === who);
      const next = run && !run.done ? run.cp : -1;
      g.lineCap = 'round';
      for (let i = lines.length - 1; i >= 0; i--) {
        if (i === next) continue;
        const [x0, y0, x1, y1] = lines[i];
        g.beginPath();
        g.moveTo(X(x0), Y(y0));
        g.lineTo(X(x1), Y(y1));
        if (i === 0) {
          /* start and finish: white with dark dashes, a checkered look */
          g.strokeStyle = 'rgba(245,245,240,0.95)';
          g.lineWidth = 3 * dpr;
          g.setLineDash([]);
          g.stroke();
          g.strokeStyle = 'rgba(20,22,28,0.9)';
          g.lineWidth = 3 * dpr;
          g.setLineDash([2 * dpr, 2 * dpr]);
          g.lineCap = 'butt';
          g.stroke();
          g.setLineDash([]);
          g.lineCap = 'round';
        } else {
          g.strokeStyle = 'rgba(255,255,255,0.45)';
          g.lineWidth = 1.5 * dpr;
          g.stroke();
        }
      }
      if (next >= 0 && lines[next]) {
        const [x0, y0, x1, y1] = lines[next];
        const pulse = d.reduceEffects ? 1 : 0.88 + 0.12 * Math.sin(d.now / 180);
        g.save();
        g.shadowColor = 'rgba(255,214,90,0.9)';
        g.shadowBlur = 6 * dpr;
        g.strokeStyle = NEXT;
        g.globalAlpha = pulse;
        g.lineWidth = 3.5 * dpr;
        g.beginPath();
        g.moveTo(X(x0), Y(y0));
        g.lineTo(X(x1), Y(y1));
        g.stroke();
        g.restore();
      }
    }

    /* Reach the goal: the goals */
    if (goalOn(def)) {
      g.fillStyle = 'rgba(255,214,90,0.35)';
      g.strokeStyle = NEXT;
      g.lineWidth = 1.5 * dpr;
      for (const b of goalBoxes(def)) {
        const x = X(b.x0), y = Y(b.y0), w = Math.max(3 * dpr, (b.x1 - b.x0) * k), h = Math.max(3 * dpr, (b.y1 - b.y0) * k);
        g.fillRect(x, y, w, h);
        g.strokeRect(x, y, w, h);
      }
    }

    /* powerup orbs that are up */
    for (const f of m.features) {
      if (f.type !== 'powerup') continue;
      const s = d.feats[f.i]?.s;
      if (!s) continue;
      miniDot(g, X(f.cx), Y(f.cy), 2.2 * dpr, s === PU_HIDDEN ? '#ffffff' : puColor(s), dpr);
    }

    /* which balls: everyone, or only those in your fair view */
    const all = minimapSeesAll(def, o.spectating, !!o.renderer.arena);
    const me = o.follow;
    const myTeam = c.players.get(c.you)?.team ?? 0;
    const layered = isLayered(m);
    /* the fair view's middle: your ball, or (popped) where the camera is, as the 2D view shows */
    const at = me ?? d.camera;
    const seen = (b: BallView) => {
      if (!(b.flags & BF_ALIVE) || b.id === EGG_ID || d.mode?.ownsBall?.(b.id)) return false;
      if (b.id === me?.id) return true;
      if (b.flags & BF_INVIS && (d.players.get(b.id)?.team ?? -1) !== myTeam) return false;
      const fl = b.fl ?? 0;
      if (layered && fl !== layer && (isPlaneLayer(m, fl) || isPlaneLayer(m, layer))) return false;
      return all || inFairView(b.x - at.x, b.y - at.y);
    };
    this.last = { all, at, balls: d.balls };
    const shown: BallView[] = [];
    this.shownIds.length = 0;
    for (const b of d.balls) if (seen(b)) {
      shown.push(b);
      this.shownIds.push(b.id);
    }

    const blink = 0.5 + 0.5 * Math.sin(performance.now() / 150);
    const stolen = (team: number, carrier: number | undefined) => team === myTeam && myTeam !== 0 && carrier !== undefined && (d.players.get(carrier)?.team ?? 0) !== myTeam;
    /* (flag indicators, shared/flagMarks.ts: off, no flags and no carrier marks; the balls stay plain dots) */
    const marks = d.flagMarks !== false;
    this.flagMarks = 0;
    if (marks) for (const f of m.flags) {
      const cid = d.carriers.get(f.i);
      const cb = cid ? shown.find((b) => b.id === cid) : undefined;
      if (cid && !cb) miniFlag(g, X(f.cx), Y(f.cy), teamColor(f.team), stolen(f.team, cid) ? 0.2 + 0.8 * blink : 0.35, dpr);
      else if (!cid) miniFlag(g, X(f.cx), Y(f.cy), teamColor(f.team), 1, dpr);
      if (cid && cb) continue;
      this.flagMarks++;
    }

    /* the balls, you last and biggest; with team marks on, the other team's as diamonds (lib/colorVision.ts) */
    const realTeam = (t: number) => t >= 1 && t <= 4;
    const diamonds = teamMarksOn(getSettings()) && realTeam(myTeam);
    let mine: BallView | undefined;
    for (const b of shown) {
      if (b.id === me?.id) {
        mine = b;
        continue;
      }
      const carrier = !marks ? -1 : b.flags & BF_RED_FLAG ? TEAM_RED : b.flags & BF_BLUE_FLAG ? TEAM_BLUE : b.flags & BF_NEUTRAL_FLAG ? 0 : -1;
      const bt = d.players.get(b.id)?.team ?? 0;
      const color = isMarsId(b.id) ? '#9aa2ae' : b.id === PUCK_ID ? '#f3efe4' : teamColor(bt);
      const foe = diamonds && realTeam(bt) && bt !== myTeam;
      if (carrier >= 0) {
        this.flagMarks++;
        miniDot(g, X(b.x), Y(b.y), 3 * dpr, color, dpr, teamColor(carrier), foe);
        miniFlag(g, X(b.x) + 3 * dpr, Y(b.y) - 4 * dpr, teamColor(carrier), stolen(carrier, b.id) ? 0.25 + 0.75 * blink : 1, dpr * 0.8);
      } else miniDot(g, X(b.x), Y(b.y), 2.6 * dpr, color, dpr, undefined, foe);
    }
    if (mine) {
      const x = X(mine.x), y = Y(mine.y);
      const carrier = !marks ? -1 : mine.flags & BF_RED_FLAG ? TEAM_RED : mine.flags & BF_BLUE_FLAG ? TEAM_BLUE : mine.flags & BF_NEUTRAL_FLAG ? 0 : -1;
      miniDot(g, x, y, 3.8 * dpr, teamColor(d.players.get(mine.id)?.team ?? 0), dpr, '#ffffff');
      g.lineWidth = 1.5 * dpr;
      g.strokeStyle = '#ffffff';
      g.beginPath();
      g.arc(x, y, 3.8 * dpr, 0, Math.PI * 2);
      g.stroke();
      if (carrier >= 0) {
        this.flagMarks++;
        miniFlag(g, x + 4 * dpr, y - 5 * dpr, teamColor(carrier), 1, dpr * 0.8);
      }
    }
    g.restore();
    this.workMs += (performance.now() - t0 - this.workMs) * 0.05;
  }

  /* the frame: a dark rounded box with the map's still picture fitted inside */
  private makeWalls(r: Renderer, m: ParsedMap, layer: number, W: number, H: number, dpr: number, key: string) {
    this.wallsKey = key;
    this.mapRef = m;
    const pad = PAD * dpr;
    const k = Math.min((W - pad * 2) / m.w, (H - pad * 2) / m.h);
    const ox = Math.round((W - m.w * k) / 2), oy = Math.round((H - m.h * k) / 2);
    this.fit = { k, ox, oy };
    const c = this.walls ?? document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, W, H);
    const rad = 10 * dpr;
    g.beginPath();
    g.roundRect(0.5, 0.5, W - 1, H - 1, rad);
    g.fillStyle = 'rgba(6,10,20,0.8)';
    g.fill();
    /* sharp enough for the box, never big: 2 to 8 px a tile */
    const px = Math.max(2, Math.min(8, Math.ceil(k * 1.5)));
    try {
      const src = r.staticCanvas(layer, px);
      g.save();
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.globalAlpha = 0.95;
      g.drawImage(src, ox, oy, m.w * k, m.h * k);
      g.restore();
    } catch {
      /* the renderer has no map yet: the next map change makes it again */
      this.wallsKey = '';
    }
    g.beginPath();
    g.roundRect(0.5, 0.5, W - 1, H - 1, rad);
    g.lineWidth = 1.5 * dpr;
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    g.stroke();
    this.walls = c;
  }

  dispose() {
    this.el.remove();
    const gl = globalThis as { __mini2d?: Minimap2D };
    if (gl.__mini2d === this) delete gl.__mini2d;
  }
}
