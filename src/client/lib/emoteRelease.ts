import { EMOTE_PAGE } from '../../shared/emotes';

const EMOTE_TAP_MS = 200;

interface EmoteHold {
  /* the slot that will be sent (0 to 17) */
  slot: number;
  /* when the first key went down */
  at: number;
  /* the emote keys down now */
  codes: Set<string>;
}

export function createEmoteRelease(send: (slot: number) => void, after: (ms: number, f: () => void) => unknown = (ms, f) => setTimeout(f, ms)) {
  let hold: EmoteHold | null = null;
  const subs = new Set<() => void>();
  const changed = () => subs.forEach((f) => f());
  return {
    /* an emote key down: `slot` as emoteSlot gave it for a first key; for a key while another is down, only its
       place on the ring counts */
    down(code: string, slot: number, now: number) {
      if (slot < 0) return;
      if (hold) {
        const ring = hold.slot >= EMOTE_PAGE ? EMOTE_PAGE : 0;
        hold.slot = ring + (slot % EMOTE_PAGE);
        hold.codes.add(code);
        changed();
        return;
      }
      hold = { slot, at: now, codes: new Set([code]) };
      changed();
      /* (the preview shows at EMOTE_TAP_MS: its watchers look again then) */
      const mine = hold;
      after(EMOTE_TAP_MS + 5, () => { if (hold === mine) changed(); });
    },
    /* a key up: the last emote key of a hold sends its pick; returns the slot sent, or -1 */
    up(code: string) {
      if (!hold || !hold.codes.has(code)) return -1;
      hold.codes.delete(code);
      /* (the pick stays the last key pressed, even let go first: hold 3, tap 4, let go of 3 sends 4) */
      if (hold.codes.size) return -1;
      const slot = hold.slot;
      hold = null;
      changed();
      send(slot);
      return slot;
    },
    /* nothing sent (Esc, chat, typing, blur, leaving) */
    cancel() {
      if (!hold) return false;
      hold = null;
      changed();
      return true;
    },
    holding: () => hold,
    /* the preview is up: a key held past a tap */
    previewing: (now: number) => !!hold && now - hold.at >= EMOTE_TAP_MS,
    subscribe(f: () => void) {
      subs.add(f);
      return () => void subs.delete(f);
    },
  };
}
export type EmoteRelease = ReturnType<typeof createEmoteRelease>;
