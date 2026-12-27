
import { ACTION_LABEL, DEFAULTS, isMouseCode, type Action, type Macro } from './settings';

type Keys = Record<Action, string[]>;

const sharesKey = (a: Action, b: Action) => true;

/* the browser's and the system's own keys: F1 help, F3 find, F5 reload, F6 the address bar, F7 caret browsing, F10 the
   menu bar, F11 full screen, F12 the developer tools, and the media and browser keys */
const BROWSER_KEYS = new Set(['F1', 'F3', 'F5', 'F6', 'F7', 'F10', 'F11', 'F12', 'ContextMenu', 'PrintScreen', 'BrowserBack', 'BrowserForward', 'BrowserRefresh', 'BrowserHome', 'BrowserSearch', 'BrowserFavorites', 'BrowserStop', 'AudioVolumeUp', 'AudioVolumeDown', 'AudioVolumeMute', 'MediaPlayPause', 'MediaTrackNext', 'MediaTrackPrevious', 'MediaStop', 'Power', 'Eject']);
const isCtrl = (c: string) => c === 'ControlLeft' || c === 'ControlRight';
const isCmd = (c: string) => c === 'MetaLeft' || c === 'MetaRight' || c === 'OSLeft' || c === 'OSRight';

interface PressEv { code: string; repeat?: boolean; metaKey?: boolean; ctrlKey?: boolean }
type Press = { kind: 'cancel' } | { kind: 'clear' } | { kind: 'ignore' } | { kind: 'refuse'; why: string } | { kind: 'bind'; code: string };

export function pressFor(e: PressEv): Press {
  if (!e.code || e.code === 'Unidentified' || e.repeat || isMouseCode(e.code)) return { kind: 'ignore' };
  if (e.code === 'Escape') return { kind: 'cancel' };
  if (e.code === 'Backspace' || e.code === 'Delete') return { kind: 'clear' };
  if (BROWSER_KEYS.has(e.code)) return { kind: 'refuse', why: 'Browser key' };
  /* (Cmd or Ctrl with another key is a shortcut: Cmd W, Ctrl R; Cmd or Ctrl alone still binds) */
  if ((e.metaKey && !isCmd(e.code)) || (e.ctrlKey && !isCtrl(e.code))) return { kind: 'refuse', why: 'Shortcut key' };
  return { kind: 'bind', code: e.code };
}

/* an action's name without its bracket: "Jump (games with Jump on)" is Jump */
export const shortLabel = (a: Action) => ACTION_LABEL[a].replace(/ \(.*\)$/, '');

interface Bound { keys: Keys; macros: Macro[]; took: string[] }
/* `code` on `action`'s slot (0 main, 1 alt): off the action's other slot, and off what else had it */
export function bindCode(keys: Keys, macros: readonly Macro[], action: Action, slot: number, code: string): Bound {
  const mouse = isMouseCode(code);
  const out = { ...keys };
  const took: string[] = [];
  for (const a of Object.keys(keys) as Action[]) {
    if (a === action || !keys[a]?.includes(code) || (!mouse && sharesKey(a, action))) continue;
    out[a] = keys[a].filter((c) => c !== code);
    took.push(shortLabel(a));
  }
  const mine = (keys[action] ?? []).filter((c) => c !== code);
  mine[Math.min(slot, mine.length)] = code;
  out[action] = mine.filter(Boolean).slice(0, 2);
  const outMacros = macros.map((m, i) => {
    if (!m || m.key !== code) return m;
    took.push(`Macro ${i + 1}`);
    return { ...m, key: '' };
  });
  return { keys: out, macros: outMacros, took };
}

/* clear one slot */
export function clearSlot(keys: Keys, action: Action, slot: number): Keys {
  const list = [...(keys[action] ?? [])];
  list.splice(slot, 1);
  return { ...keys, [action]: list.filter(Boolean) };
}

const same = (a: readonly string[] | undefined, b: readonly string[] | undefined) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
export const isDefault = (keys: Keys, a: Action) => same(keys[a], DEFAULTS.keys[a]);
export const allDefault = (keys: Keys) => (Object.keys(DEFAULTS.keys) as Action[]).every((a) => isDefault(keys, a));

/* one action back to its default keys; what had them loses them, as a bind would */
export function resetAction(keys: Keys, macros: readonly Macro[], a: Action): Bound {
  let r: Bound = { keys: { ...keys, [a]: [] }, macros: [...macros], took: [] };
  (DEFAULTS.keys[a] ?? []).forEach((code, slot) => {
    const b = bindCode(r.keys, r.macros, a, slot, code);
    r = { keys: b.keys, macros: b.macros, took: [...new Set([...r.took, ...b.took])] };
  });
  return r;
}

/* ---------- the capture ---------- */
export interface CaptureHandler {
  key: (e: KeyboardEvent) => void;
  /* a middle, right or side button (settings.ts mouseCode); the left one stays the page's */
  mouse: (e: MouseEvent, code: string) => void;
}
let active: CaptureHandler | null = null;
/* keys pressed while listening, whose release is ours too */
const ours = new Set<string>();
/* just after a click was bound: that click's menu, its release and a side button's page navigation stay ours, until
   the next press (a click in the game a moment later is the game's again) */
let mouseUntil = 0;
const mouseOf = (button: number) => (button >= 1 && button <= 4 ? `Mouse${button}` : '');
const stop = (e: Event) => {
  e.preventDefault();
  e.stopImmediatePropagation();
};

/* a game page's "let go of every held key" (pages/Play.tsx: its held keys, mouse buttons and emote key), run as a
   capture starts */
const letGoers = new Set<() => void>();
export function onCaptureStart(fn: () => void) {
  letGoers.add(fn);
  return () => void letGoers.delete(fn);
}

export function startCapture(h: CaptureHandler) {
  const was = active;
  active = h;
  if (!was) letGoers.forEach((fn) => fn());
}
export function stopCapture(h?: CaptureHandler) {
  if (!h || active === h) active = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (!active) return;
    stop(e);
    if (pressFor(e).kind !== 'ignore') ours.add(e.code);
    active.key(e);
  }, true);
  window.addEventListener('keyup', (e) => {
    if (!ours.delete(e.code)) return;
    stop(e);
  }, true);
  window.addEventListener('mousedown', (e) => {
    const code = mouseOf(e.button);
    if (!active) mouseUntil = 0;
    if (!active || !code) return;
    stop(e);
    mouseUntil = performance.now() + 700;
    active.mouse(e, code);
  }, true);
  window.addEventListener('pointerdown', (e) => {
    if (active && mouseOf(e.button)) e.stopImmediatePropagation();
  }, true);
  /* (the browser's answer to that click: kept from the page under the list, stopPropagation as nothing on the window
     acts on it) */
  for (const t of ['contextmenu', 'auxclick', 'mouseup'] as const) {
    window.addEventListener(t, (e) => {
      if (t !== 'contextmenu' && !mouseOf(e.button)) return;
      if (!active && performance.now() > mouseUntil) return;
      e.preventDefault();
      e.stopPropagation();
    }, true);
  }
}
