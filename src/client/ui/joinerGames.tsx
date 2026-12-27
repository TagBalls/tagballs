import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import { usePulseNeed } from '../lib/pulse';
import { useShownGames } from '../lib/shownGames';
import { isTouch } from '../lib/device';
import { GameRow, type Row } from '../pages/Games';
import { joinerGamesOf } from '../lib/joinerArrival';

/* a click that opens its link in a new tab, this tab staying where it is */
const newTab = (e: MouseEvent) => e.button === 1 || (e.button === 0 && (e.metaKey || e.ctrlKey || e.shiftKey));

export default function JoinerGames({ onNewTab, rows: fixed, hard, skip }: { onNewTab?: () => void; rows?: Row[]; hard?: boolean; skip?: string | null }) {
  usePulseNeed(fixed ? null : { lists: ['rooms'], every: 5000 });
  const live = useShownGames<Row>();
  const [touch] = useState(isTouch);
  const rows = joinerGamesOf(fixed ?? live, undefined, skip);
  if (!rows.length) return null;
  const now = Date.now();
  const rowOf = (t: EventTarget) => (t as HTMLElement).closest<HTMLElement>('[data-testid="games-row"]');
  const mouse = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    const row = rowOf(t);
    if (!row || t.closest('.gw-count')) return;
    if (newTab(e)) return void onNewTab?.();
    if (e.button !== 0 || !hard) return;
    /* (the game page's card: the row's link, or its Join or Spectate, as a fresh load: /play stays mounted when only its
       search changes) */
    const a = t.closest<HTMLAnchorElement>('a[href]');
    e.preventDefault();
    e.stopPropagation();
    location.assign(a?.href ?? `${touch ? '/watch' : '/play'}?room=${encodeURIComponent(row.dataset.room ?? '')}`);
  };
  const key = (e: KeyboardEvent) => {
    const row = rowOf(e.target);
    if (!hard || !row || e.target !== row || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.stopPropagation();
    location.assign(`${touch ? '/watch' : '/play'}?room=${encodeURIComponent(row.dataset.room ?? '')}`);
  };
  return (
    <section className="jn-games" aria-label="Live games" data-testid="joiner-games" onClickCapture={mouse} onAuxClickCapture={mouse} onKeyDownCapture={key}>
      <h2 className="jn-games-head">Live now</h2>
      {rows.map((r) => <GameRow key={r.id} r={r} now={now} touch={touch} />)}
    </section>
  );
}
