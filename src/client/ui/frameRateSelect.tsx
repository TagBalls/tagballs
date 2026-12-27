import { useEffect, useState } from 'react';
import { setSettings, type Settings } from '../lib/settings';
import { framePick, framesFor, measureHz, savedHz } from '../game/frameRate';

export function FrameRateSelect({ value: stored, testid = 'set-frame-rate' }: { value: NonNullable<Settings['frameRate']>; testid?: string }) {
  const [hz, setHz] = useState(savedHz);
  /* (a junk stored value, or one not in this screen's list, shows as Auto, as it draws) */
  const value = framePick(stored, hz);
  useEffect(() => measureHz(setHz), []);
  const caps = [...new Set([...framesFor(hz), ...(value !== 'auto' && value !== 'screen' ? [Number(value)] : [])])].sort((a, b) => b - a);
  return (
    <select value={value} data-testid={testid} aria-label="Frame rate" onChange={(e) => setSettings({ frameRate: e.target.value as NonNullable<Settings['frameRate']> })}>
      <option value="auto">Auto</option>
      <option value="screen">Screen</option>
      {caps.map((c) => <option key={c} value={String(c)}>{c}</option>)}
    </select>
  );
}
