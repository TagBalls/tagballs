/* "Gives": which powerups an orb can give (MapDef.puPick), or every orb at once (puPickAll). Any, or a set of
   chips, one per powerup; one chip picked means always that one. */
import { CLASSIC_POWERUPS, EXTRA_POWERUPS, GRAVITY_POWERUPS, type PowerupKind } from '../../shared/constants';
import { puInfo } from '../../shared/puInfo';

/* (gravity: the map has gravity; the gravity powerups, constants.ts GRAVITY_POWERUPS, are listed only then) */
export function PuPick({ value, onSet, disabled, gravity }: { value: readonly string[] | undefined; onSet(next: string[] | undefined): void; disabled?: boolean; gravity?: boolean }) {
  const on = new Set(value ?? []);
  const toggle = (k: PowerupKind) => {
    const next = new Set(on);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    onSet(next.size ? [...CLASSIC_POWERUPS, ...EXTRA_POWERUPS].filter((x) => next.has(x)) : undefined);
  };
  const chip = (k: PowerupKind, extra: boolean) => (
    <button
      key={k}
      type="button"
      className={`tbe-pu-chip${on.has(k) ? ' on' : ''}`}
      aria-pressed={on.has(k)}
      disabled={disabled}
      data-tip={`${puInfo(k).name}: ${puInfo(k).desc}${extra ? ' Custom games only (TagBalls physics or Extra powerups on).' : ''}`}
      onClick={() => toggle(k)}
    >
      {puInfo(k).name}
    </button>
  );
  return (
    <div className="tbe-pu-pick" data-testid="pu-pick">
      <button type="button" className={`tbe-pu-chip any${on.size ? '' : ' on'}`} aria-pressed={!on.size} disabled={disabled} data-tip="Any: any powerup the game allows. Pick chips instead to limit it; one chip means always that one." onClick={() => onSet(undefined)}>Any</button>
      {CLASSIC_POWERUPS.map((k) => chip(k, false))}
      <span className="tbe-pu-sep" aria-hidden />
      {EXTRA_POWERUPS.filter((k) => !GRAVITY_POWERUPS.includes(k)).map((k) => chip(k, true))}
      {gravity && <span className="tbe-pu-sep" aria-hidden />}
      {gravity && GRAVITY_POWERUPS.map((k) => chip(k, true))}
      <p className="muted small">{on.size === 1 ? 'Always this one.' : on.size ? 'One of these at random.' : 'Any the game allows.'} Classic games only give the first three.</p>
    </div>
  );
}
