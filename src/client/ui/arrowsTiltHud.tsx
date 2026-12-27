/* Arrows' hit points and the floor's tilt in the HUD (shared/arrowAim.ts, shared/tiltSwitch.ts): your hit points as
   hearts under the score while a game uses them, and a chip while a Tilt switch or item has the floor tilted (which
   way, and the seconds left; "Until pressed again" for a toggle). */
import { useEffect, useState } from 'react';
import { TEAM_SPEC, TICK_RATE } from '../../shared/constants';
import { arrowFxOf, arrowHpOf } from '../../shared/arrowAim';
import { cleanTiltNow, tiltOn } from '../../shared/tiltSwitch';
import type { GameClient } from '../game/client';
import './arrowsTiltHud.css';

interface View { hp: number; left: number; tilt: { deg: number; secs: number | null; coming: boolean } | null }

const same = (a: View, b: View) => a.hp === b.hp && a.left === b.left && JSON.stringify(a.tilt) === JSON.stringify(b.tilt);

export function ArrowsTiltHud({ client }: { client: GameClient }) {
  const [v, setV] = useState<View>({ hp: 0, left: 0, tilt: null });
  useEffect(() => {
    let last = v;
    const id = setInterval(() => {
      const next: View = { hp: 0, left: 0, tilt: null };
      const ab = client.me && client.me.team !== TEAM_SPEC ? client.abView() : undefined;
      if (ab?.cfg.slot.arrows && arrowFxOf(ab.cfg) === 'damage') {
        const s = ab.balls.get(ab.you);
        next.hp = arrowHpOf(ab.cfg);
        next.left = s ? Math.max(0, next.hp - (s.dmg ?? 0)) : 0;
      }
      const t = cleanTiltNow(client.state.tiltSw);
      if (t) {
        const tick = client.serverTickNow(performance.now());
        const coming = tick < t.from;
        if (coming || tiltOn(t, tick)) next.tilt = { deg: Math.round((Math.atan2(t.y, t.x) * 180) / Math.PI), secs: t.to ? Math.max(1, Math.ceil((t.to - Math.max(tick, t.from)) / TICK_RATE)) : null, coming };
      }
      if (!same(next, last)) setV((last = next));
    }, 100);
    return () => clearInterval(id);
  }, [client]);
  if (!v.hp && !v.tilt) return null;
  return (
    <div className="at-hud">
      {v.hp > 0 && (
        <div className="at-hp" aria-label={`${v.left} of ${v.hp} hit points`}>
          {Array.from({ length: v.hp }, (_, i) => <span key={i} className={i < v.left ? (v.left === 1 ? 'on last' : 'on') : ''} />)}
        </div>
      )}
      {v.tilt && (
        <div className={`at-tilt${v.tilt.coming ? ' coming' : ''}`}>
          <i style={{ transform: `rotate(${v.tilt.deg}deg)` }}>➜</i>
          {v.tilt.coming ? 'Tilting' : v.tilt.secs ? `Tilted ${v.tilt.secs}` : 'Tilted until pressed again'}
        </div>
      )}
    </div>
  );
}
