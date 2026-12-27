import { END_VOICE_S, endAfter } from './startCue';
import { endCrowd, type CapFeel } from './capCheer';

/* the end hit's length (sound.ts END_HIT_S: what follows waits for it) */
export const END_HIT_LEN = 0.5;
/* a result's crowd starts this far into it (sound.ts crowdSfx win, lose, endNeutral: on the fanfare's last note) */
export const END_CROWD_AT = { win: 0.9, lose: 0.85, neutral: 0.5 } as const;
/* a cap's celebration sting starts this far into its jingle (sound.ts sfx.capture) */
const CELEB_AT = 0.45;
/* with no end hit (a phase change the page didn't see as play), the voice comes this long after */
const END_VOICE_LATE_S = 0.7;

export type EndOutcome = 'win' | 'loss' | 'draw' | 'watch';
interface EndIn {
  outcome: EndOutcome;
  /* someone won (watching a draw: nothing) */
  hasWinner: boolean;
  /* the game ended on a cap: that cap as this screen takes it (capFeel), else null */
  cap: CapFeel | null;
  /* the scorer's celebration has a sting (a themed celebration) */
  celebSting?: boolean;
  /* the end hit played (the page saw play end) */
  endHit: boolean;
  /* Settings > Sound > Voice */
  voiceOn: boolean;
  /* the finale's length (s) when a winning cap's slow motion and replay play first (Show replays on), else 0 */
  finale?: number;
}
type EndSound = {
  /* seconds after the end hit */
  at: number;
  what: 'endHit' | 'finaleBoom' | 'voice' | 'capJingle' | 'celebSting' | 'capCrowd' | 'endResult' | 'endCrowd';
  kind: 'hit' | 'sting' | 'voice' | 'crowd';
  /* who plays it: the end (Play.tsx), the ending cap (capMoment.ts), the finale (Play.tsx) */
  by: 'end' | 'cap' | 'finale';
  /* the result sound to play (sound.ts crowdSfx), for 'endResult' */
  play?: 'win' | 'lose' | 'neutral';
};

/* when the result comes: after the end hit, and the voice's line with it on */
const resultAt = (endHit: boolean, voiceOn: boolean) => (endHit ? END_HIT_LEN + endAfter(voiceOn) : 0);

export function endSounds(o: EndIn): EndSound[] {
  const out: EndSound[] = [];
  if (o.endHit) out.push({ at: 0, what: 'endHit', kind: 'hit', by: 'end' });
  if (o.cap) out.push({ at: 0, what: 'finaleBoom', kind: 'sting', by: 'finale' });
  if (o.voiceOn) out.push({ at: o.endHit ? END_VOICE_S : END_VOICE_LATE_S, what: 'voice', kind: 'voice', by: 'end' });
  const r = resultAt(o.endHit, o.voiceOn);
  if (o.cap) {
    out.push({ at: r, what: 'capJingle', kind: 'sting', by: 'cap' });
    if (o.cap.celebrate && o.celebSting) out.push({ at: r + CELEB_AT, what: 'celebSting', kind: 'sting', by: 'cap' });
    out.push({ at: r, what: 'capCrowd', kind: 'crowd', by: 'cap' });
    return out;
  }
  const play = endCrowd(o.outcome, o.hasWinner);
  if (play) {
    out.push({ at: r, what: 'endResult', kind: 'sting', by: 'end', play });
    out.push({ at: r + END_CROWD_AT[play], what: 'endCrowd', kind: 'crowd', by: 'end' });
  }
  return out;
}
