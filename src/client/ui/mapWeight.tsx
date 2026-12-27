/* How heavy a map is to run (shared/mapWeight.ts), as a small pill: on the map page beside the quality badge and in
   the editor's status bar. Hover names the pieces that cost the most (a title; in the editor its data-tip, which its
   tip layer shows). Worked out from the map alone. */
import { memo, useMemo } from 'react';
import type { MapDef } from '../../shared/map';
import { WEIGHT_LABEL, mapWeight, weightTip } from '../../shared/mapWeight';

const TONE = { light: 'green', medium: 'gold', heavy: 'red' } as const;

export const MapWeightBadge = memo(function MapWeightBadge({ def, editor }: { def: MapDef; editor?: boolean }) {
  const w = useMemo(() => mapWeight(def), [def]);
  const tip = weightTip(w);
  return (
    <span className={`pill ${TONE[w.level]}`} data-testid="map-weight" data-level={w.level} title={editor ? undefined : tip} data-tip={editor ? tip : undefined}>
      {WEIGHT_LABEL[w.level]}
    </span>
  );
});
