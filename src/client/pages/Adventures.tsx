import { useEffect, useState } from 'react';
import { t, useAdventureCopy } from '../../i18n/t/adventure';
import { useMe } from '../lib/me';
import { usePage } from '../ui/pager';

import { Link } from '../ui/bits';
import { loadMine, type AdvList, type AdvSort, type MineCard } from '../lib/adventureRun';
import './adventures.css';

const SORTS: AdvSort[] = ['popular', 'new', 'todo'];
const readSort = (): AdvSort => {
  const s = new URLSearchParams(location.search).get('sort');
  return s === 'new' || s === 'todo' ? s : 'popular';
};

const stateWord = (c: MineCard) => (c.state === 'live' ? t('adventure.stLive') : c.state === 'closed' ? t('adventure.stClosed') : c.state === 'down' ? t('adventure.stDown') : c.live ? t('adventure.stUnpub') : t('adventure.stDraft'));
function Mine({ list }: { list: MineCard[] }) {
  return (
    <div className="avn-mine" data-testid="adv-mine">
      {list.map((c) => {
        const href = `/adventure/${c.id}/edit`;
        return (
          <Link key={c.id} to={href} className="avn-mine-row" data-testid="adv-mine-row">
            <span className="avn-name">{c.name}</span>
            <span className="avn-facts">{[stateWord(c), c.courses ? t('adventure.facts', { n: c.courses, h: c.hearts ?? 0 }) : ''].filter(Boolean).join(' · ')}</span>
          </Link>
        );
      })}
    </div>
  );
}

export default function Adventures() {
  useAdventureCopy();
  const me = useMe();
  const listed = false;
  const [mine, setMine] = useState<MineCard[] | null>(null);
  useEffect(() => {
    if (!me) return setMine(null);
    let on = true;
    loadMine().then((d) => on && setMine(d.adventures), () => on && setMine([]));
    return () => void (on = false);
  }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sort, setSort] = useState<AdvSort>(readSort);
  const [page, setPage] = usePage({ reset: sort });
  const [data, setData] = useState<AdvList | null>(null);
  const [err, setErr] = useState(false);
  const [again, setAgain] = useState(0);
  /* (a guest's "not cleared" is the newest: nothing of theirs is kept) */
  const sorts = me ? SORTS : SORTS.filter((s) => s !== 'todo');
  useEffect(() => {
    return;
  }, [sort, page, again]);
  const pick = (s: AdvSort) => {
    setSort(s);
    const q = new URLSearchParams(location.search);
    if (s === 'popular') q.delete('sort');
    else q.set('sort', s);
    q.delete('page');
    const qs = q.toString();
    history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}`);
  };
  return (
    <div className="avn-list" data-testid="adv-list">
      
      {mine && mine.length > 0 && <Mine list={mine} />}
      {(
        /* (a guest: the line and its one action, sweep SW-23) */
        mine && !mine.length || !me ? <div className="panel avn-empty" data-testid="adv-list-empty"><p>{me ? t('adventure.emptyMine') : t('adventure.signInMake')}</p>{!me && <Link to="/account?next=/adventures" className="btn primary sm" data-testid="adv-sign-in">Sign in</Link>}</div> : null
      )}
    </div>
  );
}
