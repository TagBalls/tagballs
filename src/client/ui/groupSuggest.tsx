/* Suggesting maps to your group (server/groupSuggest.ts). While you're in a group, map cards (the Maps page, a map's
   page, the map browser) get Suggest; the group page opens the map browser to pick one. A suggestion shows in group
   chat as a card: everyone can 👍 it, and the leader can Try it, which makes it the custom game's map (and switches
   an open lobby). Also the group's name, which the leader edits in place on the group page. */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { groupAction, useGroup, type GroupChatLine } from '../lib/group';
import { QUEUE_LABEL } from '../../shared/maps/queues';
/* (the built-in maps load on first use: lib/builtinMaps.ts) */
import { useBuiltinMaps } from '../lib/builtinMaps';
import { GROUP_NAME_MAX, groupTitle, type GroupView } from '../../shared/groups';
import type { MapDef } from '../../shared/map';
import { lazyPart } from './lazyPart';
/* the map picker: its own chunk, loaded when opened */
const MapBrowser = lazyPart(() => import('./MapBrowser').then((m) => m.MapBrowser));
import { MapPreview } from './MapPreview';
import { Link } from './bits';
import { IconCheck, IconLock, IconMap, IconPlay, IconThumbUp, IconUsers } from './icons';
import './groupSuggest.css';

const suggestToGroup = (mapId: string) => groupAction('suggest', { map: mapId });

/* "Suggest to group" on a map card; nothing when you're not in a group. `chip`: the small one over a thumbnail. */
export function SuggestButton({ mapId, chip, small = true, onError }: { mapId: string; chip?: boolean; small?: boolean; onError?: (msg: string) => void }) {
  const g = useGroup();
  const [state, setState] = useState<'' | 'busy' | 'done'>('');
  /* without onError, the reason shows under the button for a moment */
  const [err, setErr] = useState('');
  useEffect(() => {
    if (state !== 'done' && !err) return;
    const t = setTimeout(() => (setState(''), setErr('')), err ? 3500 : 2500);
    return () => clearTimeout(t);
  }, [state, err]);
  if (!g.code) return null;
  const go = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (state === 'busy') return;
    setState('busy');
    setErr('');
    onError?.('');
    try {
      await suggestToGroup(mapId);
      setState('done');
    } catch (x) {
      setState('');
      if (onError) onError((x as Error).message);
      else setErr((x as Error).message);
    }
  };
  const done = state === 'done';
  const tip = err ? <span className="gs-err" role="alert">{err}</span> : null;
  if (chip) {
    return (
      <span className="gs-wrap">
        <button type="button" className={`gs-chip${done ? ' done' : ''}`} onClick={go} aria-busy={state === 'busy' || undefined} aria-label={done ? 'Suggested to your group' : 'Suggest to group'} title={done ? 'Suggested' : 'Suggest to group'}>
          {done ? <IconCheck size={14} /> : <IconUsers size={14} />}
          <span>{done ? 'Suggested' : 'Suggest'}</span>
        </button>
        {tip}
      </span>
    );
  }
  return (
    <span className="gs-wrap">
      <button type="button" className={`btn${small ? ' sm' : ''} gs-btn${done ? ' done' : ''}`} onClick={go} aria-busy={state === 'busy' || undefined}>
        {done ? <IconCheck size={15} /> : <IconUsers size={15} />}
        {done ? 'Suggested' : 'Suggest to group'}
      </button>
      {tip}
    </span>
  );
}

/* The group page's "Suggest a map": the map browser, where picking a map suggests it. */
export function SuggestBrowse({ view, onError }: { view: GroupView; onError: (msg: string) => void }) {
  const BUILTIN_BY_ID = useBuiltinMaps()?.BUILTIN_BY_ID;
  const [open, setOpen] = useState(false);
  const current = view.priv.mapId;
  return (
    <>
      <button type="button" className="btn sm gs-open" onClick={() => setOpen(true)}>
        <IconMap size={15} />
        Suggest a map
      </button>
      {open && (
        <MapBrowser
          current={current}
          currentName={BUILTIN_BY_ID?.[current]?.name ?? defs.get(current)?.name ?? 'Custom map'}
          canPick
          suggest
          onPick={(id) => {
            setOpen(false);
            onError('');
            suggestToGroup(id).catch((e) => onError((e as Error).message));
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/* map pictures for the cards: built-in maps here, published ones fetched once (a private map stays a placeholder
   for everyone but its maker) */
const defs = new Map<string, MapDef | null>();
const asked = new Map<string, Promise<MapDef | null>>();
function useMapDef(id: string) {
  const BUILTIN_BY_ID = useBuiltinMaps()?.BUILTIN_BY_ID;
  const [def, setDef] = useState<MapDef | null | undefined>(() => BUILTIN_BY_ID?.[id] ?? defs.get(id));
  useEffect(() => {
    /* (a built-in map's id isn't asked of the server: wait for the built-in maps) */
    if (!BUILTIN_BY_ID) return;
    if (BUILTIN_BY_ID[id]) return setDef(BUILTIN_BY_ID[id]);
    if (defs.has(id)) return setDef(defs.get(id));
    let live = true;
    let p = asked.get(id);
    if (!p) {
      p = api<{ map: MapDef }>(`/maps/${encodeURIComponent(id)}`).then((r) => r.map, () => null);
      asked.set(id, p);
    }
    void p.then((d) => {
      defs.set(id, d);
      if (live) setDef(d);
    });
    return () => void (live = false);
  }, [id, BUILTIN_BY_ID]);
  return def;
}

/* A suggestion in group chat. */
export function SuggestCard({ line, view, onError }: { line: GroupChatLine; view: GroupView; onError: (msg: string) => void }) {
  const card = line.map!;
  const def = useMapDef(card.id);
  const lead = view.leader === view.you;
  const votes = view.votes?.[line.id] ?? { n: 0 };
  const picked = view.mode === 'private' && view.priv.mapId === card.id && !view.priv.list;
  const [busy, setBusy] = useState(false);
  const act = async (action: string, body: Record<string, unknown>) => {
    setBusy(true);
    onError('');
    try {
      await groupAction(action, { ...body, line: line.id });
    } catch (e) {
      onError((e as Error).message);
    }
    setBusy(false);
  };
  const by = view.members.find((m) => m.id === line.from);
  return (
    <div className={`gs-card${picked ? ' picked' : ''}`}>
      <span className="gs-who">
        <b className={by ? `grp-line-name c-${by.col}` : 'grp-line-name'}>{line.name}</b>
        <span className="muted">suggested a map</span>
      </span>
      <div className="gs-body">
        <Link to={`/map/${encodeURIComponent(card.id)}`} className="gs-art" aria-label={`${card.name}: map page`}>
          {def ? <MapPreview def={def} maxW={112} maxH={70} /> : <span className="gs-art-none">{card.private ? <IconLock size={18} /> : <IconMap size={18} />}</span>}
        </Link>
        <span className="gs-text">
          <b className="gs-name">{card.name}</b>
          <span className="gs-meta">
            {QUEUE_LABEL[card.mode]}
            {card.author && <> · by {card.author}</>}
          </span>
          {card.private && <span className="gs-meta"><IconLock size={12} /> Private</span>}
        </span>
      </div>
      <div className="gs-acts">
        <button type="button" className={`gs-vote${votes.mine ? ' on' : ''}`} aria-pressed={!!votes.mine} disabled={busy} onClick={() => void act('vote', { on: !votes.mine })} aria-label={`👍 ${votes.n}`}>
          <IconThumbUp size={14} />
          <span>{votes.n}</span>
        </button>
        {picked ? (
          <span className="gs-picked"><IconCheck size={14} />{view.game?.kind === 'private' && view.game.warmup ? 'In the lobby' : 'Picked'}</span>
        ) : lead ? (
          <button type="button" className="btn sm primary gs-try" disabled={busy} onClick={() => void act('try', {})}><IconPlay size={13} />Try it</button>
        ) : null}
      </div>
    </div>
  );
}

const IconPencil = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 20h4L19 9l-4-4L4 16z" />
    <path d="m13.5 6.5 4 4" />
  </svg>
);

/* The group page title: its name (or "<leader>'s group"); the leader renames it in place. */
export function GroupTitle({ view, lead, act }: { view: GroupView; lead: boolean; act: (a: string, b?: Record<string, unknown>) => Promise<unknown> }) {
  const leader = view.members.find((m) => m.id === view.leader);
  const title = groupTitle(view.name, leader?.name);
  const [edit, setEdit] = useState<string | null>(null);
  if (edit === null) {
    return (
      <h1 className="gs-title">
        <span>{title}</span>
        {lead && (
          <button type="button" className="icon-btn gs-rename" aria-label="Rename the group" title="Rename" onClick={() => setEdit(view.name ?? '')}>
            <IconPencil />
          </button>
        )}
      </h1>
    );
  }
  const next = edit.replace(/\s+/g, ' ').trim();
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next === (view.name ?? '')) return setEdit(null);
    const r = await act('settings', { name: next });
    if (r) setEdit(null);
  };
  return (
    <form className="gs-title-form" onSubmit={save}>
      <input
        autoFocus
        value={edit}
        maxLength={GROUP_NAME_MAX}
        placeholder={leader ? `${leader.name}’s group` : 'Group name'}
        aria-label="Group name"
        onChange={(e) => setEdit(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setEdit(null)}
      />
      <button className="btn sm primary" disabled={next.length === 1}>Save</button>
      <button type="button" className="btn sm ghost" onClick={() => setEdit(null)}>Cancel</button>
    </form>
  );
}
