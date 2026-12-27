/* Is this machine too slow to be put in 3D by a map (modeView.ts viewFor's low): Low quality, or on Auto a device Auto
   steps down: drawn in software, the drawing probe's pick below High (lib/perfProbe.ts), or the notch and the steps
   remembered on this device from before this game (game/autoNotch.ts). Not a first game's guessed steps with no probe
   yet (Play.tsx PROBE_START): those are a start, not a measure, and they were saving before the view was asked, so a
   fast machine opened the rink in 2D. Worked out once per map a visit, so Auto stepping down mid-game never flips the
   view under you. */
import type { Settings } from '../../lib/settings';
import { loadAuto3, savedNotch } from '../autoNotch';
import { softwareCanvas } from '../backdropCull';
import { probeResult } from '../../lib/perfProbe';

interface LowFacts { soft: boolean; probe: 'high' | 'mid' | 'low' | null; steppedBefore: boolean }
const lowFrom = (s: Pick<Settings, 'quality'>, f: LowFacts): boolean =>
  s.quality === 'low' || ((s.quality ?? 'auto') === 'auto' && (f.soft || (f.probe !== null && f.probe !== 'high') || f.steppedBefore));

const stepped = () => savedNotch() > 0 || loadAuto3().on.length > 0;
/* the steps remembered when this game began (Play.tsx calls viewLowStart before Auto puts any on) */
let before: boolean | null = null;
export function viewLowStart() {
  before = stepped();
}

const seen = new Map<string, boolean>();
export function viewLow(s: Pick<Settings, 'quality'>, mapId: string | undefined): boolean {
  const k = `${mapId ?? ''}:${s.quality ?? 'auto'}`;
  let low = seen.get(k);
  if (low === undefined) {
    low = lowFrom(s, { soft: softwareCanvas(), probe: probeResult()?.pick ?? null, steppedBefore: before ?? stepped() });
    seen.set(k, low);
  }
  return low;
}
