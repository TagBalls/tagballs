/* "Switching to <map>" on every page while a game is switched mid-play (Switch game, ui/switchGame.tsx; the host's
   map switch too): the map changed while a game was on, so the new map's countdown (3 s from a room that plays Switch
   game) shows the line above its count, then play. A new game after an end screen or a lobby shows nothing. */
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/t/game';
import './switchGame.css';

const LIVE = new Set(['countdown', 'playing', 'overtime']);
const SWITCH_LINE_MS = 3000;

export function SwitchingLine({ mapId, mapName, phase }: { mapId?: string; mapName?: string; phase: string }) {
  const was = useRef<{ mapId?: string; phase: string }>({ mapId, phase });
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    const w = was.current;
    was.current = { mapId, phase };
    if (w.mapId && mapId && mapId !== w.mapId && LIVE.has(w.phase) && phase === 'countdown') {
      setLine(mapName ?? '');
      const k = setTimeout(() => setLine(null), SWITCH_LINE_MS);
      return () => clearTimeout(k);
    }
    if (phase !== 'countdown') setLine(null);
  }, [mapId, phase]);
  if (line === null || phase !== 'countdown') return null;
  return <div className="switch-line" role="status" data-testid="switch-line">{t('game.switch.to', { map: line })}</div>;
}
