/* A map's powerups (MapDef.powerups, shared/mapPowerups.ts) in one line: what Quick Play gives, and what custom games
   add. Map page, the lobby's map card and the editor's Check tab. Behind MAP_PU_ON; maps with orbs only. */
import { GRAVITY_POWERUPS } from '../../shared/constants';
import { isPuKind, puInfo } from '../../shared/puInfo';
import type { MapDef } from '../../shared/map';
import { MAP_PU_ON } from '../../shared/mapPuLive';
import { mapPowerupPool } from '../../shared/mapPowerups';
import { powerupsFor } from '../../shared/rules';

export function MapPowerupsLine({ def, always }: { def: MapDef; always?: boolean }) {
  if (!MAP_PU_ON) return null;
  const orbs = def.tiles.some((r) => r.includes('%')) || !!def.layers?.some((L) => L.tiles.some((r) => r.includes('%')));
  if (!orbs && !always) return null;
  const pub = powerupsFor(undefined, !!def.gravity, def.powerups);
  const more = mapPowerupPool(def).filter((k) => !pub.includes(k) && (!!def.gravity || !GRAVITY_POWERUPS.includes(k)));
  const names = (ks: readonly string[]) => ks.map((k) => (isPuKind(k) ? puInfo(k).name : k)).join(', ');
  return (
    <p className="map-pu-line small" data-testid="map-pu-line">
      <span className="k">Powerups</span> {names(pub)}{def.powerups ? '' : ' (default)'}
      {more.length > 0 && <span className="muted"> · custom games also {names(more)}</span>}
      {!orbs && <span className="muted"> · no powerup orbs yet</span>}
    </p>
  );
}
