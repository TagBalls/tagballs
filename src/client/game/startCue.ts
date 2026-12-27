/* When the start sounds play (sound.ts sfx.ready and sfx.go): "get ready" as the countdown to a game or round begins,
   "go" at the first tick of play, once each per countdown; `kickoff` says whether that go started the game (its first
   go since the lobby or the last game's end) rather than a round. Joining a countdown already under way still gets the ready
   if it can finish before the announcer's "three"; joining a game already in play gets neither. The go goes by the
   server clock (the tick the countdown ends), or by the phase turning to play if that comes first. Pure logic
   (scripts/start-cue-test.ts); Play.tsx calls it every step, drawn or not (a game kept behind another page too). */
import { TICK_RATE } from '../../shared/constants';

export const countCalled = (phase: string, left: number) => left > 0 && (phase === 'countdown' ? left <= 3 : left <= 5);

const MINUTE_S = 60;
export function minuteCalled(o: { phase: string; left: number; was: number; first: number; paused?: boolean; over?: boolean }) {
  return o.phase === 'playing' && !o.paused && !o.over && o.first > MINUTE_S && o.was > MINUTE_S && o.left <= MINUTE_S && o.left >= MINUTE_S - 2;
}

/* the ready is about 0.65 s and the voice's "three" comes 3 s before the start */
const READY_MIN_TICKS = Math.round(3.7 * TICK_RATE);

export class StartCue {
  private last = '';
  private armed = false;
  /* (a game under way: its first go is the kickoff, later ones start rounds) */
  private inGame = false;
  /* the go just returned was the game's kickoff (the crowd cheers it: sound.ts crowdSfx.kickoff), not a round's */
  kickoff = false;
  /* this step's phase, its end tick and the server tick now: the sound to play, if any */
  update(phase: string, phaseEnds: number, now: number): 'ready' | 'go' | null {
    const prev = this.last;
    this.last = phase;
    if (phase !== 'countdown' && phase !== 'playing' && phase !== 'overtime') this.inGame = false;
    if (phase === 'countdown') {
      if (prev !== 'countdown') {
        this.armed = true;
        if (phaseEnds - now >= READY_MIN_TICKS) return 'ready';
      }
      if (this.armed && phaseEnds > 0 && now >= phaseEnds) {
        this.armed = false;
        return this.went();
      }
      return null;
    }
    const go = phase === 'playing' && prev === 'countdown' && this.armed;
    this.armed = false;
    return go ? this.went() : null;
  }
  private went(): 'go' {
    this.kickoff = !this.inGame;
    this.inGame = true;
    return 'go';
  }
}

/* The end hit (sound.ts sfx.endHit) and the result voice on it: the step the page first sees the game over, from play
   or overtime (the clock running out or the winning cap), once; not on joining a game already over. */
export class EndCue {
  private last = '';
  update(phase: string): boolean {
    const end = phase === 'ended' && (this.last === 'playing' || this.last === 'overtime');
    this.last = phase;
    return end;
  }
}
/* the result voice comes this long after the end hit starts (on its attack, not before it) */
export const END_VOICE_S = 0.12;
/* what follows the end (a winning cap's jingle and crowd, the end screen's fanfare and crowd) waits this long after the
   end hit is over while the Voice is on, so the result line (up to 1.3 s) is heard alone; 0.1 s with it off */
const END_AFTER_VOICE_S = 1.0;
export const endAfter = (voiceOn: boolean) => (voiceOn ? END_AFTER_VOICE_S : 0.1);
