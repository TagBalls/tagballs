/* The tutorial's lessons, room side, with no DOM (they run where the room runs: the in-tab worker, game/tabHost.ts, or
 the page). Each step is set up on the field (you and the bot placed, the bot kept idle until its step) and completed
 by real game events from the room: a boost, a grab, a capture, a return. What the checklist shows goes to the page
 (pages/Tutorial.tsx) as a TutorialView, with the sound and the saved progress as their own messages. Game events
 arrive while the room is mid-tick, so they only note what happened; anything that changes the field waits for the
 end of the tick (queue).
 The steps read the Rust room (game/localCore.ts) through its peek and change it through its acts (server-rs scenario.rs Tut: the bot's keys held and its brain
 off until its step wants it; a ball placed, a respawn hurried, a feature readied, the field set up, the last round's
 settings and the host's start). */
import { TEAM_BLUE, TEAM_RED, type PowerupKind } from '../../shared/constants';
import type { EndResult, GameEvent, ServerMsg } from '../../shared/protocol';
import type { FeatureType } from '../../shared/map';
import { TUTORIAL_SPOTS as SPOT } from '../../shared/maps/tutorial';
import type { RsAct, RsHost, RsPeek } from '../../server/rsRoom';
import { STEPS, type Mark, type Progress, type StepId } from '../lib/tutorial';
import type { LocalCore } from './localCore';

type Spot = { x: number; y: number };
/* a ball as the steps read it, from whichever room plays */
interface Ball { id: number; team: number; bot: boolean; alive: boolean; x: number; y: number; carrying: number }
/* the bot waits here when it isn't part of the step */
const BENCH: Spot = { x: 30.5, y: 14.5 };
/* a short pause on the check mark before the next step is set up */
const NEXT_TICKS = 80;

/* what the checklist shows */
interface TutorialView {
  i: number;
  marks: Partial<Record<StepId, Mark>>;
  /* a line under the hint about what just happened */
  note: string;
  /* the step just finished: its check shows for a moment */
  justDone: boolean;
  /* the last step's result, and the "You're ready" card */
  outcome: 'won' | 'lost' | null;
  ready: boolean;
  got: PowerupKind | null;
  /* where the ring on the field points */
  marker: Spot | null;
}

/* to the page: the view changed, a step was done (its sound), or the progress to keep */
export type TutorialOut = { k: 'view'; v: TutorialView } | { k: 'done' } | { k: 'save'; p: Progress };

export interface TutorialInit {
  progress: Progress;
}

export class TutorialCore {
  private i: number;
  private marks: Partial<Record<StepId, Mark>>;
  private note = '';
  private justDone = false;
  private outcome: 'won' | 'lost' | null = null;
  private ready = false;
  private got: PowerupKind | null = null;
  private youId = 0;
  private botId = -1;
  private botOnNow = false;
  private moves = new Map<number, Spot>();
  private jobs: { at: number; fn: () => void }[] = [];
  private spikePopped = false;
  private lastMarker = '';
  /* the Rust room's peek this tick (null: read it again) */
  private pk: RsPeek | null = null;

  constructor(readonly core: LocalCore, o: TutorialInit, private out: (m: TutorialOut) => void) {
    this.i = o.progress.step;
    this.marks = o.progress.marks;
    this.ready = this.i >= STEPS.length;
    core.setup({ settings: { botLevel: 'rookie' } });
    /* (the Rust room: the bot held until its step, before anyone is seated) */
    core.onRoom((h) => h.scenario((x) => x.hook({ spawn: null, fallback: null, team: TEAM_RED, fill: 'none', tut: { on: this.botOnNow } })));
    core.onStep(() => {
      this.pk = null;
      this.tick();
    });
    core.onMessage((m) => this.message(m));
    this.emit();
  }

  private get step(): StepId | null {
    return STEPS[this.i] ?? null;
  }
  /* ---------- the room ---------- */

  /* the Rust room playing this game, while it does (null: still picking, or nothing plays) */
  private get rs(): RsHost | null {
    return this.core.rs;
  }
  private peek(): RsPeek | null {
    const h = this.rs;
    if (!h || h.rs.dead) return null;
    return (this.pk ??= h.rs.peek());
  }
  private ballOf(id: number): Ball | null {
    const pk = this.peek();
    if (pk) {
      const b = pk.players.find((p) => p.id === id);
      return b ? { id, team: b.team, bot: b.bot, alive: b.alive && b.x !== null, x: b.x ?? 0, y: b.y ?? 0, carrying: b.carrying } : null;
    }
    /* (while the room is picked: nobody is seated yet) */
    return null;
  }
  /* the human in this game (room.ts humans()[0]) */
  private firstHuman(): Ball | null {
    const b = this.peek()?.players.find((p) => !p.bot && !p.spare);
    return b ? this.ballOf(b.id) : null;
  }
  private get you() {
    return this.ballOf(this.youId);
  }
  private get tickNow() {
    const h = this.rs;
    return h && !h.rs.dead ? h.rs.tick : 0;
  }
  /* a call on the Rust room, when it plays (its answer; false while it is picked) */
  private act(a: RsAct): boolean {
    const h = this.rs;
    if (!h) return false;
    this.pk = null;
    return h.scenario((x) => x.act(a)) ?? false;
  }
  /* the bot thinks on its own only while its step wants it */
  private get botOn() {
    return this.botOnNow;
  }
  private set botOn(v: boolean) {
    if (v === this.botOnNow) return;
    this.botOnNow = v;
    this.act({ a: 'tutBot', on: v });
  }

  private view(): TutorialView {
    return { i: this.i, marks: this.marks, note: this.note, justDone: this.justDone, outcome: this.outcome, ready: this.ready, got: this.got, marker: this.marker() };
  }
  private emit() {
    const v = this.view();
    this.lastMarker = JSON.stringify(v.marker);
    this.out({ k: 'view', v });
  }

  /* run at the end of a tick, `delay` ticks from now */
  private queue(fn: () => void, delay = 0) {
    this.jobs.push({ at: this.tickNow + delay, fn });
  }

  /* where the ring on the field points */
  private marker(): Spot | null {
    if (this.justDone || this.ready) return null;
    switch (this.step) {
      case 'roll': return SPOT.roll;
      case 'spikes': return SPOT.spikeEnd;
      case 'boost': return SPOT.boost;
      case 'grab': return SPOT.blueFlag;
      case 'home': return this.carryingBlue() ? SPOT.redFlag : SPOT.blueFlag;
      case 'carrier': {
        const b = this.botId >= 0 ? this.ballOf(this.botId) : null;
        return b?.alive && b.carrying >= 0 ? { x: b.x, y: b.y } : null;
      }
      case 'powerup': return SPOT.powerup;
      case 'bomb': return SPOT.bomb;
      default: return null;
    }
  }

  private carryingBlue() {
    const you = this.you;
    return !!you && you.carrying >= 0 && this.core.map.features[you.carrying]?.team === TEAM_BLUE;
  }

  /* ---------- the tick ---------- */

  private tick() {
    this.run();
    /* the ring follows the carrier (or moves to the other flag): only when it changed */
    const m = this.marker();
    const key = JSON.stringify(m);
    if (key !== this.lastMarker) this.emit();
  }

  private run() {
    const first = this.firstHuman();
    if (!first) return;
    if (first.id !== this.youId) {
      /* seated (or seated again after a reconnect): set up where we are */
      this.youId = first.id;
      this.setup();
    }
    for (const [id, at] of this.moves) {
      const p = this.ballOf(id);
      if (!p) this.moves.delete(id);
      else if (p.alive) {
        this.place(id, at);
        this.moves.delete(id);
      } else this.hurry(id);
    }
    const t = this.tickNow;
    const due = this.jobs.filter((j) => t >= j.at);
    this.jobs = this.jobs.filter((j) => t < j.at);
    for (const j of due) j.fn();
    const you = this.you;
    if (this.justDone || this.ready || !you?.alive) return;
    const pos = you;
    const at = (s: Spot, r: number) => Math.hypot(pos.x - s.x, pos.y - s.y) < r;
    if (this.step === 'roll' && at(SPOT.roll, 0.85)) this.complete();
    if (this.step === 'spikes' && at(SPOT.spikeEnd, 1.1)) this.complete();
  }

  private message(m: ServerMsg) {
    /* (the room as this message leaves it: the Rust room's peek read again) */
    this.pk = null;
    if (m.t === 'ev') for (const ev of m.ev) this.event(ev);
    else if (m.t === 'end') this.ended(m.result);
  }

  private flagTeam(i: number) {
    return this.core.map.features[i]?.team ?? 0;
  }

  private event(ev: GameEvent) {
    if (this.justDone || this.ready) return;
    const you = this.youId;
    const botId = this.botId;
    switch (this.step) {
      case 'spikes':
        if (ev.k === 'pop' && ev.id === you && ev.cause === 'spike') {
          this.spikePopped = true;
          this.say('Popped. You come back in 3 seconds.');
        } else if (ev.k === 'spawn' && ev.id === you && this.spikePopped) this.complete();
        break;
      case 'boost':
        if (ev.k === 'boost' && ev.id === you) this.complete();
        break;
      case 'grab':
        if (ev.k === 'grab' && ev.id === you && this.flagTeam(ev.flag) === TEAM_BLUE) this.complete();
        break;
      case 'home':
        if (ev.k === 'cap' && ev.id === you) this.complete();
        else if (ev.k === 'grab' && ev.id === you) this.say('');
        else if (ev.k === 'pop' && ev.id === you) this.say('You dropped it. Take the blue flag again.');
        break;
      case 'carrier':
        if (ev.k === 'grab' && ev.id === botId && this.flagTeam(ev.flag) === TEAM_RED) this.say('Catch it before it gets home.');
        else if (ev.k === 'ret' && ev.by === you && this.flagTeam(ev.flag) === TEAM_RED) this.complete();
        else if (ev.k === 'cap' && ev.id === botId) {
          this.say('It got away. Try again.');
          this.botOn = false;
          this.queue(() => this.setup(true), 100);
        }
        break;
      case 'powerup':
        if (ev.k === 'pu' && ev.id === you) {
          this.got = ev.kind;
          this.complete();
        }
        break;
      case 'bomb':
        if (ev.k === 'bomb') this.complete();
        break;
    }
  }

  private ended(r: EndResult) {
    if (this.step !== 'finish' || this.justDone) return;
    this.botOn = false;
    const team = this.you?.team ?? TEAM_RED;
    if (r.winner === team) {
      this.outcome = 'won';
      /* let the slow-motion finish play before the card */
      this.complete(170);
    } else {
      this.outcome = 'lost';
      this.say(r.winner ? 'The bot got this one. Next round in a moment.' : 'A tie. Next round in a moment.');
      this.queue(() => this.setup(true), 240);
    }
  }

  private say(note: string) {
    if (this.note === note) return;
    this.note = note;
    this.emit();
  }

  private complete(delay = NEXT_TICKS) {
    const id = this.step;
    if (!id || this.justDone) return;
    this.marks = { ...this.marks, [id]: 'done' };
    this.justDone = true;
    this.out({ k: 'done' });
    this.save(this.i + 1);
    this.emit();
    this.queue(() => this.advance(), delay);
  }

  private advance() {
    this.justDone = false;
    this.i = Math.min(STEPS.length, this.i + 1);
    this.ready = this.i >= STEPS.length;
    this.save(this.i);
    if (!this.ready) this.setup();
    this.emit();
  }

  private save(step: number) {
    this.out({ k: 'save', p: { step, marks: this.marks } });
  }

  /* ---------- buttons ---------- */

  skip() {
    this.queue(() => {
      const id = this.step;
      if (!id) return;
      if (this.marks[id] !== 'done') this.marks = { ...this.marks, [id]: 'skipped' };
      this.jobs = [];
      this.advance();
    });
  }

  restart() {
    this.queue(() => {
      this.jobs = [];
      this.justDone = false;
      this.setup(true);
      this.emit();
    });
  }

  startOver() {
    this.queue(() => {
      this.jobs = [];
      this.marks = {};
      this.i = 0;
      this.ready = false;
      this.justDone = false;
      this.save(0);
      this.setup(true);
      this.emit();
    });
  }

  /* for tests (dev builds only): put your ball somewhere */
  testMove(x: number, y: number) {
    this.queue(() => {
      if (this.you) this.move(this.youId, { x, y });
    });
  }

  /* ---------- setting up a step ---------- */

  private setup(again = false) {
    const you = this.you;
    if (!you) return;
    const youId = you.id;
    const step = this.step;
    this.note = '';
    this.outcome = null;
    this.got = null;
    this.spikePopped = false;
    this.botOn = false;
    this.moves.clear();
    /* back to free play (a finished or running match ends), nothing held unless the step needs it */
    const drop = !(step === 'home' && this.carryingBlue());
    this.act({ a: 'tutSetup', drop });
    if (this.botId >= 0 && this.ballOf(this.botId) && step !== 'carrier' && step !== 'finish') this.move(this.botId, BENCH);
    switch (step) {
      case 'roll':
        this.move(youId, SPOT.start);
        break;
      case 'spikes':
        this.move(youId, SPOT.spikeStart);
        break;
      case 'boost':
        this.ready1('boost', SPOT.boost);
        this.move(youId, SPOT.boostStart);
        break;
      case 'grab':
        if (again) this.move(youId, SPOT.start);
        break;
      case 'home':
        if (!this.carryingBlue()) {
          this.move(youId, { x: SPOT.blueFlag.x - 3, y: SPOT.blueFlag.y });
          this.note = 'Take the blue flag first.';
        }
        break;
      case 'carrier': {
        const bot = this.ensureBot();
        this.move(youId, SPOT.carrierYou);
        if (bot >= 0) this.move(bot, SPOT.carrierBot);
        /* a beat to look before it moves */
        this.queue(() => (this.botOn = true), 45);
        break;
      }
      case 'powerup':
        this.ready1('powerup', SPOT.powerup);
        this.move(youId, SPOT.powerupStart);
        break;
      case 'bomb':
        this.ready1('bomb', SPOT.bomb);
        this.move(youId, SPOT.bombStart);
        break;
      case 'finish': {
        this.ensureBot();
        const last = { capLimit: 1, mercy: 0, timeLimitMin: 3, botLevel: 'trainee' } as const;
        /* (the bot's tag shows its level: the room says the list as it changes) */
        this.act({ a: 'tutSettings', settings: last });
        this.botOn = true;
        /* starts like a private game: countdown, everyone at their spawn */
        this.act({ a: 'tutStart' });
        break;
      }
    }
    this.emit();
  }

  /* bring a boost, bomb or powerup back now if it's resting (the room's own timer does it next tick) */
  private ready1(type: FeatureType, near: Spot) {
    const f = this.core.map.features.find((x) => x.type === type && Math.hypot(x.cx - near.x, x.cy - near.y) < 1);
    if (!f) return;
    this.act({ a: 'featNow', i: f.i });
  }

  private move(id: number, at: Spot) {
    this.moves.set(id, at);
    if (this.ballOf(id)?.alive) {
      this.place(id, at);
      this.moves.delete(id);
    }
  }

  /* a ball at a spot, stopped */
  private place(id: number, at: Spot) {
    this.act({ a: 'tutPlace', id, x: at.x, y: at.y });
  }

  /* a popped ball comes back next tick (to be moved) */
  private hurry(id: number) {
    this.act({ a: 'tutSoon', id });
  }

  /* the one bot, on blue; it only thinks while its step wants it to. Its id (-1: none came) */
  private ensureBot(): number {
    const pk = this.peek();
    if (!pk) return (this.botId = -1);
    let id = pk.players.find((p) => p.bot)?.id ?? 0;
    if (!id) id = this.rs!.scenario((x) => x.addBot(TEAM_BLUE)) ?? 0;
    this.pk = null;
    this.botId = id || -1;
    return this.botId;
  }
}
