import { useEffect, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { DRAFT_QUALITY, mapQuality, QUALITY_PARTS, qualityFacts, qualityTip, type MapQuality } from '../../shared/mapQuality';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { IconBrush, IconClock, IconTrash } from './icons';
import { sizeText } from '../lib/sizeText';
import { MapPreview } from './MapPreview';
import { Pager, usePaged } from './pager';
import { PER } from '../../shared/paging';
import './mapVersions.css';

const PART_LABEL: Record<string, string> = Object.fromEntries(QUALITY_PARTS.map((p) => [p.key, p.label]));
const PART_MAX: Record<string, number> = Object.fromEntries(QUALITY_PARTS.map((p) => [p.key, p.max]));

/* the plain badge's hover text: each part's points, then the tip */
function badgeTitle(q: MapQuality, mode?: MapDef['mode']) {
  const tip = qualityTip(q, mode);
  return [...Object.entries(q.parts).map(([k, v]) => `${PART_LABEL[k]} ${Math.round(v)}/${PART_MAX[k]}`), ...(tip ? [tip.tip] : [])].join('\n');
}

/* `detail`: hovering, focusing or tapping it shows the breakdown and a tip (the editor). `quality`: a score already
   worked out (the editor scores as you edit, uncached). `onMore`: a "How it's scored" link (the editor's Check tab).
   `onBots`: a "Test with bots" button (the editor's bot playtest). */
export function QualityBadge({ def, score, detail, quality, onMore, onBots }: { def?: Pick<MapDef, 'tiles' | 'mode' | 'spawnZones' | 'gravity'>; score?: number; detail?: boolean; quality?: MapQuality; onMore?: () => void; onBots?: () => void }) {
  /* a list's badge with the server's score: the parts (only its hover text) are worked out after the page shows */
  const later = score != null && !detail && !quality && !!def;
  const q = quality ?? (def && !later ? mapQuality(def) : null);
  const s = score ?? q?.score ?? 0;
  const draft = s < DRAFT_QUALITY;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!later || !def) return;
    const run = () => tipRef.current && (tipRef.current.title = badgeTitle(mapQuality(def), def.mode));
    if (typeof requestIdleCallback !== 'function') {
      const t = setTimeout(run, 50);
      return () => clearTimeout(t);
    }
    const id = requestIdleCallback(run, { timeout: 1500 });
    return () => cancelIdleCallback(id);
  }, [later, def]);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', off);
    return () => window.removeEventListener('pointerdown', off);
  }, [open]);
  /* a link in the popover: close it (focus inside would keep it shown) and go */
  const go = (f: () => void) => {
    setOpen(false);
    (document.activeElement as HTMLElement | null)?.blur();
    f();
  };
  const cls = `pill mq-badge${draft ? ' draft' : s >= 80 ? ' high' : ''}`;
  if (!detail || !q) return <span className={cls} ref={tipRef} title={q ? badgeTitle(q, def?.mode) : undefined}>{draft ? 'Draft quality' : `Quality ${s}`}</span>;
  return (
    <span className={`mq-wrap${open ? ' open' : ''}`} ref={ref}>
      <button type="button" className={cls} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="quality-badge" data-tip={`Quality: a 0 to 100 score from the map itself: size, wall shape, pieces, variety, flags and symmetry. Under ${DRAFT_QUALITY} is draft quality.`}>
        <span className="mq-word">{draft ? 'Draft quality' : 'Quality'} </span>{s}
      </button>
      <span className="mq-pop" role="tooltip" data-testid="quality-pop">
        <QualityBreakdown q={q} mode={def?.mode} />
        {(onMore || onBots) && (
          <span className="mq-links">
            {onMore && <button type="button" className="mq-more" onClick={() => go(onMore)}>How it’s scored</button>}
            {onBots && <button type="button" className="btn sm mq-bots" onClick={() => go(onBots)}>Test with bots</button>}
          </span>
        )}
      </span>
    </span>
  );
}

/* The score's parts as bars and a tip for the weakest one (the badge's popover and the editor's Check tab). Hovering a
   part says what it measures, your map's number and what full marks needs. */
export function QualityBreakdown({ q, mode }: { q: MapQuality; mode?: MapDef['mode'] }) {
  const tip = qualityTip(q, mode);
  return (
    <span className="mq-break">
      <span className="mq-break-head">
        <b>Quality {q.score}</b>
        <span className="muted small">{q.draft ? `Under ${DRAFT_QUALITY}: left out of Hot and Top` : 'out of 100'}</span>
      </span>
      {QUALITY_PARTS.map((p) => {
        const v = q.parts[p.key];
        const f = qualityFacts(q, p.key, mode);
        return (
          <span key={p.key} className={`mq-part${tip?.key === p.key ? ' weak' : ''}`} data-part={p.key} data-qtip={`${p.what} Yours: ${f.now}. ${f.full}.`}>
            <span className="mq-row">
              <span>{p.label}</span>
              <i><em style={{ width: `${Math.round((v / p.max) * 100)}%` }} /></i>
              <span className="mq-num">{Math.round(v)}/{p.max}</span>
            </span>
          </span>
        );
      })}
      {tip && <span className="mq-tip">{tip.tip}</span>}
    </span>
  );
}

interface Version { id: number; at: number; by: string; note: string; restored: number | null; restoredAt: number | null; current: boolean; pinned?: boolean; size?: number }

const when = (t: number) => (t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Before versions');
/* versions a page (up to 50 are kept): a short page, kept out of the address (the map page and the editor both show it) */
const VERSIONS_PER = PER.popover;

/* `onLoad` (the editor): each version gets "Load" (into the editor, as an edit you can undo) instead of "Open in
   editor", and the list is narrow. Restore makes that version live again, saved as the newest. Delete removes one
   for good (every version counts in the maker's room for maps, server/mapRoom.ts); never the current one or the one
   public games play. */
/* hideEmpty: nothing at all while there are no versions (the map's page) */
export function MapVersions({ def, onRestored, onLoad, hideEmpty }: { def: MapDef; onRestored: (map: MapDef) => void; onLoad?: (map: MapDef) => void; hideEmpty?: boolean }) {
  const me = useMe();
  const mine = !!me && (me.admin || (def.id.startsWith('u-') && me.name === def.author));
  const [list, setList] = useState<Version[] | null>(null);
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState('');
  const load = () =>
    api<{ versions: Version[] }>(`/maps/${encodeURIComponent(def.id)}/versions`)
      .then((r) => setList(r.versions))
      .catch(() => setList(null));
  useEffect(() => {
    if (mine) void load();
  }, [def.id, mine]);
  const paged = usePaged(list, VERSIONS_PER, { param: false, reset: def.id });
  if (!mine || !list || (hideEmpty && !list.length)) return null;
  const restore = async (v: Version) => {
    setBusy(v.id);
    setErr('');
    try {
      const r = await api<{ map: MapDef }>(`/maps/${encodeURIComponent(def.id)}/versions/${v.id}/restore`, { method: 'POST' });
      onRestored(r.map);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(0);
  };
  const remove = async (v: Version) => {
    setBusy(v.id);
    setErr('');
    try {
      await api(`/maps/${encodeURIComponent(def.id)}/versions/${v.id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(0);
  };
  const loadOne = async (v: Version) => {
    setBusy(-v.id);
    setErr('');
    try {
      onLoad!((await api<{ map: MapDef }>(`/maps/${encodeURIComponent(def.id)}/versions/${v.id}`)).map);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(0);
  };
  const edit = (v: Version) => navigate(me?.admin ? `/editor?admin=${encodeURIComponent(def.id)}&version=${v.id}` : `/editor?map=${encodeURIComponent(def.id)}&version=${v.id}`);
  const shown = paged.shown;
  return (
    <section className={onLoad ? 'mv-panel mv-side' : 'panel mv-panel'} data-testid="map-versions">
      {onLoad ? <h3>Versions{list.length > 0 && <span className="muted"> {list.length}</span>}</h3> : <h2>Versions{list.length > 0 && <span className="muted"> {list.length}</span>}</h2>}
      {list.length === 0 ? (
        <p className="muted small">{onLoad ? 'Each publish and update is kept here.' : 'No saved versions yet.'}</p>
      ) : (
        <ul className="mv-list">
          {shown.map((v) => (
            <li key={v.id} className={v.current ? 'current' : ''}>
              <VersionThumb mapId={def.id} id={v.id} />
              <div className="mv-text">
                <div className="mv-head">
                  <b>{when(v.at)}</b>
                  {v.current && <span className="pill green">Current</span>}
                  {v.pinned && <span className="pill blue" title="Public games play this version">In rotation</span>}
                </div>
                <span className="muted small">
                  {v.by || 'Unknown'}
                  {v.restored ? ` · Restored from ${v.restoredAt ? when(v.restoredAt) : 'an older version'}` : ''}
                  {v.size ? ` · ${sizeText(v.size)}` : ''}
                </span>
                {v.note && <span className="mv-note">{v.note}</span>}
              </div>
              <div className="mv-actions">
                {!v.current && <button className="btn sm" disabled={!!busy} onClick={() => void restore(v)}><IconClock size={14} />{busy === v.id ? 'Restoring' : 'Restore'}</button>}
                {onLoad ? (
                  <button className="btn sm ghost" disabled={!!busy} onClick={() => void loadOne(v)}><IconBrush size={14} />{busy === -v.id ? 'Loading' : 'Load'}</button>
                ) : (
                  <button className="btn sm ghost" onClick={() => edit(v)}><IconBrush size={14} />Open in editor</button>
                )}
                {!v.current && !v.pinned && <button className="btn sm ghost" disabled={!!busy} onClick={() => void remove(v)} aria-label="Delete version" data-testid="mv-delete" data-tip="Delete this version for good, to make room"><IconTrash size={14} /></button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager info={paged.info} onPage={paged.setPage} label="Version pages" className="tight" testId="versions-pager" />
      {err && <p className="err small">{err}</p>}
    </section>
  );
}

/* the version's map, small; fetched when its row shows */
const thumbs = new Map<string, Promise<MapDef>>();
function VersionThumb({ mapId, id }: { mapId: string; id: number }) {
  const [def, setDef] = useState<MapDef | null>(null);
  useEffect(() => {
    let live = true;
    const key = `${mapId}:${id}`;
    if (!thumbs.has(key)) thumbs.set(key, api<{ map: MapDef }>(`/maps/${encodeURIComponent(mapId)}/versions/${id}`).then((r) => r.map));
    thumbs.get(key)!.then((d) => live && setDef(d)).catch(() => thumbs.delete(key));
    return () => {
      live = false;
    };
  }, [mapId, id]);
  return <div className="mv-thumb">{def ? <MapPreview def={def} maxW={96} maxH={52} /> : null}</div>;
}
