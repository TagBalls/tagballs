/* The editor's settings for a tilt switch (shared/tiltSwitch.ts), in the free objects panel: how hard the floor tilts,
   how long (or until pressed again), the rest before it can be pressed again, and which way (its arrow, a quarter turn
   each press, or the way the ball rolls in). Its styles are the item pad's (itemPadEdit.css). */
import type { MapObject } from '../../shared/objects';
import { TILT_PUSHES, TILT_PUSH_NAMES, TILT_SW, TILT_WAYS, TILT_WAY_NAMES, tiltPadSettings } from '../../shared/tiltSwitch';

const LASTS = [0, 3, 6, 10, 20, 30] as const;
const RESTS = [0, 1, 2, 5, 10] as const;

export function TiltSwitchFields({ o, setP }: { o: MapObject; setP: (k: string, v: number | string | undefined) => void }) {
  const s = tiltPadSettings(o.params);
  return (
    <div className="item-pad-fields">
      <span className="small">Push</span>
      <div className="seg cad-seg" role="group" aria-label="Push" data-tip="Push: how steeply the floor tilts, so how hard balls roll downhill">
        {TILT_PUSHES.map((k, i) => <button key={k} className={s.k === k ? 'on' : ''} onClick={() => setP('k', k === 1 ? undefined : k)}>{TILT_PUSH_NAMES[i]}</button>)}
      </div>
      <span className="small">Lasts</span>
      <div className="seg cad-seg" role="group" aria-label="Lasts" data-tip="Lasts: how long the floor stays tilted. Toggle: until the switch is pressed again.">
        {LASTS.map((n) => <button key={n} className={s.secs === n ? 'on' : ''} onClick={() => setP('secs', n === TILT_SW.secs ? undefined : n)}>{n ? `${n} s` : 'Toggle'}</button>)}
      </div>
      <span className="small">Rest</span>
      <div className="seg cad-seg" role="group" aria-label="Rest" data-tip="Rest: seconds before the switch can be pressed again">
        {RESTS.map((n) => <button key={n} className={s.cd === n ? 'on' : ''} onClick={() => setP('cd', n === TILT_SW.cd ? undefined : n)}>{n ? `${n} s` : 'None'}</button>)}
      </div>
      <span className="small">Tilts</span>
      <div className="seg cad-seg" role="group" aria-label="Tilts" data-tip="Tilts: which way the floor tilts. Its arrow; a quarter turn more each press; or the way the ball rolls in.">
        {TILT_WAYS.map((w) => <button key={w} className={s.way === w ? 'on' : ''} onClick={() => setP('way', w === 'arrow' ? undefined : w)}>{TILT_WAY_NAMES[w]}</button>)}
      </div>
    </div>
  );
}
