/* A player's profile flag (server/profileFlag.ts, shared/countries.ts): the emoji flag where the system draws it, else
   a two-letter chip (Windows draws regional indicators as letters), the country's name on hover. No pictures: nothing
   to download. Shown on the profile, the player card, the Tab list and the main boards; the picker is on Account. */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { flagEmoji, isCountry } from '../../shared/countries';
import './countryFlag.css';

/* does this system draw flag emoji in color? Asked once: a flag drawn in a canvas has colored pixels, letters don't */
let colorFlags: boolean | null = null;
function drawsFlags(): boolean {
  if (colorFlags !== null) return colorFlags;
  /* (tests: globalThis.__TB_FLAG_CHIP = true shows the chip anywhere) */
  if ((globalThis as { __TB_FLAG_CHIP?: boolean }).__TB_FLAG_CHIP) return (colorFlags = false);
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const x = c.getContext('2d', { willReadFrequently: true });
    if (!x) return (colorFlags = false);
    x.textBaseline = 'top';
    x.font = '24px sans-serif';
    x.fillStyle = '#000';
    x.fillText(flagEmoji('US'), 0, 2);
    const d = x.getImageData(0, 0, 32, 32).data;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 40 && (Math.abs(d[i] - d[i + 1]) > 24 || Math.abs(d[i + 1] - d[i + 2]) > 24)) return (colorFlags = true);
    return (colorFlags = false);
  } catch {
    return (colorFlags = false);
  }
}

let names: Intl.DisplayNames | null = null;
export function countryName(cc: string): string {
  try {
    names ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return names.of(cc) ?? cc;
  } catch {
    return cc;
  }
}

export function CountryFlag({ cc, className }: { cc?: string | null; className?: string }) {
  if (!cc || !isCountry(cc)) return null;
  const name = countryName(cc);
  const chip = !drawsFlags();
  return (
    <span className={`cflag${chip ? ' chip' : ''}${className ? ` ${className}` : ''}`} role="img" aria-label={name} title={name} data-flag={cc}>
      {chip ? cc : flagEmoji(cc)}
    </span>
  );
}

/* the player card's flag: from GET /api/rank/<name> (the card's own answer, edge cached 30 s), a minute in memory */
const cardFlags = new Map<string, { at: number; flag: string | null }>();
export function CardFlag({ user }: { user: string }) {
  const [flag, setFlag] = useState<string | null>(() => cardFlags.get(user)?.flag ?? null);
  useEffect(() => {
    const c = cardFlags.get(user);
    if (c && Date.now() - c.at < 60_000) return setFlag(c.flag);
    let live = true;
    api<{ flag?: string | null }>(`/rank/${encodeURIComponent(user)}`)
      .then((r) => {
        const f = isCountry(r.flag) ? r.flag : null;
        cardFlags.set(user, { at: Date.now(), flag: f });
        if (live) setFlag(f);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [user]);
  return <CountryFlag cc={flag} className="pcard-flag" />;
}
