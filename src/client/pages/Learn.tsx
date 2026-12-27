import { useEffect, useRef } from 'react';
import { DEMO_REST_MS, onInput, quietFor } from '../lib/inputQuiet';
import { PHYS, POWER, POWERUPS, TEAM_BLUE, TEAM_RED, type PowerupKind } from '../../shared/constants';
import { PU_FLAG as EXTRA_FLAG, sizeOf } from '../../shared/simData/powers';
import { EXTRA_PU_COLOR } from '../game/powerArt';
import { parseMap, type MapDef, type ParsedMap } from '../../shared/map';
import { drawContraptions } from '../game/contraptionArt';
import { contraptionsOf } from '../../shared/simData/contraptions';
import { BUILTIN_BY_ID } from '../../shared/maps';
import { CAPTURE_LABEL } from '../../shared/captureLive';
import { hasPit } from '../../shared/pit';
import { drawPit } from '../game/pitArt';
import { COLORS, drawBall as drawGameBall, drawFeatureIdle, drawFlag, drawPowerup, drawStatic, teamColor, withAlpha } from '../game/render';
import { drawEgg } from '../game/eggArt';
import { BF_ACT_HI, BF_ACT_SHIFT, BF_ALIVE, BF_BLAST, BF_BLINK_SHIFT, BF_BLUE_FLAG, BF_DASH_SHIFT, BF_GRIP, BF_HUNTER, BF_NEUTRAL_FLAG, BF_RED_FLAG } from '../../shared/protocol';
import { keyLabel, useSettings } from '../lib/settings';
import { navigate } from '../lib/router';
import { Link } from '../ui/bits';
import { ArenaDemo } from '../ui/ArenaDemo';
import { IconFlag } from '../ui/icons';
import { answerFirstPlay } from '../ui/firstPlay';
import { loadProgress, saveProgress, STEPS } from '../lib/tutorial';
import './howToPlay.css';
import { motionReduced } from '../lib/motion';

/* the Gravity games line, as on Home's card (ui/keyModes.tsx KEY_MODES; no climbing in the game, so loops) */
const GRAVITY_LINE = 'Fast 2D platformer. Jump, boost, loop.';

export default function Learn() {
  const k = useSettings().keys;
  const act = k.action?.[0] ? keyLabel(k.action[0]) : 'Space';
  const tut = loadProgress().step;
  const playTutorial = () => {
    answerFirstPlay('tutorial');
    /* (a finished tutorial starts again from the top) */
    if (tut >= STEPS.length) saveProgress({ step: 0, marks: {} });
    navigate('/tutorial');
  };
  return (
    <div className="page learn htp">
      <h1>How to play</h1>
      <div className="htp-lead">
        <p>New here? Try the tutorial first: {STEPS.length} short steps.</p>
        <button type="button" className="btn primary" data-testid="htp-tutorial" onClick={playTutorial}><IconFlag size={17} />Tutorial</button>
        { }
        <Link to="/bots" className="btn ghost" data-testid="htp-bots">Play vs bots</Link>
      </div>
      <p className="htp-short">Or the short version:</p>
      <div className="htp-grid">
        <Card title="Move" art={
          <div className="htp-keys">
            {[0, 1].map((i) =>
              k.up[i] && k.down[i] && k.left[i] && k.right[i] ? (
                <div key={i} className="htp-cluster">
                  <kbd className="htp-key up">{keyLabel(k.up[i])}</kbd>
                  <kbd className="htp-key">{keyLabel(k.left[i])}</kbd>
                  <kbd className="htp-key">{keyLabel(k.down[i])}</kbd>
                  <kbd className="htp-key">{keyLabel(k.right[i])}</kbd>
                </div>
              ) : null,
            )}
          </div>
        }>Roll with these keys. Two at once rolls faster.</Card>
        <Card title={CAPTURE_LABEL} art={<ArenaDemo def={BUILTIN_BY_ID.pocket} className="htp-arena" />}>Grab a flag and bring it home.</Card>
        <Card title="Gravity games" art={<Art cols={7} rows={4} scene={jumpScene} animate label="A ball jumping, then jumping again in the air" />}>{GRAVITY_LINE}</Card>
        <Card title="Eggball" art={<Art cols={9} rows={3} scene={eggScene} animate label="A pass to a teammate, who carries the egg into the end zone" />}>Carry the egg into your color's end zone, or click to throw it to a teammate.</Card>
        <Card title="Pop" art={<Art cols={8} rows={3} scene={popScene} animate label="A red ball popping a blue ball that carries the red flag" />}>Touch an enemy carrying a flag to pop them. Spikes pop anyone.</Card>
        <Card title="Powerups" art={<Art cols={7} rows={3} scene={orbScene} animate label="A ball rolling over a powerup orb" />}>Roll over an orb for a powerup. Some fire with {act}.</Card>
      </div>
      { }
      <p className="htp-more">Want every detail? <Link to="/learn">Wiki</Link></p>
    </div>
  );
}

function Card({ title, art, children }: { title: string; art: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="panel htp-card">
      <div className="htp-art">{art}</div>
      <div className="htp-body">
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
    </div>
  );
}

/* ---------- the cards' little loops: the game's own drawing, scripted (no physics) ---------- */

const R = PHYS.ballRadius;
const ease = (u: number) => u * u * (3 - 2 * u);
const clamp01 = (u: number) => Math.max(0, Math.min(1, u));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
/* fade in at the start of a loop and out at its end */
const fadeOf = (c: number, len: number) => Math.min(1, c / 0.25, (len - c) / 0.3);
const ring = (g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, a: number) => {
  g.strokeStyle = withAlpha(color, a);
  g.lineWidth = 0.07;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
};

/* Gravity games: roll, jump, jump again in the air, land on the ledge by the flag. */
const jumpScene = (): Scene => {
  const m = parseMap({ ...mapOf(['.......', '......B', '....###', '#######']), gravity: 11 });
  const floor = 3 - R, ledge = 2 - R, len = 3.2;
  const pose = (c: number) => {
    if (c < 0.5) return { x: lerp(0.8, 1.6, c / 0.5), y: floor };
    if (c < 1) { const u = (c - 0.5) / 0.5; return { x: lerp(1.6, 2.6, u), y: floor - (1 - (1 - u) ** 2) }; }
    if (c < 1.8) {
      const u = (c - 1) / 0.8, top = floor - 2;
      return { x: lerp(2.6, 4.7, u), y: u < 0.4 ? lerp(floor - 1, top, 1 - (1 - u / 0.4) ** 2) : lerp(top, ledge, ((u - 0.4) / 0.6) ** 2) };
    }
    return { x: lerp(4.7, 5.3, clamp01((c - 1.8) / 0.4)), y: ledge };
  };
  return {
    draw: (g, px, t) => {
      drawMap(g, m, px);
      const c = t % len, p = pose(c);
      /* the puff of the second jump */
      if (c >= 1 && c < 1.4) ring(g, 2.6, floor - 1 + 0.35, 0.2 + (c - 1) * 1.2, '#ffffff', 0.7 * (1 - (c - 1) / 0.4));
      g.save();
      g.globalAlpha = fadeOf(c, len);
      drawBall(g, p.x, p.y, TEAM_RED, { t });
      g.restore();
    },
  };
};

/* Eggball: carry, pass to a teammate, who rolls it into the red end zone (red scores in red's zone, across the field). */
const eggScene = (): Scene => {
  const m = parseMap(mapOf(['.......[[', '.......[[', '.......[[']));
  const len = 3.6;
  const held = (g: CanvasRenderingContext2D, x: number, y: number) => drawEgg(g, x + R * 0.62, y - R * 0.6, 0.38, 0.95);
  return {
    draw: (g, px, t) => {
      drawMap(g, m, px);
      const c = t % len, a = fadeOf(c, len);
      const ax = lerp(1.0, 2.8, ease(clamp01(c / 0.8))), ay = 1.6;
      const bx = c < 1.4 ? 6 : lerp(6, 7.9, ease(clamp01((c - 1.4) / 0.9))), by = 0.9;
      const dx = lerp(4.6, 3.6, clamp01(c / 1.6)), dy = 2.35;
      if (c > 2.3) {
        /* the goal: the zone lights up */
        g.fillStyle = withAlpha(COLORS.yellow, 0.35 * Math.max(0, 1 - (c - 2.3) / 1));
        g.fillRect(7, 0, 2, 3);
      }
      g.save();
      g.globalAlpha = a;
      drawBall(g, dx, dy, TEAM_BLUE, { t });
      drawBall(g, ax, ay, TEAM_RED, { t });
      drawBall(g, bx, by, TEAM_RED, { t });
      if (c < 0.8) held(g, ax, ay);
      else if (c < 1.4) {
        const u = (c - 0.8) / 0.6;
        drawEgg(g, lerp(ax, bx - 0.4, u), lerp(ay, by, u), Math.atan2(bx - ax, -(by - ay)), 1);
      } else held(g, bx, by);
      g.restore();
    },
  };
};

/* Pop: a blue ball carries the red flag, red touches it, blue pops and the flag is home again. */
const popScene = (): Scene => {
  const m = parseMap(mapOf(['........', '........', '......*.']));
  const len = 3.2, hit = 1.1;
  return {
    draw: (g, px, t) => {
      drawMap(g, m, px);
      const c = t % len, a = fadeOf(c, len);
      const u = clamp01(c / hit);
      const bx = lerp(6.6, 4.3, u), rx = c < hit ? lerp(2.0, 3.35, u) : lerp(3.35, 3.05, ease(clamp01((c - hit) / 0.4)));
      g.save();
      g.globalAlpha = a;
      /* the red flag's base: faint while it's carried */
      drawFlag(g, 0.8, 1.5, TEAM_RED, c < hit ? 0.22 : 1, 1);
      if (c < hit) drawBall(g, bx, 1.5, TEAM_BLUE, { t, flag: TEAM_RED });
      else if (c < hit + 0.5) ring(g, 4.3, 1.5, R + (c - hit) * 2.4, teamColor(TEAM_BLUE), 0.9 * (1 - (c - hit) / 0.5));
      drawBall(g, rx, 1.5, TEAM_RED, { t });
      g.restore();
    },
  };
};

/* Powerups: roll into an orb and carry its power (Juke Juice, Rolling Bomb, TagBall in turn). */
const ORB_KINDS: PowerupKind[] = ['grip', 'blast', 'hunter'];
const orbScene = (): Scene => {
  const m = parseMap(mapOf(['.......', '.......', '.......']));
  const len = 3;
  return {
    draw: (g, px, t) => {
      drawMap(g, m, px);
      g.setTransform(px, 0, 0, px, 0, 0);
      const c = t % len, kind = ORB_KINDS[Math.floor(t / len) % ORB_KINDS.length];
      const x = lerp(0.8, 6.0, clamp01(c / 2.2)), got = x >= 3.5 - 2 * R;
      g.save();
      g.globalAlpha = fadeOf(c, len);
      if (!got) drawPowerup(g, 3.5, 1.5, PU_KIND[kind], 0, t);
      else if (x < 4.6) ring(g, 3.5, 1.5, 0.4 + (x - 2.55) * 0.5, PU_COLOR[kind], 0.8 * (1 - (x - 2.55) / 2));
      drawBall(g, x, 1.5, kind === 'hunter' ? TEAM_BLUE : TEAM_RED, { t, pu: got ? kind : undefined });
      g.restore();
    },
  };
};

/* ---------- content ---------- */

const PU_COLOR = { grip: COLORS.grip, blast: COLORS.blast, hunter: COLORS.hunter, ...EXTRA_PU_COLOR } as Record<PowerupKind, string>;

/* The powerup's map icon, drawn by the game itself. */
const PU_KIND = Object.fromEntries(POWERUPS.map((k, i) => [k, i + 1])) as Record<PowerupKind, number>;

/* ---------- canvases ---------- */

interface Scene {
  /* one physics step at 60 Hz */
  step?: () => void;
  /* draw in tile units after the transform; px is device pixels per tile */
  draw: (g: CanvasRenderingContext2D, px: number, t: number) => void;
  /* frees what it made (a Box2D world is freed by hand: shared/physicsEngine.ts dropWorld) */
  dispose?: () => void;
}

const TILE = 40;

/* A canvas sized in tiles that draws a scene once, or every frame while it is on screen. */
function Art({ cols, rows, scene, animate = false, label, className }: { cols: number; rows: number; scene: () => Scene; animate?: boolean; label: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const make = useRef(scene);
  make.current = scene;
  useEffect(() => {
    /* (the scenes only draw: nothing to wait for) */
    let made: Scene | null = null;
    const stop = start();
    return () => {
      stop?.();
      made?.dispose?.();
    };
    function start(): (() => void) | undefined {
      const c = ref.current!;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const px = Math.round(TILE * 1.5 * dpr);
      c.width = cols * px;
      c.height = rows * px;
      const g = c.getContext('2d')!;
      const s = (made = make.current());
      const paint = (t: number) => {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, c.width, c.height);
        g.save();
        s.draw(g, px, t);
        g.restore();
      };
      const reduce = motionReduced();
      if (!animate && !s.step) {
        paint(0.3);
        return undefined;
      }
      if (reduce) {
        if (s.step) for (let i = 0; i < 70; i++) s.step();
        paint(0.3);
        return undefined;
      }
      let raf = 0, visible = false, last = performance.now(), acc = 0;
      const t0 = last;
      /* (runs while on screen, the tab shown and the reader active in the last DEMO_REST_MS: lib/inputQuiet.ts; it
         scheduled a frame forever, and drew every one while on screen) */
      const wake = () => {
        if (raf || !visible || document.hidden) return;
        last = performance.now();
        raf = requestAnimationFrame(frame);
      };
      const io = new IntersectionObserver(([e]) => {
        visible = e.isIntersecting;
        wake();
      });
      io.observe(c);
      const offInput = onInput(wake);
      document.addEventListener('visibilitychange', wake);
      const frame = (now: number) => {
        if (!visible || document.hidden || quietFor() > DEMO_REST_MS) {
          raf = 0;
          return;
        }
        raf = requestAnimationFrame(frame);
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        if (s.step) {
          acc += dt;
          while (acc >= 1 / 60) {
            s.step();
            acc -= 1 / 60;
          }
        }
        paint((now - t0) / 1000);
      };
      paint(0);
      raf = requestAnimationFrame(frame);
      return () => {
        cancelAnimationFrame(raf);
        offInput();
        document.removeEventListener('visibilitychange', wake);
        io.disconnect();
      };
    }
  }, [cols, rows, animate]);
  return <canvas ref={ref} className={`learn-canvas ${className ?? ''}`} width={cols * TILE} height={rows * TILE} role="img" aria-label={label} />;
}

const mapOf = (rows: string[]): MapDef => ({ id: 'learn', name: 'Learn', author: 'TagBalls', mode: 'ctf', tiles: rows });

function drawMap(g: CanvasRenderingContext2D, m: ParsedMap, px: number) {
  drawStatic(g, m, px);
  g.setTransform(px, 0, 0, px, 0, 0);
  for (const f of m.features) drawFeatureIdle(g, f);
  /* contraptions (shared/contraptions.ts), where they start */
  if (contraptionsOf(m).length) drawContraptions(g, m, undefined, 0, COLORS, () => true, 0.3);
  /* a ball pit's balls, where they start */
  if (hasPit(m)) drawPit(g, m, undefined, () => true, COLORS.light);
}

/* A ball as the game draws it in the default pack: shadow, glossy shade, rim, highlight and any powerup inside. */
/* The game's own ball drawing, so this page always matches what you see in a game. */
/* (Dash and Blink with their charges, so the pips show) */
const PU_FLAG = {
  ...EXTRA_FLAG, grip: BF_GRIP, blast: BF_BLAST, hunter: BF_HUNTER, grapple: BF_ACT_HI,
  /* (Shock: a bomb with its own action code, 9) */
  shock: BF_BLAST | (1 << BF_ACT_SHIFT) | BF_ACT_HI,
  /* (Slow-mo: its own action code, 12) */
  slowmo: (4 << BF_ACT_SHIFT) | BF_ACT_HI,
  /* (Heavy: its own action code, 13) */
  heavy: (5 << BF_ACT_SHIFT) | BF_ACT_HI,
  dash: (EXTRA_FLAG.dash ?? 0) | (POWER.dashCharges << BF_DASH_SHIFT), blink: (EXTRA_FLAG.blink ?? 0) | (POWER.blinkCharges << BF_BLINK_SHIFT),
} as Record<PowerupKind, number>;
function drawBall(g: CanvasRenderingContext2D, x: number, y: number, team: number, o: { t?: number; pu?: PowerupKind; flag?: number; skin?: string; spin?: number } = {}) {
  let flags = BF_ALIVE | (o.pu ? PU_FLAG[o.pu] : 0);
  if (o.flag !== undefined) flags |= o.flag === TEAM_RED ? BF_RED_FLAG : o.flag === TEAM_BLUE ? BF_BLUE_FLAG : BF_NEUTRAL_FLAG;
  /* Shrink and Grow: drawn at their size, as in a game */
  const k = sizeOf(flags);
  g.save();
  g.translate(x, y);
  g.scale(k, k);
  g.translate(-x, -y);
  drawGameBall(g, x, y, team, false, flags, o.t ?? 0, o.spin !== undefined ? { phase: o.spin, ux: 1, uy: 0 } : undefined, o.skin);
  g.restore();
}

