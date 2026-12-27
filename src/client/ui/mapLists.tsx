/* Favorites and map lists: the heart on maps, and the "Add to list" menu. Accounts only; signed out, outside a game a
 click goes to sign in, and in a game the heart only shows the count (nobody leaves a game by accident). */
/* (its rules from styles.css: first-load CSS split) */
import './mapLists.styles.css';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { api, favMap, type ListSummary } from '../lib/api';
import { navigate } from '../lib/router';
import { Link } from './bits';
import { useMe } from '../lib/me';
import { IconCheck, IconHeart, IconList, IconPlus } from './icons';
import { PER } from '../../shared/paging';
import { Pager, usePaged } from './pager';

export function FavButton({ mapId, favs, myFav, onChange, inGame, count = true, onError }: {
  mapId: string;
  favs: number;
  myFav: boolean;
  onChange: (r: { favs: number; myFav: boolean }) => void;
  inGame?: boolean;
  count?: boolean;
  onError?: (msg: string) => void;
}) {
  const me = useMe();
  const [busy, setBusy] = useState(false);
  const click = async () => {
    if (!me) return inGame ? undefined : navigate('/account');
    const before = { favs, myFav };
    const on = !myFav;
    onChange({ favs: Math.max(0, favs + (on ? 1 : -1)), myFav: on });
    setBusy(true);
    try {
      onChange(await favMap(mapId, on));
    } catch (e) {
      onChange(before);
      onError?.((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const locked = !me && inGame;
  return (
    <button
      type="button"
      className={`fav-btn${myFav ? ' on' : ''}${locked ? ' locked' : ''}`}
      aria-pressed={myFav}
      aria-label={`${myFav ? 'Unfavorite' : 'Favorite'}${count ? `: ${favs}` : ''}`}
      title={!me ? 'Sign in to save favorites' : myFav ? 'Favorited' : 'Favorite'}
      disabled={busy || locked}
      onClick={() => void click()}
    >
      <IconHeart size={15} filled={myFav} />
      {count && <span>{favs}</span>}
    </button>
  );
}

/* A menu pinned to a button, drawn at the top of the page so cards and panels can't clip it. */
function usePlace(open: boolean, anchor: React.RefObject<HTMLElement>, width = 280) {
  const [place, setPlace] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(width, window.innerWidth - 24);
      const left = Math.max(12, Math.min(r.right - w, window.innerWidth - w - 12));
      const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
      const down = below >= 240 || below >= above;
      setPlace({
        position: 'fixed', left, width: w, zIndex: 1000,
        ...(down ? { top: r.bottom + 6, maxHeight: Math.min(380, below) } : { bottom: window.innerHeight - r.top + 6, maxHeight: Math.min(380, above) }),
      });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, width]);
  return place;
}

/* "Add to list": your lists with a check for this map, and a new list made with it in. */
/* inGame (the end screen): signed out it only says to sign in, nobody leaves the game. icon: a small icon that sits
   inside another button (the next-map vote's cards), so it's a span, its clicks stay its own, and signed out it's gone. */
export function AddToList({ mapId, small = true, inGame, icon }: { mapId: string; small?: boolean; inGame?: boolean; icon?: boolean }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const btn = useRef<HTMLButtonElement & HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const place = usePlace(open, btn);
  useEffect(() => {
    if (!open) return;
    setErr('');
    api<{ lists: ListSummary[] }>(`/lists?map=${encodeURIComponent(mapId)}`).then((r) => setLists(r.lists)).catch((e) => setErr(e.message));
    const close = (e: PointerEvent) => !btn.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open, mapId]);
  const toggle = async (l: ListSummary) => {
    setBusy(l.id);
    setErr('');
    try {
      const r = await api<{ list: ListSummary }>(`/lists/${l.id}/maps`, { method: 'POST', body: { mapId, on: !l.has } });
      setLists((ls) => ls && ls.map((x) => (x.id === l.id ? r.list : x)));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy('new');
    setErr('');
    try {
      const r = await api<{ list: ListSummary }>('/lists', { method: 'POST', body: { name, maps: [mapId] } });
      setLists((ls) => [{ ...r.list, has: true }, ...(ls ?? [])]);
      setName('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  /* long list menus a page at a time (no page in the URL: it's a popover) */
  const paged = usePaged(lists, PER.popover, { param: false, reset: String(open) });
  if (icon && !me) return null;
  return (
    <>
      {icon ? (
        <span
          ref={btn}
          role="button"
          tabIndex={0}
          className={`add-list-icon${open ? ' on' : ''}`}
          aria-expanded={open}
          aria-label="Add to list"
          title="Add to list"
          onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); } }}
        >
          <IconList size={13} />
        </span>
      ) : !me && inGame ? (
        <button type="button" className={`btn ghost ${small ? 'sm ' : ''}add-list-btn locked`} disabled title="Sign in to save maps">
          <IconList size={15} />
          <span className="add-list-label">Sign in to save maps</span>
        </button>
      ) : (
      <button
        ref={btn}
        type="button"
        className={`btn ${small ? 'sm ' : ''}add-list-btn${open ? ' on' : ''}`}
        aria-expanded={open}
        title={me ? 'Add to list' : 'Sign in to make lists'}
        onClick={() => (me ? setOpen((o) => !o) : navigate('/account'))}
      >
        <IconList size={15} />
        <span className="add-list-label">Add to list</span>
      </button>
      )}
      {open && place && createPortal(
        /* (its clicks and keys stay here: React passes a portal's events up to the button it came from) */
        <div className="list-menu" ref={menu} style={place} role="dialog" aria-label="Add to list" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <div className="list-menu-head">
            <b>Add to list</b>
            <Link to="/lists" className="small">Your lists</Link>
          </div>
          <div className="list-menu-rows">
            {lists === null && !err && <span className="muted small list-menu-empty">Loading…</span>}
            {lists?.length === 0 && <span className="muted small list-menu-empty">No lists yet.</span>}
            {paged.shown.map((l) => (
              <label key={l.id} className="list-menu-row">
                <input type="checkbox" checked={!!l.has} disabled={busy === l.id} onChange={() => void toggle(l)} />
                <span className="list-menu-name">{l.name}</span>
                <span className="muted small">{l.count}</span>
              </label>
            ))}
          </div>
          <Pager info={paged.info} onPage={paged.setPage} label="List pages" className="tight" />
          <form className="list-menu-new" onSubmit={create}>
            <input value={name} maxLength={40} placeholder="New list" aria-label="New list name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            <button className="btn sm" disabled={!name.trim() || busy === 'new'} aria-label="Make list"><IconPlus size={15} /></button>
          </form>
          {err && <span className="err small">{err}</span>}
        </div>,
        document.body,
      )}
    </>
  );
}

/* "Add to list" for several maps at once (the Maps page's select mode): each goes on the end of a list you pick, or
   starts a new list in the order ticked. */
export function AddManyToList({ mapIds, label = 'Add to list' }: { mapIds: string[]; label?: string }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState<Record<string, true>>({});
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const place = usePlace(open, btn);
  useEffect(() => {
    if (!open) return;
    setErr('');
    setDone({});
    api<{ lists: ListSummary[] }>('/lists').then((r) => setLists(r.lists)).catch((e) => setErr(e.message));
    const close = (e: PointerEvent) => !btn.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const add = async (l: ListSummary) => {
    setBusy(l.id);
    setErr('');
    try {
      /* all or none, on the end, never twice (server/lists.ts) */
      const r = await api<{ list: ListSummary }>(`/lists/${l.id}/maps`, { method: 'POST', body: { mapIds, on: true } });
      setLists((ls) => ls && ls.map((x) => (x.id === l.id ? r.list : x)));
      setDone((d) => ({ ...d, [l.id]: true }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy('new');
    setErr('');
    try {
      const r = await api<{ list: ListSummary }>('/lists', { method: 'POST', body: { name, maps: mapIds } });
      setLists((ls) => [r.list, ...(ls ?? [])]);
      setDone((d) => ({ ...d, [r.list.id]: true }));
      setName('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  /* long list menus a page at a time (no page in the URL: it's a popover) */
  const paged = usePaged(lists, PER.popover, { param: false, reset: String(open) });
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`btn sm add-list-btn${open ? ' on' : ''}`}
        aria-expanded={open}
        disabled={!mapIds.length}
        title={me ? 'Add to list' : 'Sign in to make lists'}
        onClick={() => (me ? setOpen((o) => !o) : navigate('/account'))}
      >
        <IconList size={15} />
        {label}
      </button>
      {open && place && createPortal(
        <div className="list-menu" ref={menu} style={place} role="dialog" aria-label="Add to list">
          <div className="list-menu-head">
            <b>Add {mapIds.length} to a list</b>
            <Link to="/lists" className="small">Your lists</Link>
          </div>
          <div className="list-menu-rows">
            {lists === null && !err && <span className="muted small list-menu-empty">Loading…</span>}
            {lists?.length === 0 && <span className="muted small list-menu-empty">No lists yet.</span>}
            {paged.shown.map((l) => (
              <button key={l.id} type="button" className="list-menu-row list-menu-btn" disabled={!!busy} onClick={() => void add(l)}>
                <span className="list-menu-name">{l.name}</span>
                {done[l.id] ? <span className="list-menu-done"><IconCheck size={15} />Added</span> : <span className="muted small">{l.count}</span>}
              </button>
            ))}
          </div>
          <Pager info={paged.info} onPage={paged.setPage} label="List pages" className="tight" />
          <form className="list-menu-new" onSubmit={create}>
            <input value={name} maxLength={40} placeholder="New list" aria-label="New list name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            <button className="btn sm" disabled={!name.trim() || busy === 'new'} aria-label="Make list"><IconPlus size={15} /></button>
          </form>
          {err && <span className="err small">{err}</span>}
        </div>,
        document.body,
      )}
    </>
  );
}
