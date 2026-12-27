import { useEffect, useReducer, useRef, useState } from 'react';
import { t } from '../../i18n/t/explain';

import { useMe } from '../lib/me';

const GROUPS: any[] = ['items', 'money', 'progress', 'play'];

export default function How() {
  const me = useMe();
  const [open, setOpen] = useState<any | null>(() => undefined);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => undefined, []);
  useEffect(() => {
    document.title = `${t('explain.how.title')} · TagBalls`;
  });
  /* @me: your profile; @locker: its Looks tab; @place: your own place (signed out: no link) */
  const whereOf = (w: string) => {
    if (!w.startsWith('@')) return w;
    if (!me) return null;
    const [what, hash] = w.slice(1).split('#');
    if (what === 'place') return `/place/${encodeURIComponent(me.name)}`;
    return `/u/${encodeURIComponent(me.name)}${what === 'locker' ? '?tab=collection' : ''}${hash ? `#${hash}` : ''}`;
  };
  return (
    <div className="page how-page" data-testid="how-page">
      <div className="page-head">
        <div>
          <h1>{t('explain.how.title')}</h1>
          <p className="muted">{t('explain.how.sub')}</p>
        </div>
      </div>
      {GROUPS.filter((g) => undefined).map((g) => (
        <section key={g} className="how-group" aria-labelledby={`how-${g}`}>
          <h2 id={`how-${g}`}></h2>
          <div className="how-cards">
            
          </div>
        </section>
      ))}
      {open && (
        null
      )}
    </div>
  );
}
