type FlagCue = 'good' | 'bad' | null;

/* viewer: the team you play for (0 or undefined: none); flag: the flag's team (0: the neutral flag); carrier: the team of
   the ball carrying it (undefined or 0: nobody, it's home) */
export function flagCue(viewer: number | undefined, flag: number, carrier: number | undefined): FlagCue {
  if (!viewer || !carrier) return null;
  if (carrier === viewer) return flag === viewer ? null : 'good';
  return flag === viewer || flag === 0 ? 'bad' : null;
}

/* what a screen reader says, and the chip's tooltip */
export function flagCueLabel(cue: FlagCue, flag: number): string {
  if (cue === 'good') return flag === 0 ? 'We have the flag' : 'We have their flag';
  if (cue === 'bad') return flag === 0 ? 'They have the flag' : 'They have our flag';
  return '';
}

/* Which carrier a team's chip shows (a map can hold several flags of a kind: shared/map.ts allows it, the room plays
   each on its own): of every flag of that kind, the ones carried, the first held by another team than yours (your flag
   or the neutral one taken from you is what you need to see), else the first; `more`: how many others of that kind are
   carried too ("+1"). id 0: all of them home. */
export function chipCarrier(flags: readonly { i: number; team: number }[], state: readonly { i: number; carrier?: number | null }[], team: number, teamOf: (id: number) => number | undefined, viewer?: number): { id: number; more: number } {
  let first = 0, other = 0, n = 0;
  for (const f of flags) {
    if (f.team !== team) continue;
    let c = 0;
    for (const s of state) if (s.i === f.i) { c = s.carrier ?? 0; break; }
    if (!c) continue;
    n++;
    if (!first) first = c;
    if (!other && viewer && teamOf(c) !== viewer) other = c;
  }
  return { id: other || first, more: Math.max(0, n - 1) };
}
