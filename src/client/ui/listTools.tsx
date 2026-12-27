import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { MODE_LABEL } from '../../shared/map';
import { api, type ListSummary, type MapEntry } from '../lib/api';
import { IconCheck, IconPlus, IconSearch } from './icons';
import { MapPreview } from './MapPreview';

export type SendMode = 'move' | 'copy';
/* an existing list (id), or a new one made with the maps in it */
interface SendTo { id?: string; name: string }

/* six dots: the drag handle on a list row */
export const IconGrip = ({ size = 16 }: { size?: number }) => (
  <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    {[8, 16].flatMap((x) => [6, 12, 18].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r={1.7} />))}
  </svg>
);

const msg = (e: unknown) => (e as Error).message || 'Something went wrong.';

/* Puts maps on another list, and for a move takes them off this one. Returns the other list and, for a move, the ids
   left here. Errors say which half happened. */
async function sendMaps(mode: SendMode, fromId: string, ids: string[], to: SendTo): Promise<{ to: ListSummary; left?: string[] }> {
  let dest: ListSummary;
  try {
    dest = to.id
      ? (await api<{ list: ListSummary }>(`/lists/${to.id}/maps`, { method: 'POST', body: { mapIds: ids, on: true } })).list
      : (await api<{ list: ListSummary }>('/lists', { method: 'POST', body: { name: to.name, maps: ids } })).list;
  } catch (e) {
    throw new Error(`${mode === 'move' ? 'Not moved' : 'Not copied'}. ${msg(e)}`);
  }
  if (mode === 'copy') return { to: dest };
  try {
    const r = await api<{ ids: string[] }>(`/lists/${fromId}/maps`, { method: 'POST', body: { mapIds: ids, on: false } });
    return { to: dest, left: r.ids };
  } catch (e) {
    throw new Error(`Added to ${dest.name}, but still here. ${msg(e)}`);
  }
}

/* every listed map (built-in, imported and published), once per visit */
let allMaps: Promise<MapEntry[]> | null = null;
const loadMaps = () =>
  (allMaps ??= api<{ maps: MapEntry[] }>('/maps').then((r) => r.maps).catch((e) => {
    allMaps = null;
    throw e;
  }));

const modeOf = (m: MapEntry) => (m.gravity ? 'Gravity' : MODE_LABEL[m.mode] ?? 'Capture the flag');

/* "Add maps": search by name or author, click a result (or Enter) to add it at the end. Stays open to add more. */
export function AddMaps({ have, onAdd }: { have: Set<string>; onAdd: (m: MapEntry) => Promise<void> }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [maps, setMaps] = useState<MapEntry[] | null>(null);
  const [err, setErr] = useState('');
  const [hi, setHi] = useState(0);
  const [adding, setAdding] = useState<Set<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const start = () => {
    setOpen(true);
    if (!maps) loadMaps().then(setMaps).catch((e) => setErr(msg(e)));
  };
  const indexed = useMemo(() => (maps ?? []).map((m) => ({ m, name: m.name.toLowerCase(), text: `${m.name} ${m.author ?? ''}`.toLowerCase() })), [maps]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const rank = (x: (typeof indexed)[number]) => (x.name.startsWith(words[0]) ? 0 : x.name.includes(words[0]) ? 1 : 2);
    return indexed.filter((x) => words.every((w) => x.text.includes(w))).sort((a, b) => rank(a) - rank(b)).slice(0, 8).map((x) => x.m);
  }, [indexed, q]);
  useEffect(() => setHi(0), [q]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  const add = async (m: MapEntry) => {
    if (have.has(m.id) || adding.has(m.id)) return;
    setErr('');
    setAdding((s) => new Set(s).add(m.id));
    try {
      await onAdd(m);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setAdding((s) => {
        const n = new Set(s);
        n.delete(m.id);
        return n;
      });
      input.current?.focus();
    }
  };
  const showList = open && q.trim() !== '';
  return (
    <div className={`lt-add${showList ? ' open' : ''}`} ref={box}>
      <span className="lt-add-field">
        <IconSearch size={17} />
        <input
          ref={input}
          type="search"
          value={q}
          placeholder="Add maps"
          aria-label="Add maps"
          role="combobox"
          aria-expanded={showList}
          onFocus={start}
          onChange={(e) => {
            setQ(e.target.value);
            start();
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(shown.length - 1, h + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); if (shown[hi]) void add(shown[hi]); }
            else if (e.key === 'Escape') { setOpen(false); setQ(''); }
          }}
        />
      </span>
      {showList && (
        <ul className="lt-add-list" role="listbox" aria-label="Maps">
          {maps === null && !err && <li className="lt-add-empty">Loading…</li>}
          {maps && shown.length === 0 && <li className="lt-add-empty">No maps match.</li>}
          {shown.map((m, i) => {
            const isIn = have.has(m.id), busy = adding.has(m.id);
            return (
              <li
                key={m.id}
                role="option"
                aria-selected={i === hi}
                aria-disabled={isIn}
                className={`${i === hi ? 'hi' : ''}${isIn ? ' in' : ''}`}
                onPointerEnter={() => setHi(i)}
                onPointerDown={(e) => {
                  e.preventDefault();
                  void add(m);
                }}
              >
                <span className="lt-add-art"><MapPreview def={m} maxW={64} maxH={34} /></span>
                <span className="lt-add-text">
                  <b>{m.name}</b>
                  <span>{modeOf(m)} · by {m.author}</span>
                </span>
                <span className="lt-add-state">
                  {isIn ? <><IconCheck size={15} />Added</> : busy ? 'Adding…' : <><IconPlus size={15} />Add</>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {err && <span className="err small">{err}</span>}
    </div>
  );
}

/* A menu pinned to its button, drawn at the top of the page so rows and panels can't clip it. */
function useMenu(open: boolean, close: () => void, anchor: React.RefObject<HTMLElement>, menu: React.RefObject<HTMLElement>, width = 280) {
  const [place, setPlace] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open) return setPlace(null);
    const update = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(width, window.innerWidth - 24);
      const left = Math.max(12, Math.min(r.right - w, window.innerWidth - w - 12));
      const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
      const down = below >= 260 || below >= above;
      setPlace({
        position: 'fixed', left, width: w, zIndex: 1000,
        ...(down ? { top: r.bottom + 6, maxHeight: Math.min(400, below) } : { bottom: window.innerHeight - r.top + 6, maxHeight: Math.min(400, above) }),
      });
    };
    update();
    const out = (e: PointerEvent) => !anchor.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node) && close();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    window.addEventListener('pointerdown', out);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('pointerdown', out);
      window.removeEventListener('keydown', esc);
    };
  }, [open, width]);
  return place;
}

/* "Move to…" / "Copy to…": your other lists plus a new one. Without `mode` it asks which first (the menu on a row). */
export function SendMenu({ fromId, mapIds, mode: fixed, label, title, className = 'btn sm', disabled, onSent }: {
  fromId: string;
  mapIds: string[];
  mode?: SendMode;
  label: React.ReactNode;
  title?: string;
  className?: string;
  disabled?: boolean;
  onSent: (mode: SendMode, r: { to: ListSummary; left?: string[] }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<SendMode | null>(fixed ?? null);
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const [making, setMaking] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const place = useMenu(open, () => setOpen(false), btn, menu);
  const one = mapIds.length === 1 ? mapIds[0] : null;
  useEffect(() => {
    if (!open) return;
    setMode(fixed ?? null);
    setMaking(false);
    setName('');
    setErr('');
    setLists(null);
    api<{ lists: ListSummary[] }>(`/lists${one ? `?map=${encodeURIComponent(one)}` : ''}`)
      .then((r) => setLists(r.lists.filter((l) => l.id !== fromId)))
      .catch((e) => setErr(msg(e)));
  }, [open]);
  const send = async (to: SendTo) => {
    if (!mode) return;
    setBusy(to.id ?? 'new');
    setErr('');
    try {
      const r = await sendMaps(mode, fromId, mapIds, to);
      setOpen(false);
      onSent(mode, r);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy('');
    }
  };
  const verb = mode === 'move' ? 'Move to' : 'Copy to';
  return (
    <>
      <button ref={btn} type="button" className={`${className}${open ? ' on' : ''}`} aria-expanded={open} aria-label={title} title={title} disabled={disabled || !mapIds.length} onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      {open && place && createPortal(
        <div className="list-menu lt-menu" ref={menu} style={place} role="dialog" aria-label={mode ? verb : 'Move or copy'}>
          {!mode ? (
            <div className="lt-menu-rows">
              <button type="button" className="lt-menu-row" onClick={() => setMode('move')}><span className="list-menu-name">Move to…</span></button>
              <button type="button" className="lt-menu-row" onClick={() => setMode('copy')}><span className="list-menu-name">Copy to…</span></button>
            </div>
          ) : (
            <>
              <div className="list-menu-head">
                <b>{verb}</b>
                {!fixed && <button type="button" className="lt-menu-back small" onClick={() => setMode(null)}>Back</button>}
              </div>
              <div className="lt-menu-rows">
                {lists === null && !err && <span className="muted small list-menu-empty">Loading…</span>}
                {lists?.length === 0 && <span className="muted small list-menu-empty">No other lists.</span>}
                {lists?.map((l) => {
                  const has = !!l.has;
                  return (
                    <button key={l.id} type="button" className="lt-menu-row" disabled={!!busy || (has && mode === 'copy')} onClick={() => void send({ id: l.id, name: l.name })}>
                      <span className="list-menu-name">{l.name}</span>
                      <span className="muted small">{busy === l.id ? '…' : has ? <span className="lt-has"><IconCheck size={13} />In it</span> : l.count}</span>
                    </button>
                  );
                })}
              </div>
              {making ? (
                <form
                  className="list-menu-new"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (name.trim()) void send({ name });
                  }}
                >
                  <input autoFocus value={name} maxLength={40} placeholder="New list" aria-label="New list name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
                  <button className="btn sm" disabled={!name.trim() || !!busy} aria-label="Make list"><IconPlus size={15} /></button>
                </form>
              ) : (
                <button type="button" className="lt-menu-row lt-menu-new" disabled={!!busy} onClick={() => setMaking(true)}>
                  <IconPlus size={15} /><span className="list-menu-name">New list…</span>
                </button>
              )}
            </>
          )}
          {err && <span className="err small">{err}</span>}
        </div>,
        document.body,
      )}
    </>
  );
}
