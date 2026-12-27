import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { QUEUE_LABEL, queueOf } from '../../shared/maps/queues';
import type { Queue } from '../../shared/maps/queues';
import { modeNameOf } from '../../shared/minis';
import { POOL_MAX } from '../../shared/protocol';
import { fmtRunTime } from '../../shared/runs';
import type { CourseLevel } from '../../shared/courses';
import { api, type ListSummary, type MapEntry, type MapList } from '../lib/api';
import { makerLine } from '../lib/mapInfo';
import { useMe } from '../lib/me';
import { searchMaps } from '../../shared/mapSearch';
import { ORDERS, PICK_MODES, SIZE_LIST, pickModeOf, pickUrl, sizeMatters, sizeOf, usesCourses, withOwn, type Order, type PickMode, type Show, type Size } from '../lib/mapPick';
import { pickForMeNow } from '../lib/mapPickFetch';
import { Pager, usePage } from './pager';
import { PER, pageOf } from '../../shared/paging';
import { MapPreview } from './MapPreview';
import { FavButton } from './mapLists';
import { IconCheck, IconMap, IconSearch, IconSpark } from './icons';
import './mapBrowser.css';
import { VisibilityBadge } from './visibility';
import { SuggestButton } from './groupSuggest';
import { LevelMark, LevelOptions } from './levelMark';
import { t } from '../../i18n/t/game';
import { COURSE_PAGE } from '../../shared/courses';

type Card = MapEntry & { level?: CourseLevel; best?: number };
interface Page { maps: Card[]; total: number; modes: Record<string, number> | null }

/* the tab, order and list you were on, for the next time it opens */
let lastShow: Show = 'all';
let lastOrder: Order = 'best';
let lastList = '';

/* the last answers, by viewer and address: coming back draws at once and refreshes behind */
const cache = new Map<string, Page>();
const remember = (k: string, p: Page) => {
  cache.delete(k);
  cache.set(k, p);
  while (cache.size > 16) cache.delete(cache.keys().next().value as string);
};
function usePickPage(url: string | null, who: number | undefined, typing: boolean) {
  const key = url && who !== undefined ? `${who}|${url}` : '';
  const [page, setPage] = useState<Page | null>(() => cache.get(key) ?? null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!url || who === undefined) return;
    const hit = cache.get(key);
    if (hit) setPage(hit);
    setLoading(true);
    let live = true;
    /* (the words wait a moment; everything else asks at once) */
    const go = setTimeout(() => {
      api<{ maps?: Card[]; courses?: Card[]; total: number; counts?: { modes: Record<string, number> } }>(url)
        .then((r) => {
          if (!live) return;
          const p = { maps: r.maps ?? r.courses ?? [], total: r.total, modes: r.counts?.modes ?? null };
          remember(key, p);
          setPage(p);
          setErr('');
        })
        .catch((e) => live && (setErr((e as Error).message || t('game.pick.error')), setPage((pg) => pg ?? { maps: [], total: 0, modes: null })))
        .finally(() => live && setLoading(false));
    }, typing && !hit ? 220 : 0);
    return () => { live = false; clearTimeout(go); };
  }, [key, n]);
  const setMaps = (f: (ms: Card[]) => Card[]) => setPage((pg) => (pg ? { ...pg, maps: f(pg.maps) } : pg));
  return { page, loading, err, setErr, setMaps, reload: () => setN((x) => x + 1) };
}

/* your own maps of a mode, for the search's lead (unlisted and private ones aren't in All): read once a visit */
const ownCache = new Map<string, Promise<Card[]>>();
function ownMaps(who: number, mode: PickMode | null): Promise<Card[]> {
  const k = `${who}|${mode ?? ''}`;
  let p = ownCache.get(k);
  if (!p) {
    p = api<{ maps: Card[] }>(`/maps?limit=50&filter=mine&sort=new${mode ? `&mode=${mode}` : ''}`).then((r) => r.maps, () => (ownCache.delete(k), []));
    ownCache.set(k, p);
  }
  return p;
}

export function BrowseMaps({ current, currentName, canPick, onPick, mode, listId, onList, pool, onPool, people }: {
  /* the map in the room now */
  current: string;
  currentName: string;
  canPick: boolean;
  /* (the map's name too, from its card) */
  onPick: (id: string, name?: string) => void;
  /* the lobby's mode: only its maps */
  mode?: Exclude<Queue, 'any'>;
  /* the list the game plays through, if any; with onList the host can start or stop one ('' stops it) */
  listId?: string;
  onList?: (id: string) => void;
  /* the ticked maps the game plays through, if any; with onPool the host can tick several */
  pool?: string[];
  onPool?: (ids: string[]) => void;
  people?: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn sm map-browse-btn" onClick={() => setOpen(true)}>
        <IconMap size={15} />
        {t('game.pick.change')}
      </button>
      {open && (
        <MapBrowser current={current} currentName={currentName} canPick={canPick} mode={mode} listId={listId} onList={onList} pool={pool} people={people}
          onPool={onPool && ((ids) => { onPool(ids); setOpen(false); })}
          onPick={(id, name) => { onPick(id, name); setOpen(false); }}
          onClose={() => setOpen(false)} />
      )}
    </>
  );
}

export function MapBrowser({ current, canPick, onPick, onClose, mode, listId, onList, pool, onPool, suggest, people, headAct }: {
  current: string;
  currentName: string;
  canPick: boolean;
  /* (the map's name too, from its card) */
  onPick: (id: string, name?: string) => void;
  onClose: () => void;
  /* the mode the game plays: only its maps (none: every mode, with a Mode menu) */
  mode?: Exclude<Queue, 'any'>;
  listId?: string;
  onList?: (id: string) => void;
  pool?: string[];
  onPool?: (ids: string[]) => void;
  /* the group page's Suggest a map (ui/groupSuggest.tsx): picking a map suggests it to the group */
  suggest?: boolean;
  /* the people the game will have, for Pick for me (lib/mapPick.ts peopleOf); none: 8 */
  people?: number;
  /* more buttons in the head, before Close (ui/courseSwitch.tsx: Race series) */
  headAct?: ReactNode;
}) {
  const me = useMe();
  const signedIn = !!me;
  const who = me === undefined ? undefined : me?.id ?? 0;
  /* "Select several": ticked maps in the order ticked, starting from the ones the game plays now */
  const [multi, setMulti] = useState(() => !!onPool && !!pool?.length);
  const [sel, setSel] = useState<string[]>(() => pool ?? []);
  const [saveName, setSaveName] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [modeF, setModeF] = useState<PickMode | null>(() => pickModeOf(mode));
  const [show, setShow] = useState<Show>(() => (!signedIn && lastShow !== 'all' ? 'all' : lastShow));
  const [size, setSize] = useState<Size | null>(null);
  const [level, setLevel] = useState<CourseLevel | null>(null);
  const [order, setOrder] = useState<Order>(lastOrder);
  const [query, setQuery] = useState('');
  const courses = usesCourses({ mode: modeF, show });
  const per = courses ? COURSE_PAGE : PER.cards;
  /* numbered pages, kept out of the address (a dialog); anything else changed starts at page 1 */
  const [page, setPage] = usePage({ param: false, reset: `${show}|${modeF}|${query.trim()}|${size}|${level}|${order}` });
  const url = pickUrl({ mode: modeF, show, size, level, order, q: query, page, per });
  const found = usePickPage(url, who, !!query.trim());
  const { err, setErr } = found;
  /* your own maps that match lead page 1 of All (unlisted and private ones too) */
  const [own, setOwn] = useState<Card[]>([]);
  useEffect(() => {
    if (!who || show !== 'all' || !query.trim()) return;
    let live = true;
    void ownMaps(who, modeF).then((ms) => live && setOwn(ms));
    return () => void (live = false);
  }, [who, show, modeF, !!query.trim()]);

  const tick = (id: string) => {
    setSaved('');
    setErr('');
    if (!sel.includes(id) && sel.length >= POOL_MAX) return setErr(`Up to ${POOL_MAX} maps.`);
    setSel((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  };
  const saveList = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = saveName?.trim();
    if (!name || !sel.length) return;
    setErr('');
    try {
      const r = await api<{ list: ListSummary }>('/lists', { method: 'POST', body: { name, maps: sel } });
      setLists((ls) => ls && [r.list, ...ls]);
      setSaveName(null);
      setSaved(`Saved as ${r.list.name}.`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  /* your lists and the ones you starred (after yours), and the maps in the one you opened */
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const [listSel, setListSel] = useState(listId || lastList);
  const [listMaps, setListMaps] = useState<MapEntry[] | null>(null);
  useEffect(() => {
    if (show !== 'lists' || !signedIn || lists) return;
    Promise.all([api<{ lists: ListSummary[] }>('/lists'), api<{ lists: ListSummary[] }>('/lists/starred').catch(() => ({ lists: [] as ListSummary[] }))])
      .then(([mine, starred]) => {
        const all = [...mine.lists, ...starred.lists];
        setLists(all);
        if (!all.some((l) => l.id === listSel)) setListSel((all.find((l) => l.id === lastList) ?? all[0])?.id ?? '');
      })
      .catch((e) => { setErr((e as Error).message); setLists([]); });
  }, [show, signedIn]);
  const listOk = show === 'lists' && !!lists?.some((l) => l.id === listSel);
  useEffect(() => {
    if (listOk) lastList = listSel;
    setListMaps(null);
    if (!listOk) return;
    let live = true;
    api<{ list: MapList }>(`/lists/${encodeURIComponent(listSel)}`)
      .then((r) => live && setListMaps(r.list.maps ?? []))
      .catch((e) => { if (live) { setErr((e as Error).message); setListMaps([]); } });
    return () => void (live = false);
  }, [listSel, listOk]);

  /* a list is played whole, whatever the mode: its maps searched here, in its order */
  const listFound = useMemo(() => (show === 'lists' && listMaps ? searchMaps(listMaps, query) : []), [show, listMaps, query]);
  const total = show === 'lists' ? listFound.length : found.page?.total ?? 0;
  const info = pageOf(total, page, per);
  const shown: Card[] = useMemo(() => {
    if (show === 'lists') return listFound.slice(info.from, info.to);
    const ms = found.page?.maps ?? [];
    return page === 1 && show === 'all' ? withOwn(ms, own.filter((m) => !modeF || queueOf(m) === modeF), query) : ms;
  }, [show, listFound, info.from, info.to, found.page, own, query, page, modeF]);
  const setMaps = (f: (ms: MapEntry[]) => MapEntry[]) => (show === 'lists' ? setListMaps((ms) => ms && f(ms)) : found.setMaps((ms) => f(ms) as Card[]));

  /* the highlight: the current map, or the first match while searching */
  const [hi, setHi] = useState(-1);
  const dialog = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const at = shown.findIndex((m) => m.id === current);
    setHi(query.trim() ? 0 : at);
  }, [shown[0]?.id, shown.length, query, show, modeF, order, size, level]);
  /* the pointer moves the highlight only when it moves (cards coming in under a still pointer don't: the browser's
     own move then has no movement) */
  const pointTo = (e: React.PointerEvent, i: number) => {
    if (!canPick || (!e.movementX && !e.movementY)) return;
    setHi(i);
  };
  useEffect(() => {
    if (hi >= 0) grid.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [hi]);
  /* Esc with the focus outside the panel (a button that went away left it on the page): still closes, and the game
     behind never sees it */
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || dialog.current?.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  /* typing goes to the search on desktop; phones focus the sheet so the keyboard stays down */
  useLayoutEffect(() => {
    if (matchMedia('(pointer: fine)').matches) search.current?.focus();
    else dialog.current?.focus();
  }, []);

  /* Pick for me (lib/mapPickFetch.ts): picks and closes; the setup shows it, with its own Pick for me to go again */
  const [picking, setPicking] = useState(false);
  const forMe = async () => {
    setPicking(true);
    setErr('');
    try {
      const p = await pickForMeNow(modeF, people ?? 8, current);
      if (p) onPick(p.id, p.name);
      else setErr(t('game.pick.none'));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPicking(false);
    }
  };

  const cols = () => {
    const g = grid.current;
    return g ? Math.max(1, getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length) : 1;
  };
  const choose = (m: Card) => (multi ? tick(m.id) : onPick(m.id, m.name));
  const onKey = (e: React.KeyboardEvent) => {
    /* the game never sees keys pressed in here (Esc would open its menu) */
    e.stopPropagation();
    const el = e.target as HTMLElement;
    /* the bar's menus and the pager keep their own keys */
    if ((el.tagName === 'SELECT' || el.closest?.('.pager') || el.closest?.('.mb-foot')) && e.key !== 'Escape') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (query && e.target === search.current) setQuery('');
      else onClose();
      return;
    }
    const inSearch = e.target === search.current;
    const n = shown.length;
    if (!n) return;
    const move = (d: number) => {
      e.preventDefault();
      setHi((h) => (h < 0 ? 0 : Math.max(0, Math.min(n - 1, h + d))));
    };
    if (e.key === 'ArrowDown') move(cols());
    else if (e.key === 'ArrowUp') move(-cols());
    else if (e.key === 'ArrowRight' && !inSearch) move(1);
    else if (e.key === 'ArrowLeft' && !inSearch) move(-1);
    else if (e.key === 'Enter' && (inSearch || e.target === dialog.current || el.closest?.('.mb-card')) && hi >= 0 && shown[hi] && canPick) {
      e.preventDefault();
      choose(shown[hi]);
    }
  };

  const pickShow = (s: Show) => {
    setShow((lastShow = s));
    setLevel(null);
  };
  const activeList = show === 'lists' && listSel ? lists?.find((l) => l.id === listSel) : undefined;
  const words = !!query.trim();
  const loading = show === 'lists' ? signedIn && (lists === null || (listOk && listMaps === null)) : !found.page && !err;
  /* a search with no match in this mode: the other modes that have one */
  const elsewhere = !loading && !shown.length && words && modeF && found.page?.modes
    ? PICK_MODES.filter((q) => q !== modeF && (found.page!.modes![q] ?? 0) > 0).map((q) => [q, found.page!.modes![q]] as const)
    : [];
  const empty = words || size || level ? t('game.pick.noMatch')
    : show === 'recent' ? t('game.pick.noRecent')
    : show === 'mine' ? t('game.pick.noMine')
    : show === 'favs' ? t('game.pick.noFavs')
    : show === 'lists' && lists && !lists.length ? 'No lists yet'
    : show === 'lists' && listMaps && !listMaps.length ? 'This list is empty'
    : modeF ? t('game.pick.none') : t('game.pick.noMatch');
  const modeName = modeF ? QUEUE_LABEL[modeF] : t('game.pick.allModes');
  const SHOWS: Show[] = ['all', 'recent', 'mine', 'favs', ...(onList || onPool ? (['lists'] as Show[]) : [])];
  const orders: Order[] = show === 'recent' ? [] : courses ? ['best', 'plays', 'new', 'name'] : ORDERS;
  const orderName = (o: Order) => (courses && o === 'best' ? t('game.pick.order.easy') : t(`game.pick.order.${o}`));

  return createPortal(
    <div className="mb-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mb mp panel" role="dialog" aria-modal="true" aria-label={suggest ? 'Suggest a map' : t('game.pick.title')} ref={dialog} tabIndex={-1} onKeyDown={onKey} data-testid="map-picker" data-mode={modeF ?? ''}>
        <div className="mb-head">
          <div className="mb-title">
            <h2>{suggest ? 'Suggest a map' : t('game.pick.title')}</h2>
            <span className="muted small" data-testid="mp-mode">{modeName}</span>
          </div>
          <span className="mb-head-act">
            {onPool && canPick && (
              <button type="button" className={`btn sm${multi ? ' on' : ''}`} aria-pressed={multi} onClick={() => { setMulti(!multi); setErr(''); setSaved(''); }}>
                <IconCheck size={15} />
                Select several
              </button>
            )}
            {headAct}
            <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>✕</button>
          </span>
        </div>
        <div className="mp-find">
          <label className="mp-search">
            <IconSearch size={16} />
            <input ref={search} type="search" value={query} placeholder={t('game.pick.search')} aria-label={t('game.pick.search')} data-testid="mp-search" autoComplete="off" spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {canPick && !multi && !suggest && modeF && (
            <button type="button" className="btn primary mp-forme" data-testid="mp-forme" disabled={picking} title={t('game.pick.forMeTip', { n: people ?? 8 })} onClick={() => void forMe()}>
              <IconSpark size={15} />
              {t('game.pick.forMe')}
            </button>
          )}
        </div>
        <div className="mp-bar" role="toolbar" aria-label={t('game.pick.show')}>
          <div className="seg mp-shows" role="tablist" aria-label={t('game.pick.show')}>
            {SHOWS.map((s) => {
              const off = s !== 'all' && !signedIn;
              return (
                <button key={s} type="button" role="tab" aria-selected={show === s} className={show === s ? 'on' : ''} data-testid={`mp-show-${s}`} disabled={off} title={off ? t('game.pick.signIn') : undefined} onClick={() => pickShow(s)}>
                  {t(`game.pick.show.${s}`)}
                </button>
              );
            })}
          </div>
          <span className="mp-sels">
            {!mode && (
              <select aria-label={t('game.pick.mode')} data-testid="mp-modesel" value={modeF ?? ''} onChange={(e) => setModeF((e.target.value || null) as PickMode | null)}>
                <option value="">{t('game.pick.allModes')}</option>
                {PICK_MODES.map((q) => <option key={q} value={q}>{QUEUE_LABEL[q]}</option>)}
              </select>
            )}
            {sizeMatters(modeF) && show !== 'lists' && (
              <select aria-label={t('game.pick.size')} data-testid="mp-size" value={size ?? ''} onChange={(e) => setSize((e.target.value || null) as Size | null)}>
                <option value="">{t('game.pick.anySize')}</option>
                {SIZE_LIST.map((s) => <option key={s} value={s}>{t(`game.pick.size.${s}`)}</option>)}
              </select>
            )}
            {courses && (
              <select aria-label={t('game.pick.level')} data-testid="mp-level" value={level ?? ''} onChange={(e) => setLevel(e.target.value ? (Number(e.target.value) as CourseLevel) : null)}>
                <option value="">{t('game.pick.anyLevel')}</option>
                <LevelOptions />
              </select>
            )}
            {orders.length > 0 && show !== 'lists' && (
              <select aria-label={t('game.pick.order')} data-testid="mp-order" value={orders.includes(order) ? order : 'best'} onChange={(e) => setOrder((lastOrder = e.target.value as Order))}>
                {orders.map((o) => <option key={o} value={o}>{orderName(o)}</option>)}
              </select>
            )}
          </span>
        </div>
        {show === 'lists' && !!lists?.length && (
          <div className="mb-lists">
            <div className="mb-list-chips">
              {lists.map((l) => (
                <button key={l.id} type="button" className={`mb-chip${l.id === listSel ? ' on' : ''}`} title={l.starred && l.owner ? `Starred, by ${l.owner.displayName || l.owner.name}` : undefined} onClick={() => { setListSel(l.id); setPage(1); }}>
                  {l.starred && <span aria-label="Starred">★ </span>}
                  {l.name}
                  <span className="muted"> {l.count}</span>
                  {l.id === listId && <span className="mb-chip-dot" title="This game plays it" />}
                </button>
              ))}
            </div>
            {activeList && onList && (
              listId === activeList.id ? (
                <span className="mb-list-act">
                  <span className="pill green">Playing this list</span>
                  <button type="button" className="btn sm ghost" onClick={() => onList('')}>Stop</button>
                </span>
              ) : (
                <button type="button" className="btn sm primary" disabled={!activeList.count} onClick={() => { onList(activeList.id); onClose(); }}>Play this list</button>
              )
            )}
          </div>
        )}
        {err && (
          <div className="form-err mb-err" role="alert" data-testid="mp-error">
            {err}
            {show !== 'lists' && <button type="button" className="btn sm ghost mp-retry" onClick={() => { setErr(''); found.reload(); }}>{t('game.pick.retry')}</button>}
          </div>
        )}
        <div className="mb-body" ref={body}>
          {loading ? (
            <div className="mb-grid" aria-busy="true" data-testid="mp-loading">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <div key={i} className="skel mb-skel" />)}
            </div>
          ) : shown.length === 0 ? (
            <div className="mb-empty" data-testid="mp-empty">
              <span className="empty-ico"><IconMap size={26} /></span>
              <h3>{empty}</h3>
              {elsewhere.length > 0 && (
                <div className="mp-elsewhere" data-testid="mp-elsewhere">
                  <span className="muted small">{t('game.pick.otherModes')}</span>
                  {elsewhere.map(([q, n]) => <button key={q} type="button" className="btn sm ghost" onClick={() => setModeF(q)}>{QUEUE_LABEL[q]} <span className="muted">{n}</span></button>)}
                </div>
              )}
              {!words && !size && !level && show === 'all' && modeF && <a className="btn sm" href="/editor" data-testid="mp-make">{t('game.pick.make')}</a>}
            </div>
          ) : (
            <div className={`mb-grid${found.loading && show !== 'lists' ? ' map-sorting' : ''}`} ref={grid} role="listbox" aria-label={t('game.pick.title')}>
              {shown.map((m, i) => {
                const on = m.id === current;
                const n = multi ? sel.indexOf(m.id) + 1 : 0;
                const by = makerLine(m);
                const side = m.game?.teamSize;
                return (
                  <div key={m.id} data-i={i} data-id={m.id} data-q={queueOf(m)} data-level={m.level ?? ''} data-size={m.tiles?.length ? sizeOf(m) : ''} role="option" aria-selected={multi ? n > 0 : on} className={`mb-card${on && !multi ? ' on' : ''}${n ? ' ticked' : ''}${i === hi ? ' hi' : ''}${canPick ? ' pickable' : ''}`} onPointerMove={(e) => hi !== i && pointTo(e, i)}>
                    <button type="button" className="mb-card-pick" disabled={!canPick} tabIndex={-1} onClick={() => choose(m)} aria-label={multi ? `${n ? 'Untick' : 'Tick'} ${m.name}` : m.name}>
                      <span className="mb-art"><MapPreview def={m} maxW={260} maxH={118} keep /></span>
                      <span className="mb-card-body">
                        <span className="mb-card-title">
                          <b>{m.name}</b>
                          {m.level ? <LevelMark l={m.level} testId="mb-level" /> : null}
                        </span>
                        {by && <span className="mb-by">{t('game.pick.by', { name: by })}</span>}
                        <span className="mb-meta" data-testid="mp-meta">
                          {m.tiles?.length ? <span>{t(`game.pick.size.${sizeOf(m)}`)}</span> : null}
                          {side ? <span>{side} v {side}</span> : null}
                          {!modeF && <span>{m.mode === 'mini' ? modeNameOf(m) : QUEUE_LABEL[queueOf(m)]}</span>}
                          {m.best !== undefined ? <span className="mp-best">{fmtRunTime(m.best)}</span> : <span>{t('game.pick.plays', { n: m.plays ?? 0 })}</span>}
                        </span>
                      </span>
                    </button>
                    <span className="mb-badges">
                      {multi && <span className={`mb-tick${n ? ' on' : ''}`} aria-hidden="true">{n || ''}</span>}
                      {on && <span className="pill gold">{t('game.pick.now')}</span>}
                      <VisibilityBadge v={m.visibility} />
                    </span>
                    {!suggest && <span className="mb-suggest"><SuggestButton mapId={m.id} chip onError={setErr} /></span>}
                    <span className="map-card-fav mb-fav">
                      <FavButton mapId={m.id} favs={m.favs ?? 0} myFav={!!m.myFav} inGame onError={setErr} onChange={(f) => setMaps((ms) => ms.map((x) => (x.id === m.id ? { ...x, ...f } : x)))} />
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          {!loading && !!shown.length && <Pager info={info} onPage={(n) => { setPage(n); body.current?.scrollTo({ top: 0 }); }} label="Map pages" className="tight" testId="mb-pager" />}
        </div>
        {multi && (
          <div className="mb-foot">
            <span className="mb-foot-count"><b>{sel.length}</b> picked{sel.length > 1 ? ', one per game' : ''}</span>
            {saved && <span className="muted small">{saved}</span>}
            <span className="mb-foot-act">
              {!!sel.length && <button type="button" className="btn sm ghost" onClick={() => { setSel([]); setSaved(''); setSaveName(null); }}>Clear</button>}
              {signedIn && (saveName === null ? (
                <button type="button" className="btn sm" disabled={!sel.length} onClick={() => { setSaveName(''); setSaved(''); }}>Save as list</button>
              ) : (
                <form className="mb-save" onSubmit={saveList}>
                  <input autoFocus value={saveName} maxLength={40} placeholder="List name" aria-label="List name" onChange={(e) => setSaveName(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setSaveName(null); }} />
                  <button className="btn sm" disabled={!saveName.trim()}>Save</button>
                </form>
              ))}
              <button type="button" className="btn sm primary" disabled={!sel.length} onClick={() => onPool?.(sel)}>{sel.length ? `Play these ${sel.length}` : 'Play these'}</button>
            </span>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
