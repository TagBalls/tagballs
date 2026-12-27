import { useEffect, useRef } from 'react';
import { DEMO_REST_MS, onInput, quietFor } from '../lib/inputQuiet';
import { PHYS, TEAM_BLUE, TEAM_RED } from '../../shared/constants';
import { parseMap, type MapDef } from '../../shared/map';
import { drawFlag, drawStatic } from '../game/render';
import { motionReduced } from '../lib/motion';
/* (where the room's module is: its source, without Box2D's chunk) */
import '../lib/roomRsBrowser';
import { roomRsReady } from '../../server/rsRoomSource';
import { ArenaSim } from './arenaSim';

export function ArenaDemo({ def, className }: { def: MapDef; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    /* (the Rust room's module, then its predictor for the map; the world is freed when the demo goes) */
    let dead = false, stop: (() => void) | undefined;
    const map = parseMap(def);
    void roomRsReady().then(
      (mod) => {
        if (dead) return;
        const { sim, why } = mod ? ArenaSim.make(map, mod) : { sim: null, why: 'the module did not load' };
        if (!sim) console.warn(`The Learn page's demo stands still: ${why}`);
        stop = start(sim);
      },
      () => void (dead || (stop = start(null))),
    );
    return () => {
      dead = true;
      stop?.();
    };
    /* (`sim` null: the map and its flags drawn still) */
    function start(sim: ArenaSim | null): () => void {
      const canvas = ref.current!;
      const reduce = motionReduced();
      /* (which world moves it, for the e2e: rs, or still) */
      canvas.dataset.sim = sim ? sim.world.kind : 'still';
      const flagAt = (team: 1 | 2) => sim?.flags[team] ?? map.flags.find((f) => f.team === team)!;

      let layer: HTMLCanvasElement | null = null;
      let px = 0;
      const resize = () => {
        const r = canvas.getBoundingClientRect();
        /* (a canvas leaving the page measures 0 by 0: keep the last size, or a frame still due draws a 0 by 0 layer and throws) */
        if (!r.width || !r.height) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.round(r.width * dpr);
        canvas.height = Math.round(r.height * dpr);
        px = Math.min(canvas.width / map.w, canvas.height / map.h);
        layer = document.createElement('canvas');
        layer.width = Math.ceil(map.w * px);
        layer.height = Math.ceil(map.h * px);
        drawStatic(layer.getContext('2d')!, map, px);
        if (!sim) draw(0);
      };

      const draw = (dt: number) => {
        const g = canvas.getContext('2d')!;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, canvas.width, canvas.height);
        const ox = (canvas.width - map.w * px) / 2, oy = (canvas.height - map.h * px) / 2;
        if (layer) g.drawImage(layer, ox, oy);
        g.setTransform(px, 0, 0, px, ox, oy);
        for (const team of [TEAM_RED, TEAM_BLUE] as (1 | 2)[]) {
          const f = flagAt(team);
          drawFlag(g, f.cx, f.cy, team, sim?.carrierOf(team === TEAM_RED ? TEAM_BLUE : TEAM_RED) ? 0.22 : 1, 1);
        }
        if (!sim) return;
        const R = PHYS.ballRadius;
        for (const b of sim.balls) {
          if (b.dead) continue;
          const p = sim.pos(b);
          const base = b.team === TEAM_RED ? '#ff4d6d' : '#3fa7ff';
          const dark = b.team === TEAM_RED ? '#a8213c' : '#185aa8';
          g.fillStyle = 'rgba(0,0,0,0.35)';
          g.beginPath();
          g.ellipse(p.x + 0.08, p.y + 0.14, R, R * 0.9, 0, 0, Math.PI * 2);
          g.fill();
          const grad = g.createRadialGradient(p.x - R * 0.35, p.y - R * 0.4, R * 0.1, p.x, p.y, R);
          grad.addColorStop(0, '#ffffff');
          grad.addColorStop(0.18, base);
          grad.addColorStop(1, dark);
          g.fillStyle = grad;
          g.beginPath();
          g.arc(p.x, p.y, R, 0, Math.PI * 2);
          g.fill();
          if (b.carrying) drawFlag(g, p.x + 0.3, p.y - 0.42, b.team === TEAM_RED ? TEAM_BLUE : TEAM_RED, 1, 0.9);
        }
        sim.parts = sim.parts.filter((q) => (q.life -= dt) > 0);
        for (const q of sim.parts) {
          q.x += q.vx * dt;
          q.y += q.vy * dt;
          q.vx *= 0.94;
          q.vy *= 0.94;
          g.globalAlpha = Math.min(1, q.life * 1.6);
          g.fillStyle = q.color;
          g.beginPath();
          g.arc(q.x, q.y, 0.1, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(canvas);
      if (!sim) return () => ro.disconnect();

      let raf = 0, last = performance.now(), acc = 0, visible = true;
      /* (runs while on screen, the tab shown and the reader active in the last DEMO_REST_MS; it stopped scheduling frames
         otherwise only once the page closed: lib/inputQuiet.ts) */
      const wake = () => {
        if (raf || reduce || !visible || document.hidden) return;
        last = performance.now();
        raf = requestAnimationFrame(frame);
      };
      const io = new IntersectionObserver(([e]) => {
        visible = e.isIntersecting;
        wake();
      });
      io.observe(canvas);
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
        acc += dt;
        while (acc >= 1 / 60) {
          sim.step();
          acc -= 1 / 60;
        }
        draw(dt);
      };
      if (reduce) {
        for (let i = 0; i < 240; i++) sim.step();
        draw(0);
      } else raf = requestAnimationFrame(frame);
      return () => {
        cancelAnimationFrame(raf);
        offInput();
        document.removeEventListener('visibilitychange', wake);
        ro.disconnect();
        io.disconnect();
        sim.close();
      };
    }
  }, [def]);

  return <canvas ref={ref} className={className} aria-hidden />;
}
