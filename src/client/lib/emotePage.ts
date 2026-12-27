import { EMOTE_PAGE, EMOTE_SLOTS } from '../../shared/emotes';
import { EMOTE_ACTIONS, getSettings, keyLabel, type Settings } from './settings';
import { EmoteLegendClock, type LegendState } from './emoteLegend';
import { HeldKeys, isMeta } from '../game/heldKeys';
import { AloneHold } from './aloneHold';
import { typingKey } from './gameKeys';

const legend = new EmoteLegendClock();
let modHeld = false;
/* an emote sent on the outer ring while the hold key is down: its strip goes until the next press */
let modUsed = false;
const subs = new Set<() => void>();
let timer = 0;
const changed = () => {
  subs.forEach((f) => f());
  /* (a tap running out or a fade ending: look again then) */
  if (typeof window === 'undefined') return;
  clearTimeout(timer);
  const now = performance.now(), next = Math.min(legend.nextChange(now), alone.nextChange(now));
  if (next < Infinity) timer = window.setTimeout(changed, Math.max(0, next - now) + 15);
};

const outer = () => EMOTE_SLOTS > EMOTE_PAGE;
const isPageKey = (code: string, s: Settings = getSettings()) => outer() && !!s.keys.emotePage?.includes(code);
const isHoldKey = (code: string, s: Settings = getSettings()) => outer() && !!s.keys.emoteHold?.includes(code);

const metaBound = () => {
  const k = getSettings().keys;
  return [...(k.emotePage ?? []), ...(k.emoteHold ?? [])].some(isMeta);
};
const pageKeys = new HeldKeys((c) => isPageKey(c), metaBound);
const holdKeys = new HeldKeys((c) => isHoldKey(c), metaBound);
/* the hold key's strip shows only once it is held alone a moment (lib/aloneHold.ts: never with Cmd+Shift+4 or another
   key); the hold itself still sends the outer ring at once */
const alone = new AloneHold((c) => isHoldKey(c));

if (typeof window !== 'undefined') {
  const lost = (page: boolean, hold: boolean) => {
    if (page) legend.pageLost(performance.now());
    if (hold) modHeld = false;
    if (page || hold) changed();
  };
  window.addEventListener('keydown', (e) => {
    const ok = !typingKey(e) && !e.repeat;
    const p = pageKeys.event(e, ok), h = holdKeys.event(e, ok);
    lost(p === 'lost', h === 'lost');
    if ((ok || !isHoldKey(e.code)) && alone.event(e, performance.now())) changed();
    if (!ok) return;
    const now = performance.now();
    if (p === 'down') {
      legend.pageDown(now);
      changed();
    } else if (isHoldKey(e.code)) {
      /* (Alt alone would focus the browser's menu bar on Windows and Linux) */
      e.preventDefault();
      if (h === 'down') {
        modHeld = true;
        modUsed = false;
        changed();
      }
    }
  }, true);
  window.addEventListener('keyup', (e) => {
    const p = pageKeys.event(e), h = holdKeys.event(e);
    lost(p === 'lost', h === 'lost');
    if (alone.event(e, performance.now())) changed();
    const now = performance.now();
    if (p === 'up') {
      legend.pageUp(now);
      changed();
    } else if (isHoldKey(e.code) && (modHeld || h === 'up')) {
      e.preventDefault();
      if (h === 'up') {
        modHeld = false;
        changed();
      }
    }
  }, true);
  const drop = () => {
    pageKeys.letGo();
    holdKeys.letGo();
    alone.reset();
    modHeld = false;
    legend.drop();
    changed();
  };
  window.addEventListener('blur', drop);
  /* the page hidden without a blur first */
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') drop(); });
  /* typing starts (the chat box): no legend while you type */
  window.addEventListener('focusin', (e) => { if (typingKey({ type: 'focusin', code: '', target: e.target })) drop(); });
}

/* the legend key pressed in a game (pages/Play.tsx, never a repeat): both rings up, or gone if they were */
export function emoteLegendKey(now = performance.now()) {
  legend.tabToggle(now);
  changed();
}
/* Esc, or the game ending or left: the legend key's rings go; false when they weren't up */
export function emoteLegendClose(now = performance.now()) {
  if (!legend.tabClose(now)) return false;
  changed();
  return true;
}

/* an emote key's place on a ring, 0 to 8, without arming or using anything; -1 when it isn't an emote key (a second
   key while one is held, lib/emoteRelease.ts: the ring is the first key's) */
export const emoteIndex = (code: string, s: Settings = getSettings()) => EMOTE_ACTIONS.findIndex((a) => s.keys[a]?.includes(code));

/* the slot an emote key sends: 0 to 8, or 9 to 17 with the outer ring armed; -1 when it isn't an emote key */
export function emoteSlot(code: string, s: Settings = getSettings(), now = performance.now()) {
  const i = EMOTE_ACTIONS.findIndex((a) => s.keys[a]?.includes(code));
  if (i < 0) return -1;
  const page2 = outer() && (modHeld || legend.pageArmed(now));
  if (page2) {
    if (modHeld) modUsed = true;
    else legend.pageUsed(now);
    changed();
  }
  return page2 ? i + EMOTE_PAGE : i;
}

/* the outer ring's legend is up: armed (the page key held, the hold key held alone a moment, or tapped a moment ago)
   and not just used */
export const emotePageArmed = (now = performance.now()) => outer() && ((modHeld && !modUsed && alone.shown(now)) || legend.pageOn(now));
/* both legends as the game draws them (ui/emotes.tsx EmoteLegend): the outer ring's (` or the hold key), and both
   rings while the legend key's are up; 'fading' on the way out */
export function emoteLegends(now = performance.now()): { page: LegendState; tab: LegendState } {
  return { page: outer() && modHeld && !modUsed && alone.shown(now) ? 'on' : outer() ? legend.page(now) : 'off', tab: legend.tab(now) };
}
export function onEmotePage(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}

/* An emote slot's keys as the player has them, for keycaps (the wheel, the Locker, the game menu): "1" for the first
   ring; the outer ring with the hold key ("Alt 1"), else the page key ("` 1"); "" when its key isn't bound. */
export function emoteKeyText(i: number, keys: Settings['keys'] = getSettings().keys) {
  const base = (n: number) => {
    const k = keys[`emote${n + 1}` as 'emote1']?.[0];
    return k ? keyLabel(k) : '';
  };
  if (i < EMOTE_PAGE) return base(i);
  const b = base(i - EMOTE_PAGE);
  if (!b) return '';
  const mod = keys.emoteHold?.[0] ?? keys.emotePage?.[0];
  return mod ? `${keyLabel(mod)} ${b}` : '';
}
/* how to reach the outer ring, short ("hold Alt", "tap ` first"; the Locker) and as a line (the wheel's first-use line) */
function outerRingKey(keys: Settings['keys'] = getSettings().keys) {
  if (keys.emoteHold?.[0]) return `hold ${keyLabel(keys.emoteHold[0])}`;
  if (keys.emotePage?.[0]) return `tap ${keyLabel(keys.emotePage[0])} first`;
  return '';
}
export function outerRingHow(keys: Settings['keys'] = getSettings().keys) {
  const k = outerRingKey(keys);
  return k ? `${k[0].toUpperCase()}${k.slice(1)} for the outer ring.` : '';
}
