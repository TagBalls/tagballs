/* The map maker tutorial: a coach panel docked under the editor's right panel walks a new player through building a
   small capture the flag map. Each step finishes when the player really does the thing: the map's tiles change, the
   Check tab is clear, or the editor reports an action (markTutorial). Progress lives in localStorage, so a reload
   or a test game in between picks up where it left off. Controls are pointed at with pulsing rings drawn over them
   (found by their data-tut attribute), so the editor's own markup only needs the attribute. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { MapDef, ParsedMap } from '../../shared/map';
import { Link } from '../ui/bits';
import * as I from './icons';
import { motionReduced } from '../lib/motion';

/* things the editor reports when they happen */
type TutEvent = 'blank' | 'test' | 'publish' | 'quickplay';

interface TutCtx {
  def: MapDef;
  parsed: ParsedMap | null;
  modal: string | null;
  newTab: string;
  tab: string;
  errors: number;
  /* null while the account is loading */
  signedIn: boolean | null;
  canShare: boolean;
  /* the name box has been left alone (blurred, or no typing for a moment) */
  nameSettled: boolean;
}

interface Step {
  id: string;
  text: string;
  hint?: string;
  targets?: (c: TutCtx) => string[];
  done?: (c: TutCtx) => boolean;
  event?: TutEvent;
  /* a button that moves on, for steps with nothing to do */
  next?: string;
}

const SOLID = new Set(['#', '=', '~', '&', '$', '7', '9', '1', '3']);
/* wall tiles drawn inside the outer ring a blank map starts with */
const innerWalls = (def: MapDef) => {
  let n = 0;
  const h = def.tiles.length;
  for (let y = 1; y < h - 1; y++) {
    const row = def.tiles[y];
    for (let x = 1; x < row.length - 1; x++) if (SOLID.has(row[x])) n++;
  }
  return n;
};
const count = (c: TutCtx, type: string) => c.parsed?.features.filter((f) => f.type === type).length ?? 0;

const STEPS: Step[] = [
  { id: 'intro', text: 'Build your first map.', hint: 'Each step moves on when you do it.', next: 'Start' },
  {
    id: 'new',
    text: 'Start a new blank map.',
    hint: 'New, then Small, then Create.',
    targets: (c) => (c.modal === 'new' ? (c.newTab === 'blank' ? ['preset-small', 'create-blank'] : ['new-blank']) : ['new']),
    event: 'blank',
  },
  {
    id: 'walls',
    text: 'Draw some walls inside for cover.',
    hint: 'Paint or Box with Wall. Right-click erases.',
    targets: () => ['tool-paint', 'tool-rect', 'tile-#'],
    done: (c) => innerWalls(c.def) >= 8,
  },
  {
    id: 'flags',
    text: 'Place a red flag and a blue flag.',
    hint: 'Pick Flag, then Red or Blue above the list. Put them at opposite ends.',
    targets: () => ['tile-R', 'tile-B'],
    done: (c) => !!c.parsed && c.parsed.flags.some((f) => f.team === 1) && c.parsed.flags.some((f) => f.team === 2),
  },
  {
    id: 'spawns',
    text: 'Add two spawns for each team.',
    hint: 'Pick Spawn, then the team above the list. Near their own flag.',
    targets: () => ['tile-r', 'tile-b'],
    done: (c) => !!c.parsed && c.parsed.spawns[1].length >= 2 && c.parsed.spawns[2].length >= 2,
  },
  {
    id: 'extras',
    text: 'Add a boost, then a spike or a gate.',
    hint: 'Gates need a button. Wire them with W.',
    targets: () => ['tile-o', 'tile-*', 'tile-g'],
    done: (c) => count(c, 'boost') >= 1 && (count(c, 'spike') >= 1 || count(c, 'gate') >= 1),
  },
  {
    id: 'check',
    text: 'Open Check and fix anything red.',
    hint: 'Click a problem to find it.',
    targets: (c) => (c.tab === 'check' ? [] : ['tab-check']),
    done: (c) => c.tab === 'check' && c.errors === 0,
  },
  {
    id: 'name',
    text: 'Give your map a name.',
    hint: 'Click Untitled at the top.',
    targets: () => ['name'],
    done: (c) => c.nameSettled && c.def.name.trim().length >= 2 && c.def.name.trim() !== 'Untitled',
  },
  { id: 'test', text: 'Play it against bots.', hint: 'Come back here when you are done.', targets: () => ['test'], event: 'test' },
  { id: 'publish', text: 'Publish it so anyone can play.', hint: 'It goes on the Maps page.', targets: () => ['publish'], event: 'publish' },
  {
    id: 'quickplay',
    text: 'Try it in a public game.',
    hint: 'Start testing, and real games pick it now and then.',
    targets: (c) => (c.modal === 'share' ? ['start-testing'] : c.canShare ? ['share'] : []),
    event: 'quickplay',
    next: 'Not now',
  },
  { id: 'done', text: 'Your map is live.', hint: 'Open it again any time from Tutorial at the top.', next: 'Finish' },
];
const INDEX: Record<string, number> = Object.fromEntries(STEPS.map((s, i) => [s.id, i]));
/* the steps that count toward progress: everything you do */
const FIRST = INDEX.new;

/* ---------- progress, shared between the editor and the coach ---------- */
const KEY = 'tagballs.editorTutorial';
const OFFER_KEY = 'tagballs.editorTutorialOffer';
interface State { on: boolean; step: string; offered: boolean }

function load(): State {
  let on = false, step = 'intro', offered = false;
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && typeof s.step === 'string' && s.step in INDEX) {
      step = s.step;
      on = !!s.on;
    }
    offered = localStorage.getItem(OFFER_KEY) === '1';
  } catch {
    /* private mode: the tutorial still works for this visit */
  }
  return { on, step, offered };
}
let state: State = load();
const subs = new Set<() => void>();
function set(next: Partial<State>) {
  state = { ...state, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify({ on: state.on, step: state.step }));
    if (state.offered) localStorage.setItem(OFFER_KEY, '1');
  } catch {
    /* best effort */
  }
  subs.forEach((f) => f());
}
const advance = (from: string) => {
  if (state.step === from) set({ step: STEPS[Math.min(STEPS.length - 1, INDEX[from] + 1)].id });
};

/* The editor calls this when something happens; it finishes the current step if that step was waiting for it.
   It saves at once, since a test game navigates away right after. */
export function markTutorial(e: TutEvent) {
  if (state.on && STEPS[INDEX[state.step]].event === e) advance(state.step);
}
/* The top bar's Tutorial button and ?tutorial=1: pick up where you left off, or start over once finished. */
export function openTutorial() {
  set({ on: true, offered: true, step: state.step === 'done' ? 'intro' : state.step });
}
/* the quick start (firstRun.tsx) stands in for the offer, and waits while the tutorial runs */
export function dismissTutorialOffer() {
  if (!state.offered) set({ offered: true });
}
export const useTutorialOn = () => useTutorialState().on;
const useTutorialState = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => state,
  );

/* ---------- the coach panel ---------- */
export function Tutorial({ ctx, offer }: { ctx: Omit<TutCtx, 'nameSettled'>; offer: boolean }) {
  const st = useTutorialState();
  const step = STEPS[INDEX[st.step]];

  /* the name counts once you leave the box or stop typing for a moment */
  const [nameFocus, setNameFocus] = useState(false);
  const [nameIdle, setNameIdle] = useState(true);
  useEffect(() => {
    const on = (e: FocusEvent) => setNameFocus((e.target as HTMLElement | null)?.dataset?.tut === 'name');
    const off = () => setNameFocus(false);
    document.addEventListener('focusin', on);
    document.addEventListener('focusout', off);
    return () => {
      document.removeEventListener('focusin', on);
      document.removeEventListener('focusout', off);
    };
  }, []);
  const firstName = useRef(true);
  useEffect(() => {
    if (firstName.current) {
      firstName.current = false;
      return;
    }
    setNameIdle(false);
    const t = window.setTimeout(() => setNameIdle(true), 1500);
    return () => clearTimeout(t);
  }, [ctx.def.name]);
  const c: TutCtx = { ...ctx, nameSettled: !nameFocus || nameIdle };
  const cRef = useRef(c);
  cRef.current = c;

  /* ?tutorial=1 (the link on How to play) opens it */
  useEffect(() => {
    if (new URLSearchParams(location.search).get('tutorial')) openTutorial();
  }, []);

  /* a step whose goal is met shows a check for a moment, then moves on (unless it was undone meanwhile) */
  const met = st.on && !!step.done?.(c);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!met) {
      setFlash(null);
      return;
    }
    setFlash(step.id);
    const id = step.id;
    const t = window.setTimeout(() => {
      if (STEPS[INDEX[state.step]].done?.(cRef.current)) advance(id);
    }, 900);
    return () => clearTimeout(t);
  }, [met, step.id]);

  const showOffer = !st.on && offer && !st.offered && st.step === 'intro';
  const guestEnd = st.on && step.id === 'publish' && c.signedIn === false;
  const targets = st.on && !guestEnd && flash !== step.id ? step.targets?.(c) ?? [] : [];

  if (showOffer) {
    return (
      <section className="tbe-coach" aria-label="Map maker tutorial" onKeyDown={keepKeys}>
        <div className="tbe-coach-top"><span className="tbe-coach-tag"><I.ITour size={15} />Tutorial</span></div>
        <p className="tbe-coach-text">New to the editor?</p>
        <p className="tbe-coach-hint">Build a small map in a few steps.</p>
        <div className="tbe-coach-foot">
          <button className="btn sm primary" onClick={openTutorial}>Take the tutorial</button>
          <span className="tbe-coach-grow" />
          <button className="tbe-coach-link" onClick={() => set({ offered: true })}>No thanks</button>
        </div>
      </section>
    );
  }
  if (!st.on) return null;

  /* guests finish after testing: publishing needs an account */
  const total = (c.signedIn === false ? INDEX.test : INDEX.quickplay) - FIRST + 1;
  const at = INDEX[step.id] - FIRST;
  const finished = Math.max(0, Math.min(total, at + (flash === step.id ? 1 : 0)));
  const ended = step.id === 'done' || guestEnd;
  const finish = () => set({ on: false, step: 'done' });

  return (
    <>
      <section className={`tbe-coach${flash === step.id || ended ? ' met' : ''}`} aria-label="Map maker tutorial" onKeyDown={keepKeys}>
        <div className="tbe-coach-top">
          <span className="tbe-coach-tag"><I.ITour size={15} />Tutorial</span>
          {step.id !== 'intro' && <span className="tbe-coach-count">{ended ? 'Done' : `${Math.min(total, at + 1)} of ${total}`}</span>}
        </div>
        <div className="tbe-coach-bar" aria-hidden><i style={{ width: `${ended ? 100 : (finished / total) * 100}%` }} /></div>
        <div className="tbe-coach-body" key={guestEnd ? 'guest' : step.id} aria-live="polite">
          <p className="tbe-coach-text">
            {(flash === step.id || ended) && <I.ICheck size={17} />}
            {guestEnd ? 'Your map works.' : step.text}
          </p>
          <p className="tbe-coach-hint">{guestEnd ? 'Sign in to publish it. It stays saved on this device.' : step.hint}</p>
        </div>
        <div className="tbe-coach-foot">
          {guestEnd ? (
            <>
              <Link to="/account" className="btn sm primary">Sign in</Link>
              <button className="btn sm ghost" onClick={finish}>Finish</button>
            </>
          ) : step.next ? (
            <button className={`btn sm${step.id === 'quickplay' ? ' ghost' : ' primary'}`} onClick={() => (step.id === 'done' ? finish() : advance(step.id))}>{step.next}</button>
          ) : null}
          <span className="tbe-coach-grow" />
          {!ended && step.id !== 'intro' && <button className="tbe-coach-link" onClick={() => set({ step: 'intro' })}>Restart</button>}
          {!ended && <button className="tbe-coach-link" onClick={() => set({ on: false })}>Skip tutorial</button>}
        </div>
      </section>
      <Rings ids={targets} />
    </>
  );
}

/* Space and Enter press the coach's buttons instead of reaching the editor's shortcuts (Space pans). */
const keepKeys = (e: React.KeyboardEvent) => {
  if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
};

/* ---------- rings over the controls a step points at ---------- */
interface Ring { key: string; x: number; y: number; w: number; h: number; r: string }

export function Rings({ ids }: { ids: string[] }) {
  const [rings, setRings] = useState<Ring[]>([]);
  const idKey = ids.join(' ');
  /* bring a tile scrolled out of sight in the palette into view once per step */
  useEffect(() => {
    for (const id of ids) {
      const el = find(id);
      const list = el?.closest('.tbe-palette-list');
      if (el && list) {
        /* centered, so the tiles listed after it (the blue flag after the red) show too */
        const r = el.getBoundingClientRect(), box = list.getBoundingClientRect();
        if (r.top < box.top + 40 || r.bottom > box.bottom - 80) {
          const smooth = !motionReduced();
          list.scrollBy({ top: r.top - box.top - box.height / 2 + r.height, behavior: smooth ? 'smooth' : 'auto' });
        }
        break;
      }
    }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [idKey]);
  useEffect(() => {
    if (!ids.length) {
      setRings([]);
      return;
    }
    let raf = 0;
    let last = '';
    let still = 0;
    const wake = () => {
      still = 0;
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const tick = () => {
      raf = still < STILL_FRAMES ? requestAnimationFrame(tick) : 0;
      /* with a dialog open, only what's in the dialog */
      const modal = document.querySelector('.tbe-modal');
      const next: Ring[] = [];
      for (const id of ids) {
        const el = find(id);
        if (!el || (modal && !modal.contains(el))) continue;
        let r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        /* clipped by the scrolling list it sits in */
        const box = el.closest('.tbe-palette-list, .tbe-panel-body, .tbe-modal')?.getBoundingClientRect();
        if (box && (r.bottom < box.top + 4 || r.top > box.bottom - 4)) continue;
        if (box) r = new DOMRect(r.x, Math.max(r.y, box.top), r.width, Math.min(r.bottom, box.bottom) - Math.max(r.y, box.top));
        const rad = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 8;
        next.push({ key: id, x: r.x - 4, y: r.y - 4, w: r.width + 8, h: r.height + 8, r: `${rad + 4}px` });
      }
      const sig = next.map((g) => `${g.key}${Math.round(g.x)},${Math.round(g.y)},${Math.round(g.w)},${Math.round(g.h)}`).join('|');
      if (sig !== last) {
        last = sig;
        still = 0;
        setRings(next);
      } else still++;
    };
    tick();
    const o = { passive: true, capture: true };
    const evs = ['scroll', 'resize', 'pointermove', 'pointerdown', 'keydown', 'wheel', 'transitionend', 'animationend'] as const;
    for (const k of evs) window.addEventListener(k, wake, o);
    /* (the page changing under it: a panel opening, a list filling) */
    const mo = new MutationObserver(wake);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'open'] });
    return () => {
      cancelAnimationFrame(raf);
      for (const k of evs) window.removeEventListener(k, wake, o);
      mo.disconnect();
    };
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [idKey]);
  return (
    <>
      {rings.map((g) => (
        <span key={g.key} className="tbe-tut-ring" aria-hidden style={{ left: g.x, top: g.y, width: g.w, height: g.h, borderRadius: g.r }} />
      ))}
    </>
  );
}
/* frames the rings' targets keep still before the tracking rests */
const STILL_FRAMES = 30;
/* (one control can stand for several ids: a tool group's button carries each of its tools) */
const find = (id: string) => document.querySelector<HTMLElement>(`[data-tut~="${id}"]`);
