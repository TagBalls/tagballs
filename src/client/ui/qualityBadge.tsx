import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { frameRate } from '../game/frameRate';
import { setSettings, useSettings, type Settings } from '../lib/settings';
import { useHudStore } from '../game/useClient';
import { autoFullAsk, autoLevel, autoNotch, autoPlain, followNote } from '../game/autoNotch';
import { LIGHT_NET_ON } from '../../shared/lightNetLive';
import { NET_TIP, QUALITY_TIP } from '../lib/settingTips';

const NET_SHORT: Record<string, string> = { classicgame: 'Classic', classic: 'Instant', off: LIGHT_NET_ON ? 'Light' : 'Off' };
const QUALITY = ['auto', 'high', 'medium', 'low'] as const;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
/* the netcode in use: the pick, or what Automatic (the default, 'auto') is on now: Classic, or Light once Auto quality
   has stepped down to it (its line then ends "light netcode": game/autoNotch.ts) */
/* (`follow`: this map follows the server, game/autoNotch.ts followNote: Light whatever the pick) */
const FOLLOW_TIP = 'Light on this game. Everything is a moment behind.';
function netNow(s: Pick<Settings, 'netcode'>, autoLine: string, follow = false): 'classicgame' | 'classic' | 'off' {
  if (follow) return 'off';
  const pick = s.netcode ?? 'auto';
  if (pick !== 'auto') return pick;
  return LIGHT_NET_ON && /light netcode/.test(autoLine) ? 'off' : 'classicgame';
}

/* the netcode in use by name ("Classic", "Light"), for the corner's Connection lines (ui/netServer.tsx) */
export const netName = (s: Pick<Settings, 'netcode'>, autoLine: string, follow = false) => NET_SHORT[netNow(s, autoLine, follow)];

function qualityLabel(s: Pick<Settings, 'netcode' | 'quality'>, autoLine: string, follow = false, half = false): string {
  const q = s.quality ?? 'auto';
  /* (game/frameRate.ts) and the 30 fps lock while it holds: "Auto (Low, 30 fps)", "Low, 30 fps" */
  const fps = half ? ', 30 fps' : '';
  return `${NET_SHORT[netNow(s, autoLine, follow)]} · ${q === 'auto' ? `Auto (${autoLevel(autoLine)}${fps})` : cap(q) + fps}`;
}

export function QualityBadge() {
  const s = useSettings();
  const line = useHudStore(autoNotch);
  const follow = !!useHudStore(followNote);
  const half = useSyncExternalStore(frameRate.subscribe, () => frameRate.half);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
      btn.current?.focus();
    };
    window.addEventListener('pointerdown', out, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', out, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const q = s.quality ?? 'auto';
  const stepped = q === 'auto' && !!line;
  /* (never an empty picker: on Automatic, the one in use is filled with a quiet "auto" by it) */
  const net = netNow(s, line, follow);
  const netAuto = (s.netcode ?? 'auto') === 'auto';
  return (
    <div className="qbadge-wrap" ref={box} onKeyDown={(e) => e.stopPropagation()}>
      <button ref={btn} type="button" className={`qbadge${open ? ' open' : ''}${stepped ? ' stepped' : ''}`} data-testid="quality-badge" aria-haspopup="dialog" aria-expanded={open} title={follow ? `Netcode and quality. ${FOLLOW_TIP}` : stepped ? `Netcode and quality. ${autoPlain(line)}` : 'Netcode and quality'} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)}>
        {qualityLabel(s, line, follow, half)}
      </button>
      {open && (
        <div className="qbadge-pop" role="dialog" aria-label="Netcode and quality" data-testid="quality-pop">
          <span className="qbadge-k">Netcode</span>
          <div className="seg" role="radiogroup" aria-label="Netcode">
            {(['classicgame', 'classic', 'off'] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={net === v} className={`has-tip tip-lines${net === v ? ' on' : ''}`} data-net={v} data-tip={NET_TIP[v] + (netAuto && net === v ? ' Picked for you (Automatic).' : '')} onClick={() => setSettings({ netcode: v, prediction: v !== 'off' })}>{NET_SHORT[v]}{netAuto && net === v && <small className="qbadge-auto" data-testid="net-auto" style={{ opacity: 0.7, fontWeight: 600, marginLeft: 4 }}>auto</small>}</button>
            ))}
          </div>
          {follow && <span className="qbadge-k" data-testid="quality-follow">{FOLLOW_TIP}</span>}
          <span className="qbadge-k">Quality</span>
          <div className="seg" role="radiogroup" aria-label="Quality">
            {QUALITY.map((v) => (
              <button key={v} type="button" role="radio" aria-checked={q === v} className={`has-tip tip-lines${q === v ? ' on' : ''}`} data-q={v} data-tip={QUALITY_TIP[v]} onClick={() => setSettings({ quality: v })}>{v === 'auto' ? `Auto (${autoLevel(line)})` : cap(v)}</button>
            ))}
          </div>
          {stepped && (
            <button type="button" className="btn sm ghost qbadge-full" data-testid="quality-full" onClick={() => autoFullAsk.set(autoFullAsk.value + 1)}>Auto: try full quality now</button>
          )}
        </div>
      )}
    </div>
  );
}
