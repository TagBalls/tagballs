/* Play alone on a course (pages/CoursePlay.tsx): the plain game on the course's map (no bots, warmup, the room times
   the run), which the page can pause: held, the room takes no step (RsHost.paused), so its tick and the run's time
   stand still (lib/coursePause.ts).
   With `record` (a verified run, shared/soloLog.ts; the seed and t0 are the room token's): the room's clock runs on
   its ticks (LocalCore rsT0), and after
   each step the keys the room played for your ball are kept (changes only), with the restart and pop presses; the
   page is told when a run starts ('go'), of a restart press ('restart') and, at the finish, gets the log ('log'). Costs one read of the balls a tick. */
import type { LocalCore } from './localCore';
import { KIND_POP, KIND_RESTART, SoloRecorder, toB64u, encodeSoloLog, tooLong } from '../../shared/soloLog';

export interface CourseInit {
  record?: { seed: number; t0: number };
  /* (a gravity race against this many bots, for testing in the tab: shared/gravRaceLive.ts; never with `record`) */
  race?: number;
  /* (an adventure, pages/AdventurePlay.tsx: with `record`, the page is told of each pop, and whether a restart press
     counts, as the replay counts them, server/soloVerify.ts: alive one tick and not the next; a press while an attempt
     is going and the ball alive) */
  count?: boolean;
}
export type CourseOut =
  | { t: 'go' }
  | { t: 'restart'; counted?: boolean }
  | { t: 'pop' }
  | { t: 'log'; seed: number; t0: number; ticks: number; done: number; log: string; over: boolean }
  /* (the log so far, asked for by part(): an adventure's try left before its goal) */
  | { t: 'part'; seed: number; t0: number; ticks: number; log: string; over: boolean };

export class CourseCore {
  private held = false;
  readonly rec: SoloRecorder | null;
  private out: (m: CourseOut) => void;
  private alive = false;
  private going = false;
  constructor(
    private readonly core: LocalCore,
    private readonly init: CourseInit,
    out: (m: CourseOut) => void,
  ) {
    this.out = out;
    const rec = (this.rec = init.record && !init.race ? new SoloRecorder() : null);
    const count = !!init.count && !!rec;
    /* (a race against bots: the host's Start race in the warmup starts it, game/modes/gravRaceHud.tsx) */
    if (init.race) core.setup({ settings: { bots: true, teamSize: Math.ceil((init.race + 1) / 2) }, rules: { gravRace: 1 } });
    core.onSelfMsg((d) => {
      /* (held: a key frame that comes anyway is dropped, never played after; the page's frozen client sends none) */
      if (this.held && typeof d !== 'string') return false;
      if (rec && typeof d === 'string' && (d.includes('"runRestart"') || d.includes('"selfPop"'))) {
        const t = (JSON.parse(d) as { t?: string }).t;
        const tick = core.rs?.rs.tick ?? 0;
        if (t === 'runRestart') {
          rec.press(tick, KIND_RESTART);
          out(count ? { t: 'restart', counted: this.going && this.alive } : { t: 'restart' });
        }
        if (t === 'selfPop') rec.press(tick, KIND_POP);
      }
      return true;
    });
    if (!rec) return;
    const sample = () => {
      const rs = core.rs?.rs;
      if (!rs) return;
      const me = rs.balls().balls.find((b) => !b.bot);
      rec.tick(rs.tick, me?.keys ?? 0);
      if (!count || !me) return;
      if (this.alive && !me.alive) out({ t: 'pop' });
      this.alive = me.alive;
    };
    core.onStep(sample);
    core.onMessage((m) => {
      if (m.t !== 'run') return;
      const r = m as { s?: number; done?: number; off?: string };
      if (typeof r.s === 'number' && r.s >= 0) {
        this.going = true;
        out({ t: 'go' });
      } else if (r.s === -1 && !tooLong(r.off)) this.going = false;
      if (typeof r.done === 'number') {
        this.going = false;
        /* (the finish comes with its tick's frames, before the step's own callback: this tick's keys first) */
        sample();
        const { seed, t0 } = this.init.record!;
        out({ t: 'log', seed, t0, ticks: rec.ticks, done: r.done, log: toB64u(encodeSoloLog(rec.ev)), over: rec.over });
      }
    });
  }

  /* the log so far, to the page as 'part' (nothing without `record`) */
  part() {
    const rec = this.rec;
    if (!rec || !this.init.record) return;
    const { seed, t0 } = this.init.record;
    this.out({ t: 'part', seed, t0, ticks: rec.ticks, log: toB64u(encodeSoloLog(rec.ev)), over: rec.over });
  }

  /* the page's pause on or off (before the room plays: when it does) */
  pause(on: boolean) {
    this.held = on;
    this.core.onRoom((rs) => void (rs.paused = on));
  }
}
