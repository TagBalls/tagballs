/* The game's held keys (pages/Play.tsx `down`: added on keydown, deleted on keyup) and the keyups a browser never sends.
   On macOS a key let go while Cmd (Meta) is held sends no keyup (AppKit takes Cmd+key as a menu shortcut, so Chrome
   and Safari see the press and never the release), and neither does a key pressed while Cmd is down: the page kept the
   key held and the ball rolled on until that key was pressed again (Cmd+Tab let go through the window's blur; Cmd+`,
   Cmd+Shift+4 and Cmd+anything else did not). So:
   - Cmd down lets go of every held key but the modifiers and the mouse buttons bound as keys, unless Cmd is one of
     the player's own keys (then a held direction would stop at each press);
   - Cmd up lets go of them too: any key pressed or let go meanwhile may have lost its keyup;
   - a key event that says Cmd is up while Cmd is still held here: Cmd's own keyup was lost (a screenshot's crosshair
     takes it), so Cmd and the keys held with it go.
   Shift, Ctrl and Alt are never let go here (their changes arrive as their own events on every platform), nor are the
   mouse buttons (Mouse1.., their release is a mouseup). The window's blur, the page going hidden and the browser's own
   menu opening let go of everything (letGoAll). Pure, for scripts/held-keys-test.ts. */

const MODS = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'CapsLock', 'Fn', 'FnLock']);

/* (OSLeft and OSRight: older Firefox's codes for the same keys) */
export const isMeta = (code: string) => code === 'MetaLeft' || code === 'MetaRight' || code === 'OSLeft' || code === 'OSRight';
const kept = (code: string) => MODS.has(code) || code.startsWith('Mouse');

export interface KeyEv {
  type: string;
  code: string;
  metaKey: boolean;
}

/* Before a keydown or keyup reaches the held set: lets go of the keys whose keyup may never come. True when any went.
   metaBound: Cmd (Meta) is one of the player's keys. */
export function metaLetGo(held: Set<string>, e: KeyEv, metaBound: boolean): boolean {
  let lost: 'keys' | 'keysAndMeta' | null = null;
  if (isMeta(e.code)) {
    if (e.type === 'keyup' || !metaBound) lost = 'keys';
  } else if (!e.metaKey && !e.code.startsWith('Mouse')) {
    for (const c of held) if (isMeta(c)) lost = 'keysAndMeta';
  }
  if (!lost) return false;
  let any = false;
  for (const c of [...held]) {
    if (kept(c) && !(lost === 'keysAndMeta' && isMeta(c))) continue;
    held.delete(c);
    any = true;
  }
  return any;
}

/* blur, hidden, the browser's menu: nothing is held. True when anything was. */
export function letGoAll(held: Set<string>): boolean {
  const any = held.size > 0;
  held.clear();
  return any;
}

/* One feature's own held keys with the same rules (game/voiceTalk.ts push to talk, lib/emotePage.ts the emote page and
   hold keys), so no feature keeps a held flag the Mac can leave stuck. It holds the feature's keys (mine) and Cmd, so a
   lost Cmd keyup is seen too. Feed it every keydown and keyup the window sees (accept: false for a press the feature
   ignores, typing in a box, say: it still lets go, it holds nothing new). Pure, for scripts/held-keys-test.ts. */
type HeldChange = 'down' | 'up' | 'lost' | null;
export class HeldKeys {
  readonly held = new Set<string>();
  constructor(private mine: (code: string) => boolean, private metaBound: () => boolean = () => false) {}
  /* one of its keys is held */
  get down() {
    for (const c of this.held) if (this.mine(c)) return true;
    return false;
  }
  /* 'down': the first of its keys went down; 'up': the last went up; 'lost': the last was let go because its keyup may
     never come (metaLetGo); null: no change for the feature */
  event(e: KeyEv, accept = true): HeldChange {
    const was = this.down;
    const gone = metaLetGo(this.held, e, this.metaBound());
    const mine = this.mine(e.code);
    if (mine || isMeta(e.code)) {
      if (e.type === 'keydown' && (accept || !mine)) this.held.add(e.code);
      else if (e.type === 'keyup') this.held.delete(e.code);
    }
    const now = this.down;
    if (now === was) return null;
    if (now) return 'down';
    return gone && !(mine && e.type === 'keyup') ? 'lost' : 'up';
  }
  /* blur, the page hidden, the browser's menu: true when one of its keys was held */
  letGo(): boolean {
    const was = this.down;
    letGoAll(this.held);
    return was;
  }
}
