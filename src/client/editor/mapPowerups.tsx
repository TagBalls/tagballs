/* Map settings: the powerups this map's orbs may give (MapDef.powerups, shared/mapPowerups.ts). A chip per powerup,
   starting from the game's default (all but rules.ts DEFAULT_OFF_PU and Swap; the gravity ones only on a gravity
   map). Behind MAP_PU_ON. */
import { CLASSIC_POWERUPS, EXTRA_POWERUPS, GRAVITY_POWERUPS, OPT_IN_POWERUPS, type PowerupKind } from '../../shared/constants';
import { puInfo } from '../../shared/puInfo';
import type { MapDef } from '../../shared/map';
import { cleanMapPowerups, mapPowerupPool } from '../../shared/mapPowerups';
import { CUSTOM_ONLY_POWERUPS } from '../../shared/rules';

/* custom games only, whatever the map lists: Grapple, Sitter and Swap */
const customOnly = (k: PowerupKind) => CUSTOM_ONLY_POWERUPS.includes(k) || OPT_IN_POWERUPS.includes(k);

export function MapPowerupsSetting({ def, editable, commit }: { def: MapDef; editable: boolean; commit(next: MapDef): void }) {
  const gravity = !!def.gravity;
  const on = new Set<PowerupKind>(mapPowerupPool(def));
  const set = (next: Set<PowerupKind>) => {
    const n = { ...def };
    const v = cleanMapPowerups([...next], gravity);
    if (v) n.powerups = v;
    else delete n.powerups;
    commit(n);
  };
  const toggle = (k: PowerupKind) => {
    const next = new Set(on);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    /* (at least one: the last one stays) */
    if (next.size) set(next);
  };
  const chip = (k: PowerupKind) => (
    <button
      key={k}
      type="button"
      className={`tbe-pu-chip${on.has(k) ? ' on' : ''}${customOnly(k) ? ' custom' : ''}`}
      aria-pressed={on.has(k)}
      disabled={!editable || (on.has(k) && on.size === 1)}
      title={`${puInfo(k).desc}${customOnly(k) ? ' Custom games only.' : ''}`}
      onClick={() => toggle(k)}
    >
      {puInfo(k).name}
    </button>
  );
  const isDefault = !def.powerups;
  const extras = EXTRA_POWERUPS.filter((k) => !GRAVITY_POWERUPS.includes(k));
  return (
    <div className="tbe-map-pu" data-testid="map-powerups">
      <div className="tbe-map-pu-head">
        <span>Map powerups</span>
        {editable && !isDefault && <button type="button" className="link small" data-testid="map-powerups-reset" onClick={() => set(new Set())}>Default</button>}
      </div>
      <div className="tbe-pu-pick">
        {CLASSIC_POWERUPS.map(chip)}
        <span className="tbe-pu-sep" aria-hidden />
        {[...extras, ...OPT_IN_POWERUPS].map(chip)}
        {gravity && <span className="tbe-pu-sep" aria-hidden />}
        {gravity && GRAVITY_POWERUPS.map(chip)}
        <p className="muted small">{isDefault ? 'The game’s default.' : `${on.size} on.`} Dashed ones are custom games only.</p>
      </div>
    </div>
  );
}
