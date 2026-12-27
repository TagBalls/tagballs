/* Which pops the page sounds, and how (pages/Play.tsx; scripts/pop-sound-test.ts drives this same code against the real
   GameClient and sound.ts). A guessed pop (client.onPredictedPop) sounds at once; the server's word of a pop sounds
   unless a guess already did (`shown`) or the ball was never drawn (no place to hear it from). A tick's pops come in
   one flush and are played together: three or more nobody tagged (Eggball's huddle, a round's outs, anything that pops
   everyone) are a reset, one soft resetPop; the rest play as pops (several at once play as one, a little louder:
   sound.ts SAME). `mine`: your ball popped, or one your ball popped; that pop plays over the touch's clank (sound.ts
   popFirst). */
import type { GameEvent } from '../../shared/protocol';

type PopOut = { pop(near: number, style?: string, mine?: boolean): void; resetPop(near: number): void };
type PopEv = Extract<GameEvent, { k: 'pop' }>;

const popIsMine = (ev: { id: number; by?: number }, you: number) => ev.id === you || (ev.by !== undefined && ev.by === you);

export class PopSounds {
  private q: { near: number; style?: string; reset: boolean; mine: boolean }[] = [];
  constructor(private out: PopOut, private later: (fn: () => void) => void = (fn) => queueMicrotask(fn)) {}
  /* a guess's pop (client.onPredictedPop) */
  guess(near: number, style: string | undefined, mine: boolean) {
    this.out.pop(near, style, mine);
  }
  /* the server's word of a pop (client.onEvent); near: how near the ball was drawn last (null: never drawn). True when
     it will sound. Never throws to its caller (client.ts flushEvents would hand that frame's events on again) and never
     leaves the queue stuck: if `later` fails the tick's pops play at once, and the queue is emptied before anything
     plays. */
  event(ev: PopEv, shown: boolean | undefined, you: number, near: number | null, style?: string) {
    if (near === null || shown) return false;
    this.q.push({ near, style, reset: (ev.cause === 'leave' || ev.cause === 'time') && !ev.by, mine: popIsMine(ev, you) });
    if (this.q.length > 1) return true;
    let queued = false;
    try {
      this.later(() => this.flush());
      queued = true;
    } catch (e) {
      popSoundErr(e);
    } finally {
      if (!queued) this.flush();
    }
    return true;
  }
  private flush() {
    let q: typeof this.q = [];
    try {
      q = this.q.splice(0);
      const resets = q.filter((x) => x.reset), asReset = resets.length >= 3;
      if (asReset) this.out.resetPop(Math.max(...resets.map((x) => x.near)));
      for (const x of q) if (!(asReset && x.reset)) {
        try {
          this.out.pop(x.near, x.style, x.mine);
        } catch (e) {
          popSoundErr(e);
        }
      }
    } catch (e) {
      popSoundErr(e);
    } finally {
      /* (whatever happened above, the next tick's pops queue afresh) */
      this.q.length = 0;
    }
  }
}
/* a sound that failed: logged, and the game goes on */
function popSoundErr(e: unknown) {
  console.error('pop sound:', e);
}
