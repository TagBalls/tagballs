/* (its rules from styles.css: first-load CSS split) */
import './Lists.styles.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MODE_LABEL } from '../../shared/map';
import { api, createPrivateGame, shownName, type ListSummary, type MapEntry, type MapList } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { Link } from '../ui/bits';
import { IconCopy, IconList, IconLock, IconPlay, IconPlus, IconTrash, IconX } from '../ui/icons';
import { MapPreview } from '../ui/MapPreview';
import { makerLine } from '../lib/mapInfo';
import { AddManyToList, FavButton } from '../ui/mapLists';
import { ListDetails, StarButton } from '../ui/listBrowse';
import { tagLabel } from '../../shared/mapTags';
import { agoText } from '../../shared/social';
import { AddMaps, IconGrip, SendMenu, type SendMode } from '../ui/listTools';
import { Pager, usePaged } from '../ui/pager';

/* lists and maps a page (ui/pager.tsx) */
const LISTS_PER = 24;
const LIST_MAPS_PER = 40;

/* drag to reorder only with a mouse or trackpad; touch keeps the arrows */
const finePointer = () => typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
import { VisibilityBadge } from '../ui/visibility';
import { confirmUi } from '../ui/confirmUi';

/* A list as a card: its first map's picture, name, count and whether it's public. Profiles use it too. */
export function ListCard({ l }: { l: ListSummary }) {
  return (
    <Link to={`/lists/${l.id}`} className="panel list-card">
      <span className="list-card-art">{l.cover ? <MapPreview def={l.cover} maxW={220} maxH={96} /> : <IconList size={26} />}</span>
      <span className="list-card-text">
        <b>{l.name}</b>
        <span className="muted small list-card-meta">
          {l.count} {l.count === 1 ? 'map' : 'maps'}
          {l.starred && l.owner && <> · by {shownName(l.owner)}</>}
          {!l.public && <span className="list-card-private"><IconLock size={12} />Private</span>}
        </span>
      </span>
    </Link>
  );
}

export default function Lists() {
  const me = useMe();
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const paged = usePaged(lists, LISTS_PER);
  useEffect(() => {
    if (me) api<{ lists: ListSummary[] }>('/lists?covers=1').then((r) => setLists(r.lists)).catch((e) => setErr(e.message));
  }, [me?.id]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const r = await api<{ list: ListSummary }>('/lists', { method: 'POST', body: { name } });
      navigate(`/lists/${r.list.id}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (me === undefined) return <div className="page"><div className="skel" style={{ height: 200 }} /></div>;
  if (!me) {
    return (
      <div className="page narrow center-page">
        <div className="panel empty" style={{ width: '100%', maxWidth: 460 }}>
          <span className="empty-ico"><IconList size={26} /></span>
          <h3>Map lists</h3>
          <p>Sign in to make lists of maps.</p>
          <Link to="/account" className="btn primary sm">Sign in</Link>
        </div>
      </div>
    );
  }
  return (
    <div className="page list-page">
      <Link to="/maps" className="back-link">← Maps</Link>
      <div className="page-head">
        <div>
          <span className="eyebrow">Maps</span>
          <h1>Your lists</h1>
        </div>
        <form className="list-new" onSubmit={create}>
          <input value={name} maxLength={40} placeholder="New list" aria-label="New list name" onChange={(e) => setName(e.target.value)} />
          <button className="btn primary" disabled={!name.trim()}><IconPlus size={17} />Make list</button>
        </form>
      </div>
      {err && <div className="form-err" style={{ marginBottom: 16 }}>{err}</div>}
      {lists === null ? (
        <div className="list-grid">{[0, 1, 2].map((i) => <div key={i} className="skel" style={{ height: 160 }} />)}</div>
      ) : lists.length === 0 ? (
        <div className="panel empty">
          <span className="empty-ico"><IconList size={26} /></span>
          <h3>No lists yet</h3>
          <p>Lists you make show up here.</p>
          <Link to="/maps" className="btn sm">Browse maps</Link>
        </div>
      ) : (
        <>
          <div className="list-grid">{paged.shown.map((l) => <ListCard key={l.id} l={l} />)}</div>
          <Pager info={paged.info} onPage={paged.setPage} label="List pages" />
        </>
      )}
    </div>
  );
}

export function ListPage({ id }: { id: string }) {
  const me = useMe();
  const [list, setList] = useState<MapList | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState('');
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [copied, setCopied] = useState(false);
  /* what the last move or copy did, with a link to the other list */
  const [note, setNote] = useState<{ text: string; to: string } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<{ from: number; at: number | null } | null>(null);
  const [details, setDetails] = useState(false);
  const canDrag = useMemo(finePointer, []);
  const have = useMemo(() => new Set(list?.maps?.map((m) => m.id) ?? []), [list]);
  /* the list's maps a page at a time (?page=); numbers, moves and drags still count over the whole list */
  const top = useRef<HTMLOListElement>(null);
  const paged = usePaged(list?.maps, LIST_MAPS_PER, { reset: id, anchor: top });
  useEffect(() => {
    if (me === undefined) return;
    api<{ list: MapList }>(`/lists/${encodeURIComponent(id)}`)
      .then((r) => {
        setList(r.list);
        /* a fresh remix opens with its name ready to change */
        if (r.list.mine && new URLSearchParams(location.search).get('rename') === '1') {
          setName(r.list.name);
          setEditing(true);
          history.replaceState(history.state, '', location.pathname);
        }
      })
      .catch((e) => {
        setLoadErr(e.message);
        setList(null);
      });
  }, [id, me?.id]);

  if (list === undefined) return <div className="page"><div className="skel" style={{ height: 220 }} /></div>;
  if (!list) {
    return (
      <div className="page narrow center-page">
        <div className="panel empty" style={{ width: '100%', maxWidth: 460 }}>
          <span className="empty-ico"><IconLock size={26} /></span>
          <h3>{loadErr === 'This list is private.' ? 'Private list' : 'No such list'}</h3>
          <p>{loadErr === 'This list is private.' ? 'Only its owner can see it.' : loadErr || 'It may have been deleted.'}</p>
          <Link to="/maps" className="btn sm">All maps</Link>
        </div>
      </div>
    );
  }
  const maps = list.maps ?? [];
  const save = async (body: Partial<{ name: string; public: boolean; maps: string[] }>) => {
    setErr('');
    try {
      const r = await api<{ list: ListSummary; ids: string[] }>(`/lists/${list.id}`, { method: 'PUT', body });
      const byId = new Map(maps.map((m) => [m.id, m]));
      setList({ ...list, name: r.list.name, public: r.list.public, updated: r.list.updated, ids: r.ids, maps: r.ids.map((x) => byId.get(x)).filter((m): m is MapEntry => !!m) });
    } catch (e) {
      /* back to how it was */
      setList(list);
      setErr((e as Error).message);
    }
  };
  const move = (i: number, by: number) => {
    const ids = maps.map((m) => m.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void save({ maps: ids });
  };
  /* drop the dragged map before position `at` (0..length) */
  const dropAt = (from: number, at: number) => {
    const to = at > from ? at - 1 : at;
    if (to === from) return;
    const next = maps.slice();
    const [m] = next.splice(from, 1);
    next.splice(to, 0, m);
    setList({ ...list, maps: next });
    void save({ maps: next.map((x) => x.id) });
  };
  const addMap = async (m: MapEntry) => {
    setErr('');
    const r = await api<{ list: ListSummary }>(`/lists/${list.id}/maps`, { method: 'POST', body: { mapId: m.id, on: true } });
    setList((l) => l && (l.maps?.some((x) => x.id === m.id) ? l : { ...l, updated: r.list.updated, ids: [...l.ids, m.id], maps: [...(l.maps ?? []), m] }));
  };
  /* a move or copy finished: drop moved maps here, say where they went */
  const sent = (mode: SendMode, ids: string[], r: { to: ListSummary; left?: string[] }) => {
    setErr('');
    const n = ids.length;
    const what = n === 1 ? (maps.find((m) => m.id === ids[0])?.name ?? '1 map') : `${n} maps`;
    setNote({ text: `${mode === 'move' ? 'Moved' : 'Copied'} ${what} to ${r.to.name}.`, to: r.to.id });
    if (r.left) {
      const left = new Set(r.left);
      setList((l) => l && { ...l, updated: Date.now(), ids: r.left!, maps: l.maps?.filter((m) => left.has(m.id)) });
      setPicked((p) => new Set([...p].filter((id) => left.has(id))));
    }
  };
  const removeMany = async (ids: string[]) => {
    if (ids.length > 1 && !(await confirmUi(`Remove ${ids.length} maps?`, { ok: 'Remove', danger: true }))) return;
    const gone = new Set(ids);
    void save({ maps: maps.filter((x) => !gone.has(x.id)).map((x) => x.id) });
    setPicked(new Set());
  };
  const togglePick = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const pickedIds = maps.filter((m) => picked.has(m.id)).map((m) => m.id);
  const play = async (mapId: string, whole: boolean) => {
    setBusy(whole ? 'list' : mapId);
    try {
      /* the whole list: its maps go with it, so the lobby needn't fetch them again (lib/setup.ts setupMessage) */
      navigate(`/g/${await createPrivateGame({ mapId, ...(whole ? { list: { id: list.id, name: list.name, maps: list.ids?.length ? list.ids : maps.map((m) => m.id) } } : {}) })}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy('');
    }
  };
  const remove = async () => {
    if (!(await confirmUi(`Delete ${list.name}?`, { ok: 'Delete', danger: true }))) return;
    try {
      await api(`/lists/${list.id}`, { method: 'DELETE' });
      navigate('/lists');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const link = `${location.origin}/lists/${list.id}`;
  const remix = async () => {
    if (!me) return navigate('/account');
    setBusy('remix');
    setErr('');
    try {
      const r = await api<{ list: ListSummary }>(`/lists/${list.id}/remix`, { method: 'POST', body: {} });
      navigate(`/lists/${r.list.id}?rename=1`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy('');
    }
  };
  const remixes = list.remixes ?? 0;
  const plays = list.plays ?? 0;
  return (
    <div className="page list-page">
      <Link to={list.mine ? '/lists' : '/maps'} className="back-link">← {list.mine ? 'Your lists' : 'Maps'}</Link>
      <div className="page-head list-head">
        <div className="list-title">
          <span className="eyebrow">{list.public ? 'Map list' : <><IconLock size={12} /> Private list</>}</span>
          {editing ? (
            <form
              className="list-rename"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) void save({ name }).then(() => setEditing(false));
              }}
            >
              <input autoFocus value={name} maxLength={40} aria-label="List name" onChange={(e) => setName(e.target.value)} />
              <button className="btn sm primary" disabled={!name.trim()}>Save</button>
              <button type="button" className="btn sm ghost" onClick={() => setEditing(false)}>Cancel</button>
            </form>
          ) : (
            <h1>{list.name}</h1>
          )}
          <span className="muted">
            {list.owner && <>by <Link to={`/u/${encodeURIComponent(list.owner.name)}`} className="map-author">{shownName(list.owner)}</Link> · </>}
            {maps.length} {maps.length === 1 ? 'map' : 'maps'}
            {plays > 0 && <> · {plays} {plays === 1 ? 'play' : 'plays'}</>}
            {' · '}<span title={new Date(list.updated).toLocaleString()}>Updated {agoText(list.updated)}</span>
          </span>
        </div>
        <div className="head-actions">
          <button className="btn primary" disabled={!maps.length || !!busy} onClick={() => void play(maps[0].id, true)}><IconPlay size={15} />Play list</button>
          {list.public && (
            <button className="btn" onClick={() => navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>
              <IconCopy size={15} />{copied ? 'Copied' : 'Copy link'}
            </button>
          )}
        </div>
      </div>
      <div className="list-social">
        {list.public && <StarButton id={list.id} stars={list.stars ?? 0} myStar={!!list.myStar} mine={list.mine} onError={setErr} onChange={(r) => setList({ ...list, ...r })} />}
        {list.public && !list.mine && <button className="btn sm" disabled={!!busy} onClick={() => void remix()}>Remix this list</button>}
        {!list.mine && me && list.ids.length > 0 && <AddManyToList mapIds={list.ids} label="Add all to my list" />}
        {remixes > 0 && <span className="muted">{remixes} {remixes === 1 ? 'remix' : 'remixes'}</span>}
        {list.remixedFrom && (
          <span className="list-credit">
            Remixed from <Link to={`/lists/${list.remixedFrom.id}`}>{list.remixedFrom.name}</Link> by{' '}
            <Link to={`/u/${encodeURIComponent(list.remixedFrom.owner.name)}`}>{shownName(list.remixedFrom.owner)}</Link>
          </span>
        )}
      </div>
      {details && list.mine ? (
        <ListDetails
          id={list.id}
          description={list.description ?? ''}
          tags={list.tags ?? []}
          onSaved={(r) => { setList({ ...list, ...r }); setDetails(false); }}
          onCancel={() => setDetails(false)}
        />
      ) : (list.description || list.tags?.length) ? (
        <div className="list-about">
          {list.description && <p>{list.description}</p>}
          {!!list.tags?.length && (
            <div className="mtag-row">
              {list.tags.map((t) => <Link key={t} to={`/maps?filter=lists&lq=${encodeURIComponent(`tag:${t}`)}`} className="mtag own" title={`Lists tagged ${tagLabel(t)}`}>{tagLabel(t)}</Link>)}
            </div>
          )}
        </div>
      ) : null}
      {list.mine && (
        <div className="list-owner-bar">
          <label className="check">
            <input
              type="checkbox"
              checked={list.public}
              onChange={(e) => {
                setList({ ...list, public: e.target.checked });
                void save({ public: e.target.checked });
              }}
            />
            Public
          </label>
          {!editing && <button className="btn sm" onClick={() => { setName(list.name); setEditing(true); }}>Rename</button>}
          {!details && <button className="btn sm" onClick={() => setDetails(true)}>{list.description || list.tags?.length ? 'Edit details' : 'Add description and tags'}</button>}
          {maps.length > 0 && (
            <button className={`btn sm${selecting ? ' on' : ''}`} aria-pressed={selecting} onClick={() => { setSelecting((v) => !v); setPicked(new Set()); }}>
              {selecting ? 'Done' : 'Select'}
            </button>
          )}
          <button className="btn sm ghost danger" onClick={() => void remove()}><IconTrash size={15} />Delete list</button>
        </div>
      )}
      {list.mine && <AddMaps have={have} onAdd={addMap} />}
      {err && <div className="form-err" style={{ marginBottom: 16 }}>{err}</div>}
      {note && (
        <div className="lt-note" role="status">
          <span>{note.text}</span>
          <Link to={`/lists/${note.to}`}>Open</Link>
          <button type="button" className="lt-note-x" aria-label="Dismiss" onClick={() => setNote(null)}><IconX size={14} /></button>
        </div>
      )}
      {maps.length === 0 ? (
        <div className="panel empty">
          <span className="empty-ico"><IconList size={26} /></span>
          <h3>No maps yet</h3>
          <p>{list.mine ? 'Maps you add show up here.' : 'Nothing in this list yet.'}</p>
          {list.mine && <Link to="/maps" className="btn sm">Browse maps</Link>}
        </div>
      ) : (
        <>
        <ol className={`list-maps${drag ? ' dragging' : ''}`} ref={top} start={paged.info.from + 1}>
          {paged.shown.map((m, k) => { const i = paged.info.from + k; return (
            <li
              key={m.id}
              className={`panel list-map${selecting && picked.has(m.id) ? ' picked' : ''}${drag?.from === i ? ' lifted' : ''}${drag && drag.at === i ? ' drop-before' : ''}${drag && drag.at === i + 1 && k === paged.shown.length - 1 ? ' drop-after' : ''}`}
              onDragOver={drag ? (e) => {
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const at = e.clientY < r.top + r.height / 2 ? i : i + 1;
                if (at !== drag.at) setDrag({ ...drag, at });
              } : undefined}
              onDrop={drag ? (e) => {
                e.preventDefault();
                if (drag.at !== null) dropAt(drag.from, drag.at);
                setDrag(null);
              } : undefined}
            >
              {selecting ? (
                <label className="list-map-n lt-pick">
                  <input type="checkbox" checked={picked.has(m.id)} aria-label={`Select ${m.name}`} onChange={() => togglePick(m.id)} />
                </label>
              ) : list.mine && canDrag && maps.length > 1 ? (
                <span
                  className="list-map-n lt-grip"
                  draggable
                  title="Drag to reorder"
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', m.id);
                    const row = e.currentTarget.closest('li');
                    if (row) e.dataTransfer.setDragImage(row, 20, 20);
                    setDrag({ from: i, at: null });
                  }}
                  onDragEnd={() => setDrag(null)}
                >
                  <span className="lt-grip-n">{i + 1}</span>
                  <span className="lt-grip-dots"><IconGrip size={16} /></span>
                </span>
              ) : (
                <span className="list-map-n">{i + 1}</span>
              )}
              <Link to={`/map/${encodeURIComponent(m.id)}`} className="list-map-art"><MapPreview def={m} maxW={150} maxH={72} /></Link>
              <span className="list-map-text">
                <span className="vis-row"><Link to={`/map/${encodeURIComponent(m.id)}`} className="list-map-name">{m.name}</Link><VisibilityBadge v={m.visibility} /></span>
                <span className="muted small">{m.gravity ? 'Gravity' : MODE_LABEL[m.mode] ?? 'Capture the flag'} · by {makerLine(m)}</span>
              </span>
              <span className="list-map-actions">
                <FavButton mapId={m.id} favs={m.favs ?? 0} myFav={!!m.myFav} count={false} onError={setErr} onChange={(f) => setList((l) => l && { ...l, maps: l.maps?.map((x) => (x.id === m.id ? { ...x, ...f } : x)) })} />
                {list.mine && !selecting && (
                  <>
                    <button className="btn sm ghost" disabled={i === 0} aria-label="Move up" title="Move up" onClick={() => move(i, -1)}>↑</button>
                    <button className="btn sm ghost" disabled={i === maps.length - 1} aria-label="Move down" title="Move down" onClick={() => move(i, 1)}>↓</button>
                    <SendMenu fromId={list.id} mapIds={[m.id]} label="⋯" title="Move or copy" className="btn sm ghost lt-more" onSent={(mode, r) => sent(mode, [m.id], r)} />
                    <button className="btn sm ghost danger" aria-label="Remove from list" title="Remove from list" onClick={() => void save({ maps: maps.filter((x) => x.id !== m.id).map((x) => x.id) })}><IconTrash size={15} /></button>
                  </>
                )}
                <button className="btn sm primary" disabled={!!busy} onClick={() => void play(m.id, false)}><IconPlay size={14} />Play</button>
              </span>
            </li>
          ); })}
        </ol>
        <Pager info={paged.info} onPage={paged.setPage} label="Map pages" testId="list-maps-pager" />
        </>
      )}
      {list.mine && selecting && maps.length > 0 && (
        <div className="lt-bar" role="toolbar" aria-label="Selected maps">
          <label className="check lt-bar-all">
            <input
              type="checkbox"
              checked={pickedIds.length === maps.length}
              ref={(el) => { if (el) el.indeterminate = pickedIds.length > 0 && pickedIds.length < maps.length; }}
              aria-label="Select all"
              onChange={() => setPicked(pickedIds.length === maps.length ? new Set() : new Set(maps.map((m) => m.id)))}
            />
            <span>{pickedIds.length} selected</span>
          </label>
          <span className="lt-bar-actions">
            <SendMenu fromId={list.id} mapIds={pickedIds} mode="move" label="Move to…" onSent={(mode, r) => sent(mode, pickedIds, r)} />
            <SendMenu fromId={list.id} mapIds={pickedIds} mode="copy" label="Copy to…" onSent={(mode, r) => sent(mode, pickedIds, r)} />
            <button className="btn sm ghost danger" disabled={!pickedIds.length} onClick={() => removeMany(pickedIds)}><IconTrash size={15} />Remove</button>
          </span>
        </div>
      )}
    </div>
  );
}
