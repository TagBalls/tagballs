const SAME_MS = 300;
const heard = new Map<number, { by: number; at: number }>();
/* true: play it (and it counts as heard) */
export function grabOnce(flag: number, by: number, now = performance.now()): boolean {
  const h = heard.get(flag);
  if (h && h.by === by && now >= h.at && now - h.at < SAME_MS) return false;
  heard.set(flag, { by, at: now });
  return true;
}
/* The cue the page plays for a grab (pages/Play.tsx): the bright chime for a grab by your team, the low one for theirs,
   the uh-oh for your flag leaving its spot. None when it was heard already: `shown`, a guess of yours sounded it, or the
   client says a guess sounded this same handover; or grabOnce. `once`: a page's own memory (a test's several pages). */
type GrabCue = 'grab' | 'enemyGrab' | 'ourFlag' | null;
export function grabCue(flag: number, by: number, o: { ours: boolean; shown: boolean; ourFlagLeft: boolean }, once: (flag: number, by: number) => boolean = grabOnce): GrabCue {
  if (o.shown || !once(flag, by)) return null;
  return o.ours ? 'grab' : o.ourFlagLeft ? 'ourFlag' : 'enemyGrab';
}
