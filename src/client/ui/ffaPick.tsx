/* Your color in games without teams (shared/ffaColors.ts): a row of named swatches, the free ones and the Ball colors
 you own, saved with your account's settings (Settings ffaColor). Settings > My look and the end screen of a game
 without teams; in a game it also tells the room at once (send), which keeps a color one player at a time. */
import { useEffect, useState } from 'react';
import './ffaPick.css';
import { BALL_GROUPS, FFA_PALETTE, ffaFree, ffaIndex, groupOf } from '../../shared/ffaColors';
import { styleCss } from '../game/ballStyle';
import { setSettings, useSettings } from '../lib/settings';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { Link } from './bits';

/* the Ball colors you own (store): fetched when the picker shows, kept for the next one */
let owned: { id: number; keys: string[] } | null = null;
function useOwnedColors() {
  const me = useMe();
  const [keys, setKeys] = useState<string[]>(() => (me && owned?.id === me.id ? owned.keys : []));
  useEffect(() => {
    if (!me) return;
    let live = true;
    api<{ owned?: string[] }>('/store', { fresh: true }).then((r) => {
      const k = (r.owned ?? []).filter((id) => id.startsWith('ballcolor.')).map((id) => id.slice(10));
      owned = { id: me.id, keys: k };
      if (live) setKeys(k);
    }, () => {});
    return () => {
      live = false;
    };
  }, [me?.id]);
  return me ? keys : [];
}

export function FfaColorPick({ send, compact }: { send?: (c: number) => void; compact?: boolean }) {
  const s = useSettings();
  const mine = useOwnedColors();
  const at = ffaIndex(s.ffaColor);
  const shown = FFA_PALETTE.map((c, i) => ({ c, i })).filter(({ c, i }) => ffaFree(i) || (c.store && mine.includes(c.key)));
  const pick = (i: number) => {
    const key = i < 0 ? undefined : FFA_PALETTE[i].key;
    setSettings({ ffaColor: key });
    send?.(i);
  };
  return (
    <div className={`ffa-pick${compact ? ' compact' : ''}`} role="radiogroup" aria-label="Your color in free for all" data-testid="ffa-pick">
      <button role="radio" aria-checked={at < 0} className={`ffa-sw any${at < 0 ? ' on' : ''}`} onClick={() => pick(-1)} title="Any" data-ffa="any">Any</button>
      {/* flat colors, then the styles (shared/ffaColors.ts BALL_GROUPS), each its own row */}
      {BALL_GROUPS.map((gr) => {
        const row = shown.filter(({ c }) => groupOf(c) === gr.id);
        return row.length ? (
          <span key={gr.id} className={`ffa-grp g-${gr.id}`} role="group" aria-label={gr.name} data-ffa-group={gr.id}>
            {gr.id !== 'flat' && <span className="ffa-group">{gr.name}</span>}
            {row.map(({ c, i }) => (
              <button key={c.key} role="radio" aria-checked={at === i} className={`ffa-sw${c.style ? ` st-${c.style.k}` : ''}${at === i ? ' on' : ''}`} style={{ ['--c' as string]: c.c, ['--d' as string]: c.dark, ...(c.style ? { background: styleCss(c) } : {}) }} onClick={() => pick(i)} title={c.name} aria-label={c.name} data-ffa={c.key} />
            ))}
          </span>
        ) : null;
      })}
      {!compact && <Link to="/learn" className="ffa-more">More colors</Link>}
      {at >= 0 && <span className="ffa-name" data-testid="ffa-name">{FFA_PALETTE[at].name}</span>}
    </div>
  );
}
