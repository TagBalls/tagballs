/* The map setting "Abilities" (shared/abilities.ts, MapDef.abilities): every ball in a custom game on this map gets them,
   unless the game's host picks otherwise. Deadly arrows and thruster fuel are the map's defaults too. */
import { AB_SETS, AB_SET_IDS, abSetName } from '../../shared/abilitySets';
import type { MapDef } from '../../shared/map';
import { ARROWS_TILT_LIVE } from '../../shared/arrowsTiltLive';
import { ARROW_FX, ARROW_FX_NAME, ARROW_HP, type ArrowFx } from '../../shared/arrowAim';

export function AbilitiesSetting({ def, editable, commit }: { def: MapDef; editable: boolean; commit: (d: MapDef) => void }) {
  const a = def.abilities;
  const set = a?.set ?? '';
  const kinds = AB_SETS[AB_SET_IDS.indexOf(set)] ?? [];
  return (
    <>
      <label data-tip="Abilities: powers every ball gets in custom games on this map, unless the host picks others. Grapple swings on a rope, Heavy falls fast and hits hard, Thrusters fly, Arrows shoot at the pointer.">
        Abilities
        <select value={set} disabled={!editable} onChange={(e) => commit({ ...def, abilities: e.target.value ? { ...a, set: e.target.value } : undefined })}>
          <option value="">None</option>
          {AB_SETS.slice(1).map((k, i) => (
            <option key={i} value={AB_SET_IDS[i + 1]}>
              {abSetName(k)}
            </option>
          ))}
        </select>
      </label>
      {/* arrow hits (shared/arrowAim.ts): hit points, one hit pops, or a hard push; and the hit points */}
      {kinds.includes('arrows') && ARROWS_TILT_LIVE && (
        <label data-tip="Arrow hits: what an arrow does to a ball it hits. Hit points: a few hits pop it. One hit pops. Knockback: a hard push.">
          Arrow hits
          <select value={a?.fx ?? (a?.deadly ? 'pop' : 'knock')} disabled={!editable} onChange={(e) => { const fx = e.target.value as ArrowFx; commit({ ...def, abilities: { ...a!, fx, deadly: fx === 'pop' || undefined, hp: fx === 'damage' ? a?.hp : undefined } }); }}>
            {ARROW_FX.map((f) => <option key={f} value={f}>{ARROW_FX_NAME[f]}</option>)}
          </select>
        </label>
      )}
      {kinds.includes('arrows') && ARROWS_TILT_LIVE && a?.fx === 'damage' && (
        <label data-tip="Hit points: how many arrow hits pop a ball">
          Hit points
          <select value={a.hp ?? ARROW_HP.hp} disabled={!editable} onChange={(e) => commit({ ...def, abilities: { ...a, hp: Number(e.target.value) === ARROW_HP.hp ? undefined : Number(e.target.value) } })}>
            {Array.from({ length: ARROW_HP.max - ARROW_HP.min + 1 }, (_, i) => i + ARROW_HP.min).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      )}
      {kinds.includes('arrows') && !ARROWS_TILT_LIVE && (
        <label data-tip="Deadly arrows: off, a hit knocks a ball back; on, a hit pops it">
          Deadly arrows
          <select value={a?.deadly ? 'on' : 'off'} disabled={!editable} onChange={(e) => commit({ ...def, abilities: { ...a!, deadly: e.target.value === 'on' || undefined } })}>
            <option value="off">Off (a hit knocks back)</option>
            <option value="on">On (a hit pops)</option>
          </select>
        </label>
      )}
      {kinds.includes('thrusters') && (
        <label data-tip="Thruster fuel: off, thrusters fire for as long as you like; on, they run on fuel that refills on the ground">
          Thruster fuel
          <select value={a?.fuel ? 'on' : 'off'} disabled={!editable} onChange={(e) => commit({ ...def, abilities: { ...a!, fuel: e.target.value === 'on' || undefined } })}>
            <option value="off">Off</option>
            <option value="on">On (refills on the ground)</option>
          </select>
        </label>
      )}
    </>
  );
}
