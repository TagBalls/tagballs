/* Your saved matches, all in this browser: watch, star (kept from auto-delete), rename, download, delete, and open a
 .tbreplay file someone sent you. Also the Replays card in Settings. */
import { SpotSlot } from '../ui/spotSlot';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TEAM_BLUE, TEAM_RED } from '../../shared/constants';
import { MODE_LABEL } from '../../shared/map';
import {
  deleteAllReplays, deleteReplays, downloadReplay, fmtBytes, listReplays, onReplaysChanged, updateReplay,
  REPLAY_EXT, REPLAY_KINDS, REPLAY_TYPES, isReplayKind, kindLabel, replayKind, replayTypes, type ReplayKind, type ReplayMeta, type ReplayType,
} from '../game/replay';
import type { MapMode } from '../../shared/map';
import { setSettings, useSettings } from '../lib/settings';
import { openReplayFile } from '../lib/replayOpen';
import { MapPreview } from '../ui/MapPreview';
import { fmtDuration, Link } from '../ui/bits';
import { IconDownload, IconPlay, IconSearch, IconStar, IconTrash, IconUpload } from '../ui/icons';
import { ShareReplay, SharedReplays, sharingOn } from '../ui/replayShare';
import { PageTabs, usePageTab } from '../ui/pageTabs';
import { PagedList } from '../ui/pager';
import { PER } from '../../shared/paging';
import '../game/replay.css';
import { confirmUi } from '../ui/confirmUi';
/* no replays yet: other ways to watch and play */
const EMPTY_REPLAYS = ['daily', 'minis', 'cups', 'botlab', 'editor'];

/* the replays in this browser, kept fresh as they change (here or in another tab) */
function useReplays() {
  const [list, setList] = useState<ReplayMeta[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let dead = false;
    const load = () =>
      listReplays()
        .then((l) => !dead && setList(l))
        .catch(() => {
          if (dead) return;
          setFailed(true);
          setList([]);
        });
    load();
    const off = onReplaysChanged(load);
    return () => {
      dead = true;
      off();
    };
  }, []);
  return { list, failed };
}

const SettingsLink = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <Link to="/settings#replays" className={className}>{children}</Link>
);

/* the Casual or Ranked filter: in the address (?kind=) and remembered in this browser */
const KIND_KEY = 'tagballs-replays-kind';
function useKindFilter(): [ReplayKind | '', (k: ReplayKind | '') => void] {
  const [kind, setKind] = useState<ReplayKind | ''>(() => {
    const q = new URLSearchParams(location.search).get('kind');
    if (isReplayKind(q)) return q;
    try {
      const v = localStorage.getItem(KIND_KEY);
      return isReplayKind(v) ? v : '';
    } catch {
      return '';
    }
  });
  /* a remembered pick shows in the address too */
  useEffect(() => pick(kind), []);
  function pick(k: ReplayKind | '') {
    setKind(k);
    try {
      if (k) localStorage.setItem(KIND_KEY, k);
      else localStorage.removeItem(KIND_KEY);
    } catch { /* storage off: the address still has it */ }
    const q = new URLSearchParams(location.search);
    if (k) q.set('kind', k);
    else q.delete('kind');
    const str = q.toString();
    history.replaceState(history.state, '', `${location.pathname}${str ? `?${str}` : ''}${location.hash}`);
  }
  return [kind, pick];
}
const RESULT: Record<ReplayMeta['result'], string> = { win: 'Win', loss: 'Loss', draw: 'Draw', watch: 'Watched', left: 'Left early' };
const fmtDate = (ms: number) => {
  const d = new Date(ms);
  const today = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })} ${time}`;
};

export default function Replays() {
  const { list, failed } = useReplays();
  const s = useSettings();
  const [query, setQuery] = useState('');
  const [map, setMap] = useState('');
  /* filters: the mode, and the type (ranked CTF, ranked NF, ranked duels, other public, private, gravity) */
  const [mode, setMode] = useState<MapMode | ''>('');
  const [type, setType] = useState<ReplayType | ''>('');
  const [kind, setKind] = useKindFilter();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  /* Matches, or Clips (ClipsTab.tsx) */
  const [tab, setTab] = usePageTab(['matches', 'clips'] as const);

  const maps = useMemo(() => {
    const seen = new Map<string, string>();
    for (const m of list ?? []) if (!seen.has(m.mapId)) seen.set(m.mapId, m.mapName);
    return [...seen].sort((a, b) => a[1].localeCompare(b[1]));
  }, [list]);
  /* only the modes and types this browser has replays of */
  const modes = useMemo(() => (Object.keys(MODE_LABEL) as MapMode[]).filter((k) => (list ?? []).some((m) => m.mode === k)), [list]);
  const types = useMemo(() => REPLAY_TYPES.filter(([k]) => (list ?? []).some((m) => replayTypes(m).includes(k))), [list]);
  const q = query.trim().toLowerCase();
  const shown = (list ?? []).filter(
    (m) => (!map || m.mapId === map) && (!mode || m.mode === mode) && (!kind || replayKind(m) === kind) && (!type || replayTypes(m).includes(type)) && (!q || m.mapName.toLowerCase().includes(q) || m.title.toLowerCase().includes(q) || m.players.some((p) => p.name.toLowerCase().includes(q))),
  );
  const total = (list ?? []).reduce((a, m) => a + m.size, 0);

  const open = async (f: File) => {
    setErr('');
    setBusy(true);
    /* (lib/replayOpen.ts: kept here and in Recent files, as a drop anywhere or /replays/open) */
    setErr(await openReplayFile(f));
    setBusy(false);
    if (file.current) file.current.value = '';
  };

  return (
    <div className="page replays">
      <div className="page-head">
        <div>
          <span className="eyebrow">Your matches</span>
          <h1>Replays</h1>
        </div>
        <div className="head-actions">
          <input ref={file} type="file" aria-label="Replay file" accept={`${REPLAY_EXT},application/octet-stream`} hidden onChange={(e) => e.target.files?.[0] && open(e.target.files[0])} />
          <button className="btn" disabled={busy} onClick={() => file.current?.click()}><IconUpload size={16} />Open replay file</button>
        </div>
      </div>
      <PageTabs tabs={[{ id: 'matches', label: 'Matches' }, { id: 'clips', label: 'Clips' }]} tab={tab} onTab={setTab} label="Replays" />
      { }
      {tab === 'clips' ? <></> : <>
      <p className="muted rp-privacy">{sharingOn() ? 'Replays stay in this browser unless you share one.' : 'Replays stay in this browser. Nothing is uploaded.'}</p>
      {err && <div className="form-err" style={{ marginBottom: 16 }}>{err}</div>}
      {failed && <div className="form-err" style={{ marginBottom: 16 }}>This browser isn’t letting TagBalls save replays.</div>}

      {list && list.length > 0 && (
        <div className="toolbar">
          <label className="search-box">
            <IconSearch size={17} />
            <input type="search" placeholder="Search maps or players" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <select value={mode} onChange={(e) => setMode(e.target.value as MapMode | '')} aria-label="Mode" data-testid="rp-mode">
            <option value="">All modes</option>
            {modes.map((k) => <option key={k} value={k}>{MODE_LABEL[k]}</option>)}
          </select>
          <select value={kind} onChange={(e) => setKind(e.target.value as ReplayKind | '')} aria-label="Casual or ranked" data-testid="rp-kind">
            <option value="">All games</option>
            {REPLAY_KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <select value={type} onChange={(e) => setType(e.target.value as ReplayType | '')} aria-label="Type" data-testid="rp-type">
            <option value="">All types</option>
            {types.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <select value={map} onChange={(e) => setMap(e.target.value)} aria-label="Map">
            <option value="">All maps</option>
            {maps.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <span className="muted small rp-total">{list.length} {list.length === 1 ? 'replay' : 'replays'} · {fmtBytes(total)}</span>
        </div>
      )}

      {list === null ? (
        <div className="rp-list">{[0, 1, 2].map((i) => <div key={i} className="skel rp-skel" />)}</div>
      ) : list.length === 0 ? (
        <div className="panel empty">
          <span className="empty-ico"><IconPlay size={26} /></span>
          <h3>{s.recordMatches === false ? 'Recording is off' : 'No replays yet'}</h3>
          <p>{s.recordMatches === false ? 'Turn it on in Settings to save your matches here.' : 'Your matches save here when they end.'}</p>
          {s.recordMatches === false ? <SettingsLink className="btn sm">Settings</SettingsLink> : <Link to="/play" className="btn primary sm"><IconPlay size={14} />Play</Link>}
          {/* nothing saved yet: one of the site's features (ui/spotSlot.tsx) */}
          <SpotSlot where="empty" prefer={EMPTY_REPLAYS} />
        </div>
      ) : shown.length === 0 ? (
        <div className="panel empty">
          <h3>Nothing matches</h3>
          <p>Try another search or filter.</p>
        </div>
      ) : (
        <div className="rp-list">
          <PagedList items={shown} per={PER.rows} reset={`${map}|${mode}|${kind}|${type}|${q}`} keyOf={(m) => m.id} label="Replay pages" testId="replays-pager" render={(m) => <Row m={m} />} />
        </div>
      )}
      {list && list.length > 0 && (
        <p className="muted small rp-keep">
          {s.keepReplays === 0 ? 'Keeps all of them.' : `Keeps the last ${s.keepReplays ?? 25}. Starred ones stay.`} <SettingsLink>Replay settings</SettingsLink>
        </p>
      )}
      <SharedReplays />
      </>}
    </div>
  );
}

function Row({ m }: { m: ReplayMeta }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(m.title);
  const watchTo = `/replays/${m.id}`;
  const save = () => {
    setRenaming(false);
    const v = name.trim().slice(0, 60);
    if (v !== m.title) void updateReplay(m.id, { title: v });
  };
  const red = m.players.filter((p) => p.team === TEAM_RED).length, blue = m.players.filter((p) => p.team === TEAM_BLUE).length;
  return (
    <div className={`panel rp-row${m.starred ? ' starred' : ''}`}>
      <Link to={watchTo} className="rp-art" aria-label={`Watch ${m.title || m.mapName}`}>
        <MapPreview def={m.map} maxW={132} maxH={74} />
        <span className="rp-art-play"><IconPlay size={18} /></span>
      </Link>
      <div className="rp-main">
        {renaming ? (
          <input
            className="rp-rename"
            autoFocus
            value={name}
            maxLength={60}
            placeholder={m.mapName}
            aria-label="Replay name"
            onChange={(e) => setName(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') {
                setName(m.title);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <Link to={watchTo} className="rp-name">
            <b>{m.title || m.mapName}</b>
            {m.title && <span className="muted"> · {m.mapName}</span>}
          </Link>
        )}
        <span className="rp-meta">
          <span>{fmtDate(m.date)}</span>
          <span>{MODE_LABEL[m.mode] ?? 'Capture the flag'}{m.gravity ? ' · Gravity' : ''}{kindLabel(m)}</span>
          <span>{red}v{blue}</span>
          <span>{fmtDuration(m.ticks)}</span>
          <span>{fmtBytes(m.size)}</span>
        </span>
      </div>
      <div className="rp-score">
        <span className="rp-nums"><span className="red">{m.score[0]}</span>–<span className="blue">{m.score[1]}</span></span>
        <span className={`rp-result ${m.result}${m.team === TEAM_RED || m.team === TEAM_BLUE ? ` t${m.team}` : ''}`}>{RESULT[m.result]}</span>
      </div>
      <div className="rp-actions">
        <button className={`icon-btn rp-star${m.starred ? ' on' : ''}`} onClick={() => updateReplay(m.id, { starred: !m.starred })} title={m.starred ? 'Unstar' : 'Star: keep it'} aria-label={m.starred ? 'Unstar' : 'Star'} aria-pressed={m.starred}>
          <IconStar size={16} />
        </button>
        <button className="icon-btn" onClick={() => { setName(m.title); setRenaming(true); }} title="Rename" aria-label="Rename">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></svg>
        </button>
        <ShareReplay meta={m} />
        <button className="icon-btn" onClick={() => downloadReplay(m)} title="Download" aria-label="Download"><IconDownload size={16} /></button>
        <button className="icon-btn danger" onClick={async () => { if (await confirmUi(`Delete this replay of ${m.title || m.mapName}?`, { ok: 'Delete', danger: true })) deleteReplays([m.id]); }} title="Delete" aria-label="Delete"><IconTrash size={16} /></button>
      </div>
    </div>
  );
}

/* Settings › Replays */
export function ReplaySettings({ Toggle }: { Toggle: (p: { label: string; value: boolean; set: (v: boolean) => void; first?: boolean }) => JSX.Element }) {
  const s = useSettings();
  const { list } = useReplays();
  const total = (list ?? []).reduce((a, m) => a + m.size, 0);
  return (
    <section className="panel set-card">
      <div className="set-head">
        <h2>Replays</h2>
        <Link to="/replays" className="btn ghost sm">Open replays</Link>
      </div>
      <Toggle first label="Record my matches" value={s.recordMatches !== false} set={(v) => setSettings({ recordMatches: v })} />
      <Toggle label="Record private games" value={s.recordPrivate !== false} set={(v) => setSettings({ recordPrivate: v })} />
      <Toggle label="Only games I finish" value={s.recordFinishedOnly === true} set={(v) => setSettings({ recordFinishedOnly: v })} />
      
      <label className="range region-row">
        <span>Keep</span>
        <select value={s.keepReplays ?? 25} onChange={(e) => setSettings({ keepReplays: Number(e.target.value) })}>
          {[5, 10, 25, 50, 100, 200].map((n) => <option key={n} value={n}>The last {n}</option>)}
          <option value={0}>All of them</option>
        </select>
        <b />
      </label>
      <div className="rp-storage">
        <span>
          <b>{fmtBytes(total)}</b> <span className="muted">in {list?.length ?? 0} {list?.length === 1 ? 'replay' : 'replays'}, in this browser only</span>
        </span>
        <button
          className="btn ghost sm danger"
          disabled={!list?.length}
          onClick={async () => { if (await confirmUi('Delete all replays in this browser? Starred ones too.', { ok: 'Delete', danger: true })) deleteAllReplays(); }}
        >
          <IconTrash size={15} />Delete all replays
        </button>
      </div>
    </section>
  );
}
