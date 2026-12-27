/* When overtime's sound plays (sound.ts overtimeStart: the announcer's "Overtime", or the alarm with the Voice off):
   once each time a game goes from play into overtime, the same for the minis (they share the room's phases). Not on
   joining or rejoining a game already in overtime, not again while it lasts, and once a game at most (a new game's
   countdown, its end or the warm-up arms it again). Pure logic (scripts/overtime-cue-test.ts); Play.tsx calls it on
   each phase change. */
export class OvertimeCue {
  private last = '';
  private armed = true;
  /* this frame's phase; true when overtime has just started */
  update(phase: string): boolean {
    const start = this.armed && phase === 'overtime' && this.last === 'playing';
    if (start) this.armed = false;
    else if (phase === 'countdown' || phase === 'ended' || phase === 'warmup' || phase === 'waiting') this.armed = true;
    this.last = phase;
    return start;
  }
  private clutchWas: boolean | null = null;
  /* clutch time (shared/clutch.ts) just began, this frame: the same alarm; not on joining a game already in it */
  clutch(on: boolean): boolean {
    const start = on && this.clutchWas === false;
    this.clutchWas = on;
    return start;
  }
}

export function callOvertime<B>(o: {
  voiceOn: boolean;
  /* the clip's path (voiceLines.ts voiceClip), null when no clip says the line */
  clip: string | null;
  /* the decoded clip: a buffer, null when it failed to load, undefined when not fetched yet */
  ready: (path: string) => B | null | undefined;
  load: (path: string) => Promise<B | null>;
  voice: (path: string) => void;
  alarm: () => void;
}): void {
  const { clip } = o;
  if (!o.voiceOn || !clip) return o.alarm();
  const go = (buf: B | null) => (buf ? o.voice(clip) : o.alarm());
  const got = o.ready(clip);
  if (got !== undefined) go(got);
  else void o.load(clip).then(go, () => o.alarm());
}
