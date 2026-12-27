import { useEffect, useState, type ComponentType } from 'react';
import { getSettings } from '../lib/settings';
import { updateState } from '../lib/updateNotice';
import { gameCosts } from '../lib/autoUpdate';

type SpotWhere = 'wait' | 'empty';
/* the waits' own switch, on unless SPOTS_OFF says otherwise */
function spotsAllowed(where: SpotWhere): boolean {
  if (getSettings().featureTips === false) return false;
  const off = updateState().info?.spotsOff ?? [];
  if (off.includes('all') || off.includes(where)) return false;
  if (where !== 'empty' && (gameCosts() || location.pathname.startsWith('/cups'))) return false;
  return true;
}
/* the wait before one shows in a wait: a quick page load never gets one */
const WAIT_MS = 1000;
let Card: ComponentType<any> | null = null;

export function SpotSlot(p: Omit<any, 'where'> & { where: SpotWhere }) {
  const [ok] = useState(() => spotsAllowed(p.where));
  const [C, setC] = useState<ComponentType<any> | null>(() => (p.where === 'wait' ? null : Card));
  useEffect(() => {
    if (!ok || C) return;
    let live = true;
    const t = setTimeout(() => void undefined, p.where === 'wait' ? WAIT_MS : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ok]);
  if (!ok) return null;
  return <div className={`spot-slot spot-${p.where}`} style={{ minHeight: 76, width: 'min(440px, 100%)', marginInline: 'auto' }}>{C && <C {...p} />}</div>;
}
