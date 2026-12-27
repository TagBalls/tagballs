import { type RefObject, useEffect, useRef } from 'react';
import { isTouch } from '../lib/device';
import { plainClick } from '../lib/navClick';
import { useMe } from '../lib/me';

import { EMOTE_ACTIONS, getSettings, keyLabel, setSettings, useSettings, type Action, type Settings } from '../lib/settings';
import { DEFAULT_EMOTES } from '../../shared/unlocks';
import { EmoteArt } from './emotes';
import { IconKey } from './icons';
import './hud.css';

type Keys = Settings['keys'];
/* what this game has: Jump (side-view maps), a throw (Eggball, Frisbee, Basketball, Dodgeball), Eggball's pass call and
   click, the page's pause (Play alone on a course) */
interface KeysFor { jump?: boolean; throws?: boolean; egg?: boolean; pause?: boolean }
/* a row: its label and the action whose keys it shows, or the keys themselves (codes, or 'Click') */
type Row = [string, Action | string[]];
interface KeyGroup { title: string; rows: Row[] }

function keyGroups(k: Keys, f: KeysFor): KeyGroup[] {
  const move: Row[] = [['Powerup', 'action'], ['Horn', 'horn']];
  if (f.jump) move.push(['Jump', 'jump']);
  if (f.throws) move.push(['Throw', f.egg ? [...(k.throw ?? []).slice(0, 1), 'Click'] : 'throw']);
  if (f.egg) move.push(['Call for a pass', [...(k.callPass ?? []).slice(0, 1), 'Click']]);
  if (f.pause) move.push(['Pause', 'pause']);
  /* (Esc is the scoreboard with the game's buttons; a Scoreboard key of your own, none by default, the plain one) */
  const scores: Row[] = k.scoreboard?.length ? [['Scores', 'scoreboard'], ['Menu', ['Escape']]] : [['Scores and menu', ['Escape']]];
  return [
    { title: 'Move', rows: move },
    { title: 'Chat', rows: [['Chat', 'chat'], ['Team chat', 'teamChat'], ['Group chat', 'groupChat'], ['Quick chat', 'quickChat'], ['Talk', 'voice']] },
    /* (the emote keys themselves are the strip under the groups) */
    { title: 'Taunts', rows: [['Emote wheel', 'emoteWheel'], ['Emote keys', 'emoteKeys'], ['Outer ring', [...(k.emotePage ?? []).slice(0, 1), ...(k.emoteHold ?? []).slice(0, 1)]], ['Throw egg', 'funThrow'], ['Taunts', 'funWheel'], ['Spray', 'spray']] },
    { title: 'Game', rows: [...scores, ['Whole map', 'map'], ['Mute', 'mute'], ['Switch team', 'switchTeam'], ['Clip', 'clip'], ['Show keys', 'keysHud']] },
  ];
}
/* a row's keys, two at most, a mouse button after a key (; then Right click); a number key's keypad twin (0 and Num 0)
   only when it is the one key */
const codes = (k: Keys, r: Row[1]) => {
  const cs = typeof r === 'string' ? (k[r] ?? []).filter(Boolean) : r.filter(Boolean);
  const mouse = (c: string) => (c.startsWith('Mouse') ? 1 : 0);
  return cs.filter((c) => !c.startsWith('Numpad') || !cs.includes(`Digit${c.slice(6)}`)).sort((a, b) => mouse(a) - mouse(b)).slice(0, 2);
};
const cap = (c: string) => (c === 'Click' ? c : keyLabel(c));
const DIRS = ['up', 'left', 'down', 'right'] as const;

/* open: what you asked for (V, the button), or the first game's own opening (intro: playing, a window wide enough) */
function keysOpen(s: Settings, intro: boolean) {
  return !!s.showKeys || (intro && !s.keysIntro);
}
const close = () => setSettings({ showKeys: false, keysIntro: true });

/* a key press in a text box belongs to the box */
const typing = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button'].includes((el as HTMLInputElement).type);
};
/* (the first game's own opening only where the corner shows its button, never in a narrow window) */
const wide = () => typeof matchMedia === 'undefined' || !matchMedia('(max-width: 640px)').matches;

function Card({ k, f, onKeys, el }: { k: Keys; f: KeysFor; onKeys: () => void; el: RefObject<HTMLDivElement> }) {
  const me = useMe();
  const emotes = me?.cosmetics?.emotes ?? DEFAULT_EMOTES;
  const sets = [0, 1].filter((i) => DIRS.some((d) => k[d]?.[i]));
  return (
    <div ref={el} className="keys-intro" role="dialog" aria-label="Your keys" data-testid="hud-keys-card" onMouseDown={(e) => e.preventDefault()}>
      <div className="ki-head"><b>Your keys</b></div>
      <div className="ki-groups">
        {keyGroups(k, f).map((g) => (
          <section key={g.title} className="ki-group" data-group={g.title}>
            <h4>{g.title}</h4>
            <dl>
              {g.title === 'Move' && sets.length > 0 && (
                <div className="ki-row ki-move" data-key="Move">
                  <dt>Move</dt>
                  <dd>{sets.map((i) => <span key={i} className="ki-set">{DIRS.map((d) => <kbd key={d}>{k[d]?.[i] ? keyLabel(k[d][i]) : ' '}</kbd>)}</span>)}</dd>
                </div>
              )}
              {g.rows.map(([label, r]) => {
                const cs = codes(k, r);
                return cs.length ? <div key={label} className="ki-row" data-key={label}><dt>{label}</dt><dd>{cs.map((c) => <kbd key={c}>{cap(c)}</kbd>)}</dd></div> : null;
              })}
            </dl>
          </section>
        ))}
      </div>
      {/* your emotes on their keys, as the old overlay had them */}
      <div className="ki-emotes" data-testid="keys-card-emotes">
        {EMOTE_ACTIONS.map((a, i) => (
          <span key={a} className="ki-emote">
            {emotes[i] ? <EmoteArt id={emotes[i]} size={22} /> : <span className="ki-none" />}
            <kbd>{k[a]?.[0] ? keyLabel(k[a][0]) : ' '}</kbd>
          </span>
        ))}
      </div>
      <div className="keys-intro-btns">
        {/* (a plain click opens the game's own Keys; Cmd, Ctrl or the middle button open Settings in a new tab) */}
        <a href="/settings#controls" className="btn sm" data-testid="keys-intro-change" onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); close(); onKeys(); }}>Change keys</a>
        <button type="button" className="btn sm primary" data-testid="keys-intro-ok" onClick={close}>Got it</button>
      </div>
    </div>
  );
}

/* The card, in the top right's column under the corner row and the host's row (pages/Play.tsx .hud-tr), so it shows
   with the corner's buttons turned off too, as the overlay did. Always mounted on a game page for V; renders nothing
   while closed. `intro`: the first game's own opening is allowed now (in play, not watching); `hidden`: no card (no map
   yet, the game over, a menu up, a custom game's lobby, a ranked countdown). */
export function KeysCard({ onKeys, intro, hidden, ...f }: { onKeys: () => void; intro?: boolean; hidden?: boolean } & KeysFor) {
  const s = useSettings();
  const touch = isTouch();
  const open = !touch && !hidden && keysOpen(s, !!intro && wide());
  const openRef = useRef(open);
  openRef.current = open;
  /* V (the Show keys key) turns it on and off, never while typing (the chat box) or with the game away */
  useEffect(() => {
    if (touch) return;
    const onKey = (e: KeyboardEvent) => {
      return;
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [touch]);
  /* Esc closes it, before the game's own Esc (the menu and the scoreboard stay shut); in the chat box Esc is the box's.
     Only when it is the top thing: on the document as the key comes back up, so every popover's own Esc (the connection
     details, the group menu, netcode: the window's capture phase) goes first and takes it, and the game's (the window,
     after) never sees it; nothing while hidden under one of them (hud.css). It was the window's capture phase too and,
     up from a game's start, came first and kept the details open (keys-card-cover). The first game's own opening, not
     asked for, leaves Esc to the game as its card before did: a new player's first Esc opens the menu (the card goes
     under it and back after) */
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || typing(e) || !getSettings().showKeys || !card.current?.offsetParent) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open]);
  if (!open) return null;
  return <Card k={s.keys} f={f} onKeys={onKeys} el={card} />;
}

/* The HUD corner's keyboard button: opens and closes the card (folds under 641 px with the speaker; V still works).
   Up while the card is (menu-up), so a faded corner keeps it. */
export function KeysButton({ intro, hidden }: { intro?: boolean; hidden?: boolean }) {
  const s = useSettings();
  if (isTouch()) return null;
  const open = !hidden && keysOpen(s, !!intro && wide());
  return (
    <span className={`hud-keys${open ? ' menu-up' : ''}`} onMouseDown={(e) => e.preventDefault()}>
      <button type="button" className="icon-btn" data-testid="hud-keys" title="Your keys" aria-label="Your keys" aria-haspopup="dialog" aria-expanded={open} onClick={() => setSettings({ showKeys: !open, keysIntro: true })}>
        <IconKey size={18} />
      </button>
    </span>
  );
}
