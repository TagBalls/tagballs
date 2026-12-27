import { useState } from 'react';
import { MIN_PING_MAX, MIN_PING_STEPS, cleanMinPing } from '../../shared/groups';

const CUSTOM = -1;

export function MinPingSelect({ value, disabled, onPick }: { value: number | undefined; disabled?: boolean; onPick: (ms: number) => void }) {
  const v = value ?? 0;
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState(String(v));
  const steps: number[] = (MIN_PING_STEPS as readonly number[]).includes(v) ? [...MIN_PING_STEPS] : [...MIN_PING_STEPS, v].sort((a, b) => a - b);
  const done = () => {
    setTyping(false);
    const n = cleanMinPing(Number(text));
    if (n !== v) onPick(n);
  };
  if (typing && !disabled)
    return (
      <span className="min-ping-custom" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <input
          type="number" min={0} max={MIN_PING_MAX} step={10} value={text} autoFocus data-testid="min-ping-input" aria-label="Minimum ping, ms" style={{ width: 72 }}
          onChange={(e) => setText(e.target.value)} onBlur={done}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(); if (e.key === 'Escape') setTyping(false); }}
        />
        <span className="muted small">ms</span>
      </span>
    );
  return (
    <select
      disabled={disabled} value={v} data-testid="min-ping" title="Everyone plays at this ping or more: faster players' keys wait to match"
      onChange={(e) => { const n = Number(e.target.value); if (n === CUSTOM) { setText(String(v)); setTyping(true); } else onPick(n); }}
    >
      {steps.map((n) => <option key={n} value={n}>{n ? `${n} ms` : 'Off'}</option>)}
      <option value={CUSTOM}>Custom</option>
    </select>
  );
}
