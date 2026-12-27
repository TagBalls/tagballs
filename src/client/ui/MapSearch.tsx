/* A searchable map picker: type to filter by name, author or what's on the map ("bomb", "ice", "portals"), arrows and
 Enter to choose, Esc to close. Each row shows a small picture and the map's features. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { MapDef } from '../../shared/map';
import { mapInfo } from '../lib/mapInfo';
import { MapPreview } from './MapPreview';

export interface MapOption {
  id: string;
  name: string;
  def?: MapDef;
  /* a short tag, like "Imported" or "by Fap" */
  tag?: string;
}

export function MapSearch({ value, options, onPick, anyLabel, disabled, placeholder = 'Search maps' }: {
  value: string;
  options: MapOption[];
  onPick: (id: string) => void;
  /* when set, the list starts with an "any map" choice (id '') */
  anyLabel?: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const current = options.find((o) => o.id === value);

  /* searchable text per map: name, tag, author, features */
  const indexed = useMemo(
    () => options.map((o) => ({ o, text: [o.name, o.tag, o.def?.author, ...(o.def ? mapInfo(o.def).features : [])].filter(Boolean).join(' ').toLowerCase() })),
    [options],
  );
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = indexed.filter(({ text }) => words.every((w) => text.includes(w))).map(({ o }) => o);
    /* names that start with what you typed come first */
    if (words.length) hits.sort((a, b) => Number(!a.name.toLowerCase().startsWith(words[0])) - Number(!b.name.toLowerCase().startsWith(words[0])));
    return [...(anyLabel && !q ? [{ id: '', name: anyLabel } as MapOption] : []), ...hits];
  }, [indexed, q, anyLabel]);

  /* the first row is highlighted again with every change to the search, in the same update: an effect ran after the
     next key on a busy page, so Enter read the row the pointer had been on and picked nothing */
  const search = (v: string) => {
    setQ(v);
    setHi(0);
  };
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);

  /* The list lives at the top of the page, pinned to the box, so nothing else on the page can cover or clip it.
     It opens downward, or upward when there's more room above, and never runs off the screen. */
  const [place, setPlace] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
      const down = below >= 260 || below >= above;
      setPlace({
        position: 'fixed', left: r.left, width: r.width, right: 'auto', zIndex: 1000,
        ...(down ? { top: r.bottom + 6, bottom: 'auto', maxHeight: Math.min(380, below) } : { bottom: window.innerHeight - r.top + 6, top: 'auto', maxHeight: Math.min(380, above) }),
      });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [hi]);

  const pick = (id: string) => {
    onPick(id);
    setOpen(false);
    search('');
  };

  return (
    <div className={`map-search${open ? ' open' : ''}`} ref={box}>
      <input
        aria-label={placeholder || 'Map'}
        value={open ? q : current?.name ?? anyLabel ?? ''}
        placeholder={open ? placeholder : current?.name ?? anyLabel ?? placeholder}
        disabled={disabled}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          search(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          /* keep game keys away from the game while typing here */
          e.stopPropagation();
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(shown.length - 1, h + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
          else if (e.key === 'Enter') { e.preventDefault(); const o = shown[Math.min(hi, shown.length - 1)]; if (o) pick(o.id); }
          else if (e.key === 'Escape') { setOpen(false); search(''); (e.target as HTMLInputElement).blur(); }
        }}
        aria-expanded={open}
        role="combobox"
      />
      {open && place && createPortal(
        <ul className="map-search-list" ref={list} role="listbox" style={place}>
          {shown.length === 0 && <li className="map-search-empty">No maps match.</li>}
          {shown.map((o, i) => {
            const info = o.def ? mapInfo(o.def) : null;
            return (
              <li
                key={o.id || 'any'}
                data-i={i}
                role="option"
                aria-selected={o.id === value}
                className={`${i === hi ? 'hi' : ''}${o.id === value ? ' on' : ''}`}
                onPointerEnter={() => setHi(i)}
                onPointerDown={(e) => {
                  e.preventDefault();
                  pick(o.id);
                }}
              >
                <span className="map-search-art">{o.def ? <MapPreview def={o.def} maxW={64} maxH={34} /> : null}</span>
                <span className="map-search-text">
                  <b>{o.name}</b>
                  <span>{[o.tag, info && `${info.size} · ${info.features.slice(0, 3).join(' · ')}`].filter(Boolean).join(' · ')}</span>
                </span>
              </li>
            );
          })}
        </ul>,
        document.body,
      )}
    </div>
  );
}
