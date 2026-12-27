import { useState } from 'react';
import { plainClick, tabHref } from '../lib/navClick';

/* Tabs that split a long page into parts. The open tab lives in the address (?tab=), so a refresh, a shared link
   or Back opens the same part. The first tab is the default and leaves the address clean. `start` picks the tab
   when the address names none (an old link's #anchor that now lives on another tab). */
export function usePageTab<T extends string>(ids: readonly T[], start?: () => T | null): [T, (t: T) => void] {
  /* the asked-for tab is kept as is: the list can grow after the first render (an account's roles load) */
  const [want, setWant] = useState<string | null>(() => new URLSearchParams(location.search).get('tab') ?? start?.() ?? null);
  const cur = want && (ids as readonly string[]).includes(want) ? (want as T) : ids[0];
  const pick = (t: T) => {
    setWant(t);
    const q = new URLSearchParams(location.search);
    if (t === ids[0]) q.delete('tab');
    else q.set('tab', t);
    const s = q.toString();
    history.replaceState(history.state, '', `${location.pathname}${s ? `?${s}` : ''}${location.hash}`);
  };
  return [cur, pick];
}

export function PageTabs<T extends string>({ tabs, tab, onTab, label, hrefOf }: { tabs: readonly { id: T; label: string; count?: number }[]; tab: T; onTab: (t: T) => void; label: string; hrefOf?: (t: T) => string }) {
  const href = hrefOf ?? ((t: T) => tabHref(location.search, location.pathname, t, tabs[0]?.id ?? t));
  return (
    <div className="seg wrap page-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <a
          key={t.id}
          role="tab"
          href={href(t.id)}
          aria-selected={tab === t.id}
          className={tab === t.id ? 'on' : ''}
          onClick={(e) => {
            if (!plainClick(e)) return;
            e.preventDefault();
            onTab(t.id);
          }}
        >
          {t.label}{t.count ? <span className="page-tab-n">{t.count}</span> : null}
        </a>
      ))}
    </div>
  );
}
