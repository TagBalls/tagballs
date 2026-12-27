import type { GameEvent, PlayerInfo } from '../../shared/protocol';
import { capFeel } from './capCheer';
import { OvertimeCue } from './overtimeCue';

export type SoundCall =
  | { k: 'pop'; near: number; style?: string }
  | { k: 'grab'; ours: boolean }
  | { k: 'capture'; good: boolean; celeb?: string; crowd: 'cheer' | 'aww' | 'neutral' }
  | { k: 'ret'; good: boolean }
  | { k: 'boost'; near: number }
  | { k: 'kick'; near: number; s: number }
  | { k: 'bomb'; near: number }
  | { k: 'horn'; horn: string; near: number }
  | { k: 'emote'; near: number }
  | { k: 'fun'; f: string; near: number }
  | { k: 'spray'; near: number }
  | { k: 'egg'; part: 'toss' | 'splat'; near: number }
  | { k: 'portal'; near: number }
  | { k: 'freeze' | 'shock' | 'slowmo' | 'blink'; near: number }
  | { k: 'powerup' }
  | { k: 'overtime' }
  | { k: 'clutch' };

/* what the viewer knows at this moment */
export interface SoundEnv {
  /* 0.15 to 1 by distance from the camera */
  near(x: number, y: number): number;
  teamOf(id: number): number;
  /* the team the recording is watched for (the followed ball's) */
  pov(): number;
  /* the ball followed (its pickups ring the bell, as yours do in play) */
  you(): number;
  /* where a ball is now; `last`: or where it was last seen alive (a pop) */
  ball(id: number, last?: boolean): { x: number; y: number } | undefined;
  feature(i: number): { cx: number; cy: number } | undefined;
  player(id: number): PlayerInfo | undefined;
  /* a player this viewer has hidden (lib/ignore.ts) or whose horn they muted (lib/hornMute.ts): no horn */
  hidden(id: number): boolean;
  emotes?(id: number): boolean;
  taunts?(id: number): boolean;
}
const tauntOk = (env: SoundEnv, id: number) => (env.taunts ?? env.emotes)?.(id) ?? true;

/* the kinds that can make a sound */
const SOUND_KINDS: ReadonlySet<GameEvent['k']> = new Set<GameEvent['k']>(['pop', 'grab', 'cap', 'ret', 'boost', 'kick', 'bomb', 'blast', 'horn', 'emote', 'fun', 'spray', 'eggToss', 'portal', 'freeze', 'shock', 'slowmo', 'blink', 'pu']);

/* the sound an event makes now, or null */
export function soundOf(ev: GameEvent, env: SoundEnv): SoundCall | null {
  switch (ev.k) {
    case 'pop': {
      const b = env.ball(ev.id, true);
      return b ? { k: 'pop', near: env.near(b.x, b.y), style: env.player(ev.id)?.pop } : null;
    }
    case 'grab':
      return { k: 'grab', ours: env.teamOf(ev.id) === env.pov() };
    case 'cap': {
      /* (as in play, from the team the recording is watched for: game/capCheer.ts) */
      const feel = capFeel({ id: ev.id, team: ev.team, you: -1, myTeam: env.pov(), noTeams: false });
      return { k: 'capture', good: feel.good, celeb: feel.celebrate ? env.player(ev.id)?.celeb : undefined, crowd: feel.crowd === 'groan' ? 'aww' : feel.crowd };
    }
    case 'ret':
      return ev.by ? { k: 'ret', good: !env.pov() || env.teamOf(ev.by) === env.pov() } : null;
    case 'boost': {
      const b = env.ball(ev.id);
      return b ? { k: 'boost', near: env.near(b.x, b.y) } : null;
    }
    case 'kick':
      return { k: 'kick', near: env.near(ev.x, ev.y), s: ev.s };
    case 'bomb':
    case 'blast':
      return { k: 'bomb', near: env.near(ev.x, ev.y) };
    case 'horn': {
      if (env.hidden(ev.id)) return null;
      const b = env.ball(ev.id);
      return { k: 'horn', horn: ev.horn, near: b ? env.near(b.x, b.y) : 0.5 };
    }
    case 'emote': {
      /* the soft pop, by how close the ball is (as in play, pages/Play.tsx) */
      if (env.emotes && !env.emotes(ev.id)) return null;
      const b = env.ball(ev.id);
      return { k: 'emote', near: ev.id === env.you() ? 1 : b ? env.near(b.x, b.y) : 0.3 };
    }
    case 'fun': {
      if (!tauntOk(env, ev.id) || typeof ev.f !== 'string') return null;
      const b = env.ball(typeof ev.to === 'number' ? ev.to : ev.id);
      return { k: 'fun', f: ev.f, near: ev.id === env.you() || ev.to === env.you() ? 1 : b ? env.near(b.x, b.y) : 0.3 };
    }
    case 'spray':
      /* a ground tag's hiss, as in play (pages/Play.tsx): full for the ball followed, others' a little quieter */
      if (env.emotes && !env.emotes(ev.id)) return null;
      return { k: 'spray', near: ev.id === env.you() ? 1 : env.near(ev.x, ev.y) * 0.75 };
    case 'eggToss':
      /* the egg toss's flick, for the ball followed only, as in play (its landing's splat: the viewer's renderer.eggs.onLand) */
      if (!tauntOk(env, ev.id) || ev.id !== env.you()) return null;
      return { k: 'egg', part: 'toss', near: 1 };
    case 'portal': {
      /* by how close the portal taken is (the ball is already at the exit) */
      const f = env.feature(ev.from);
      const v = f ? env.near(f.cx, f.cy) : 0;
      return v > 0.3 ? { k: 'portal', near: v } : null;
    }
    case 'freeze':
    case 'shock':
    case 'slowmo':
      return { k: ev.k, near: ev.k === 'slowmo' && ev.id === env.you() ? 1 : env.near(ev.x, ev.y) };
    case 'blink':
      return { k: 'blink', near: ev.id === env.you() ? 1 : env.near(ev.x1, ev.y1) };
    case 'pu':
      return ev.id === env.you() ? { k: 'powerup' } : null;
    default:
      return null;
  }
}

/* the recorded state the phase cues read */
interface PhaseNow {
  phase: string;
  clutch?: unknown;
}

/* Hands out a recording's events as the playhead moves: advance(t) gives each event up to t once, in order; jump(t)
   moves the playhead without giving any (a seek, a clip's loop, the start). Overtime and clutch time starting (the
   same OvertimeCue as the game page) come out as cue calls on the way, never on a jump. */
export class ReplayCursor<E extends { tick: number; ev: GameEvent }> {
  private i = 0;
  private cue = new OvertimeCue();
  constructor(private events: readonly E[], private stateAt: (t: number) => PhaseNow) {}

  /* the first event after t */
  private after(t: number) {
    let lo = 0, hi = this.events.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.events[m].tick <= t) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  jump(t: number) {
    this.i = this.after(t);
    this.cue = new OvertimeCue();
    const s = this.stateAt(t);
    this.cue.update(s.phase);
    this.cue.clutch(s.phase === 'playing' && !!s.clutch);
  }

  /* each event from the last point up to t, then the cues */
  advance(t: number, each: (ev: GameEvent, tick: number) => void, cue?: (c: SoundCall) => void) {
    const ev = this.events;
    while (this.i < ev.length && ev[this.i].tick <= t) {
      const e = ev[this.i++];
      each(e.ev, e.tick);
    }
    const s = this.stateAt(t);
    if (this.cue.clutch(s.phase === 'playing' && !!s.clutch)) cue?.({ k: 'clutch' });
    if (this.cue.update(s.phase)) cue?.({ k: 'overtime' });
  }
}

/* does this recording have anything to hear */
export function hasSound(events: readonly { ev: GameEvent }[], states: readonly { v: PhaseNow }[]): boolean {
  return events.some((e) => SOUND_KINDS.has(e.ev.k) && (e.ev.k !== 'ret' || !!e.ev.by)) || states.some((s) => s.v.phase === 'overtime' || !!s.v.clutch);
}

/* the sound module's sounds a call plays (game/sound.ts; passed in, so this file stays pure) */
export interface SoundOut {
  sfx: {
    pop(near: number, style?: string): void;
    grab(): void;
    enemyGrab(): void;
    capture(good: boolean, celeb?: string): void;
    ret(good?: boolean): void;
    boost(near: number): void;
    kick(near?: number, k?: number): void;
    bomb(near: number): void;
    portal(near?: number): void;
    freeze(near: number): void;
    shock(near: number): void;
    slowmo(near: number): void;
    blink(near: number): void;
    powerup(): void;
    overtime(): void;
  };
  crowdSfx: { cheer(): void; aww(): void; neutral(): void };
  playHorn(id: string, near: number): void;
  emote?(near: number): void;
  funSound?(key: string, near: number): void;
  spray?(near: number): void;
  egg?(part: 'toss' | 'splat', near: number): void;
  overtimeStart(): void;
}

export function playCall(c: SoundCall, o: SoundOut) {
  const s = o.sfx;
  switch (c.k) {
    case 'pop': return s.pop(c.near, c.style);
    case 'grab': return c.ours ? s.grab() : s.enemyGrab();
    case 'capture':
      s.capture(c.good, c.celeb);
      return o.crowdSfx[c.crowd]();
    case 'ret': return s.ret(c.good);
    case 'boost': return s.boost(c.near);
    case 'kick': return s.kick(c.near, c.s);
    case 'bomb': return s.bomb(c.near);
    case 'horn': return o.playHorn(c.horn, c.near);
    case 'emote': return o.emote?.(c.near);
    case 'fun': return o.funSound?.(c.f, c.near);
    case 'spray': return void o.spray?.(c.near);
    case 'egg': return void o.egg?.(c.part, c.near);
    case 'portal': return s.portal(c.near);
    case 'freeze': return s.freeze(c.near);
    case 'shock': return s.shock(c.near);
    case 'slowmo': return s.slowmo(c.near);
    case 'blink': return s.blink(c.near);
    case 'powerup': return s.powerup();
    case 'overtime': return o.overtimeStart();
    case 'clutch': return s.overtime();
  }
}
