/* The tutorial is offered once: the first time a brand-new player presses Play (Home's big button or the top bar's),
   a small choice, "Quick tutorial" or "Just play". Either answer is remembered on this device and Play goes straight
   in from then on. Brand-new: never answered, the tutorial not started, and no XP on a signed-in account. */
import { useEffect, useState } from 'react';
import type { Me } from '../lib/api';
import { navigate } from '../lib/router';
import { loadProgress } from '../lib/tutorial';
import { IconFlag, IconPlay } from './icons';

const KEY = 'tb:first-play';

function answered() {
  try {
    return !!localStorage.getItem(KEY);
  } catch {
    /* storage blocked: never ask (it couldn't be remembered) */
    return true;
  }
}
function remember(v: 'tutorial' | 'play') {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* not remembered */
  }
}

/* an answer given somewhere else (How to play's own Play and Tutorial choices): no need to ask again */
export const answerFirstPlay = remember;

let pending: (() => void) | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

/* a brand-new player: Play shows the choice first (also Play now's tip, ui/keyModes.tsx playNowTip) */
const asksFirst = (me: Me | null | undefined) => !(answered() || loadProgress().step > 0 || (me && me.xp > 0));

/* Play: straight in, or the choice first for a brand-new player */
export function playOrAsk(go: () => void, me: Me | null | undefined) {
  if (!asksFirst(me)) return go();
  pending = go;
  changed();
}

/* the choice itself; mounted once in the site shell (App.tsx) */
export function FirstPlayAsk() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  const open = !!pending;
  const close = () => {
    pending = null;
    changed();
  };
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);
  if (!pending) return null;
  const go = pending;
  return (
    <div className="leave-scrim" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="panel leave-box first-play" role="dialog" aria-label="New here?" data-testid="first-play">
        <h2>New here?</h2>
        <p className="muted">Learn the basics against a bot, or jump into a game.</p>
        <div className="leave-actions">
          <button className="btn" data-testid="first-play-tutorial" onClick={() => { remember('tutorial'); close(); navigate('/tutorial'); }}>
            <IconFlag size={16} />
            Quick tutorial
          </button>
          <button className="btn primary" autoFocus data-testid="first-play-play" onClick={() => { remember('play'); close(); go(); }}>
            <IconPlay size={15} />
            Just play
          </button>
        </div>
      </div>
    </div>
  );
}
