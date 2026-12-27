/* The tutorial: a real game running in this tab (game/inTab.ts, the lessons in game/tutorialCore.ts) on a small map, with a checklist of objectives.
 Each step is set up on the field (you and the bot placed, the bot kept idle until its step) and completed by real
 game events from the room: a boost, a grab, a capture, a return. Progress is saved in this browser. */
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Flair, Link } from '../ui/bits';
import { claimTutorialReward } from '../lib/tutorial';
import { refreshMe } from '../lib/me';
import { Coin } from '../ui/storebits';
import { POWERUP_INFO, type PowerupKind } from '../../shared/constants';
import { puName } from '../../shared/puInfo';
import { TUTORIAL_MAP } from '../../shared/maps/tutorial';
import type { UserLite } from '../../server/hostTypes';
import { localUser } from '../game/localBits';
import { InTab } from '../game/inTab';
import type { TutorialOut } from '../game/tutorialCore';
import { sfx } from '../game/sound';
import { keyLabel, useSettings } from '../lib/settings';
import { useMe } from '../lib/me';
import { loadProgress, saveProgress, STEP_TITLE, STEPS, type Mark, type StepId } from '../lib/tutorial';
import Play, { type LocalPlay } from './Play';
import '../game/tutorial.css';

/* The checklist's side of the lessons. The lessons themselves run on the room, where it runs (game/tutorialCore.ts:
 the in-tab worker, or the page without one); this keeps what they last said, plays the step's sound and saves the
 progress in this browser. */
class Coach {
  i: number;
  marks: Partial<Record<StepId, Mark>>;
  note = '';
  justDone = false;
  outcome: 'won' | 'lost' | null = null;
  ready = false;
  got: PowerupKind | null = null;
  private mark: { x: number; y: number } | null = null;
  private listeners = new Set<() => void>();
  readonly game: InTab<'tutorial'>;

  constructor(user: () => UserLite) {
    const p = loadProgress();
    this.i = p.step;
    this.marks = p.marks;
    this.ready = this.i >= STEPS.length;
    this.game = new InTab({
      kind: 'tutorial',
      core: { map: TUTORIAL_MAP, isPrivate: true, settings: { bots: false, teamSize: 1, botLevel: 'rookie', listed: false } },
      init: { progress: p },
      user,
      onOut: (m) => this.got1(m),
    });
  }

  private got1(m: TutorialOut) {
    if (m.k === 'done') sfx.stepDone();
    else if (m.k === 'save') saveProgress(m.p);
    else {
      const v = m.v;
      const changed = v.i !== this.i || v.marks !== this.marks || v.note !== this.note || v.justDone !== this.justDone || v.outcome !== this.outcome || v.ready !== this.ready || v.got !== this.got;
      Object.assign(this, { i: v.i, marks: v.marks, note: v.note, justDone: v.justDone, outcome: v.outcome, ready: v.ready, got: v.got });
      this.mark = v.marker;
      if (changed) this.emit();
    }
  }

  get step(): StepId | null {
    return STEPS[this.i] ?? null;
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private emit() {
    this.listeners.forEach((l) => l());
  }

  /* where the ring on the field points */
  marker() {
    return this.mark;
  }

  skip() {
    this.game.call({ m: 'skip', a: [] });
  }
  restart() {
    this.game.call({ m: 'restart', a: [] });
  }
  startOver() {
    this.game.call({ m: 'startOver', a: [] });
  }
  /* for tests (dev builds only): put your ball somewhere */
  testMove(x: number, y: number) {
    this.game.call({ m: 'testMove', a: [x, y] });
  }
}

export default function Tutorial() {
  const me = useMe();
  const meRef = useRef(me);
  meRef.current = me;
  const coach = useMemo(() => new Coach(() => localUser(meRef.current)), []);
  const game = coach.game;
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __tutorial?: Coach }).__tutorial = coach;
    return () => game.close();
  }, [game, coach]);
  const local = useMemo<LocalPlay>(() => ({ connect: () => game.connect(), marker: () => coach.marker(), exitTo: '/learn', endScreen: false }), [game, coach]);
  return (
    <Play local={local}>
      <Checklist coach={coach} />
    </Play>
  );
}

/* Finishing pays out once per account: the Graduate flair and 100 credits. Guests sign in to get it. */
function TutorialReward() {
  const me = useMe();
  const [got, setGot] = useState<{ flair: string | null; credits: number } | null | 'claimed'>(null);
  useEffect(() => {
    if (!me) return;
    void claimTutorialReward(me.id).then((r) => {
      setGot(r ?? 'claimed');
      if (r) void refreshMe();
    });
  }, [me?.id]);
  if (me === undefined) return null;
  if (!me) {
    return (
      <div className="tut-reward">
        <Flair id="graduate" size={22} />
        <span><Link to="/account">Sign in</Link> to get the Graduate flair and 100 TagCoins.</span>
      </div>
    );
  }
  if (got && got !== 'claimed' && (got.flair || got.credits)) {
    return (
      <div className="tut-reward got">
        <Flair id="graduate" size={22} />
        <span>
          {got.flair ? 'Graduate flair' : ''}
          {got.flair && got.credits ? ' and ' : ''}
          {got.credits ? <><Coin size={14} /> {got.credits} TagCoins</> : ''} added.
        </span>
      </div>
    );
  }
  return null;
}

function Checklist({ coach }: { coach: Coach }) {
  const [, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => coach.subscribe(force), [coach]);
  const k = useSettings().keys;
  const step = coach.step;
  const doneCount = STEPS.filter((s) => coach.marks[s] === 'done').length;
  /* buttons give focus back to the game, so Space and Enter go to the game, not the button */
  const tap = (fn: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    fn();
  };

  if (coach.ready) {
    return (
      <div className="tut-ready" role="dialog" aria-label="Tutorial done">
        <div className="tut-ready-card">
          <div className="tut-ready-check"><Check size={30} /></div>
          <h2>You're ready</h2>
          <p>Public games are 4 on 4, 6 minutes. A 3 capture lead wins.</p>
          <TutorialReward />
          <div className="tut-ready-actions">
            <Link to="/play" className="btn primary">Play now</Link>
            <Link to="/bots" className="btn">Play vs bots</Link>
          </div>
          <button className="link tut-again" onClick={tap(() => coach.startOver())}>Start the tutorial over</button>
        </div>
      </div>
    );
  }

  const move = (
    <>
      <Keys codes={[k.up[0], k.left[0], k.down[0], k.right[0]]} />
      {k.up[1] && k.left[1] && k.down[1] && k.right[1] && <> or <Keys codes={[k.up[1], k.left[1], k.down[1], k.right[1]]} /></>}
    </>
  );
  const hints: Record<StepId, React.ReactNode> = {
    roll: <>Hold {move} to roll. Reach the yellow ring.</>,
    spikes: <>Spikes pop you. Weave past them to the ring, or hit one and respawn.</>,
    boost: <>Roll over the boost pad to shoot forward.</>,
    grab: <>Roll over the blue flag to take it.</>,
    home: <>Touch your red flag to score. It has to be at home.</>,
    carrier: <>A bot is taking your flag. Touch it to pop it and send the flag home.</>,
    powerup: (
      <>
        Roll over the powerup. Each lasts 20 seconds.
        <span className="tut-pus">
          <span className="tut-pu blast"><b>{POWERUP_INFO.blast.name}</b> Blasts every ball near you away, teammates too, when a tag would pop you. <Keys codes={[k.action[0] ?? 'Space']} /> sets it off.</span>
          <span className="tut-pu grip"><b>{POWERUP_INFO.grip.name}</b> Much quicker acceleration.</span>
          <span className="tut-pu hunter"><b>{POWERUP_INFO.hunter.name}</b> Touch any enemy to pop them.</span>
        </span>
      </>
    ),
    bomb: <>Roll onto the bomb. It pushes every ball near it.</>,
    finish: <>One on one against a training bot. Grab its flag and bring it home.</>,
  };
  const note = coach.justDone ? (coach.got ? `You got ${puName(coach.got)}.` : 'Nice.') : coach.note;

  return (
    <div className="tut" aria-live="polite">
      <div className="tut-head">
        <span className="tut-kicker">Tutorial</span>
        <span className="tut-count">{doneCount} of {STEPS.length}</span>
      </div>
      <ol className="tut-steps">
        {STEPS.map((id, n) => {
          const mark = coach.marks[id];
          const on = id === step;
          return (
            <li key={id} className={`tut-step${on ? ' on' : ''}${mark ? ` ${mark}` : ''}${on && coach.justDone ? ' just' : ''}`}>
              <span className="tut-mark" aria-hidden>{mark === 'done' ? <Check size={12} /> : mark === 'skipped' ? <span className="tut-skip" /> : n + 1}</span>
              <span className="tut-title">{STEP_TITLE[id]}{mark === 'skipped' && <span className="tut-sr"> (skipped)</span>}</span>
              {on && (
                <div className="tut-hint">
                  <p>{hints[id]}</p>
                  {note && <p className="tut-note">{note}</p>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div className="tut-actions">
        <button className="btn ghost" onClick={tap(() => coach.restart())}>Restart step</button>
        <button className="btn ghost" onClick={tap(() => coach.skip())}>Skip step</button>
      </div>
    </div>
  );
}

function Keys({ codes }: { codes: string[] }) {
  return (
    <span className="tut-keys">
      {codes.filter(Boolean).map((c, i) => <kbd key={i}>{keyLabel(c)}</kbd>)}
    </span>
  );
}

function Check({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      <path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
