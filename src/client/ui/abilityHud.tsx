/* Abilities (shared/abilities.ts): a small line at the bottom of the screen naming this game's abilities and their keys,
   e.g. "Space grapple, click aims with mouse · Shift heavy" (the words: lib/abilityLine.ts). Shown while you play a
   game that has them; it fades a little after 10 s. With the Grapple meter (shared/grappleMeterLive.ts), grapple
   carries a small bar, and goes red while you can't grapple. */
import { useEffect, useState } from 'react';
import { ABIL, type AbCfg } from '../../shared/abilitySets';
import { grappleDown } from '../../shared/simData/abilities';
import { GRAPPLE_METER_RUN } from '../../shared/grappleMeterLive';
import { TEAM_SPEC } from '../../shared/constants';
import type { GameClient } from '../game/client';
import { arrowKeyAim, useSettings } from '../lib/settings';
import { abilityParts } from '../lib/abilityLine';
import './abilityHud.css';

/* your Grapple meter now: the share left, and whether you can't grapple (null: no meter this game) */
function grappleNow(client: GameClient): { k: number; down: boolean } | null {
  if (!GRAPPLE_METER_RUN.on) return null;
  const v = client.me && client.me.team !== TEAM_SPEC ? client.abView() : undefined;
  if (!v?.cfg.slot.grapple) return null;
  const s = v.balls.get(v.you);
  return { k: s ? Math.max(0, Math.min(1, s.gm / ABIL.grapple.meter)) : 1, down: grappleDown(s, !!v.stunned) };
}

export function AbilityHud({ client }: { client: GameClient }) {
  const s = useSettings();
  const [cfg, setCfg] = useState<AbCfg | null>(null);
  const [since, setSince] = useState(0);
  useEffect(() => {
    let key = '';
    const id = setInterval(() => {
      const c = client.me && client.me.team !== TEAM_SPEC ? client.abilities() : null;
      const k = c ? `${c.kinds.join()}|${c.deadly}|${c.arrowFx ?? ''}|${c.hp ?? ''}` : '';
      if (k !== key) {
        key = k;
        setCfg(c);
        setSince(performance.now());
      }
    }, 300);
    return () => clearInterval(id);
  }, [client]);
  /* (Jump 3D: while your ball falls past an edge the line is nearly clear, so the ball is not hidden under it) */
  const [down, setDown] = useState(false);
  useEffect(() => {
    const id = setInterval(() => setDown(client.j3Down), 60);
    return () => clearInterval(id);
  }, [client]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!cfg) return;
    const t = setTimeout(() => tick((n) => n + 1), 10_500);
    return () => clearTimeout(t);
  }, [cfg, since]);
  /* the Grapple meter, 10 times a second */
  const [gm, setGm] = useState<{ k: number; down: boolean } | null>(null);
  useEffect(() => {
    if (!cfg?.slot.grapple || !GRAPPLE_METER_RUN.on) return setGm(null);
    let last = '';
    const id = setInterval(() => {
      const g = grappleNow(client);
      const key = g ? `${Math.round(g.k * 40)}|${g.down}` : '';
      if (key !== last) {
        last = key;
        setGm(g);
      }
    }, 100);
    return () => clearInterval(id);
  }, [client, cfg]);
  if (!cfg) return null;
  /* (not faded while the meter is working) */
  const quiet = performance.now() - since > 10_000 && !(gm && (gm.down || gm.k < 1));
  const parts = abilityParts(cfg, s.keys, arrowKeyAim(s), s.grappleAim === 'pointer');
  return (
    <div className={`ability-hud${quiet ? ' quiet' : ''}`} style={down ? { opacity: 0.1, transitionDuration: '0.05s' } : undefined}>
      <b>Abilities</b>{' '}
      {parts.map((p, i) => (
        <span key={i} className={p.kind === 'grapple' && gm?.down ? 'ab-down' : undefined}>
          {i > 0 && ' · '}
          {p.text}
          {p.kind === 'grapple' && gm && (
            <i className="ab-meter" aria-label={gm.down ? 'Grapple down' : `Grapple ${Math.round(gm.k * 100)}%`}>
              <i style={{ width: `${Math.round(gm.k * 100)}%` }} />
            </i>
          )}
        </span>
      ))}
    </div>
  );
}
