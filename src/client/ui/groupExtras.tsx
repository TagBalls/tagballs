/* The group page's extras (pages/Group.tsx; server: server/groups.ts):
   - PastGames: the group's recent games, newest first, 25 a page, each with its replay: this browser's own recording (lib
     replays, matched by map, score and time), else a shared one (/r/<id>), else the match page.
   - SavedSetups: save the custom game's setup (settings, map queue and rules) under a name, load one, and copy its
     link (/setup/<id>, pages/Setup.tsx), which opens a group with it or loads it into yours.
   - GravityGames: every gravity map (built-in and published), 24 a page; leaders play one, or add it to the map queue with the
     group's settings, so the queue becomes a roster where each map keeps its own. (Only the old group page: the one lobby
     has gravity maps in its Mode and Map pickers, and a queued map's own settings on its row.)
   - MinPingSelect (ui/minPing.tsx): the Minimum ping setting. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type MapEntry } from '../lib/api';
import { useMe } from '../lib/me';
import { groupAction } from '../lib/group';
import { listReplays, type ReplayMeta } from '../game/replay';
import { peekGuestId } from './online';
import { ago } from '../lib/chatTime';
import { Link } from './bits';
import { MapPreview } from './MapPreview';
import { IconCopy, IconEye, IconPlay, IconPlus } from './icons';
import { QUEUE_LABEL, queueOf, type Queue } from '../../shared/maps/queues';
import { type GroupConfig, type GroupPastGame, type GroupPrivate, type GroupView } from '../../shared/groups';
import { MAP_QUEUE_MAX, type MapQueueSettings } from '../../shared/mapQueue';
import { Pager, usePaged } from './pager';
import { PER } from '../../shared/paging';
import './groupExtras.css';

type Act = (action: string, body?: Record<string, unknown>) => Promise<unknown>;

/* ---------- past games ---------- */

/* this browser's recording of a past game: same map and score, started during it */
function localReplay(list: ReplayMeta[], g: GroupPastGame) {
  const from = g.at - Math.round((g.ticks * 1000) / 60) - 30_000;
  return list.find((r) => r.mapId === g.mapId && r.date >= from && r.date <= g.at + 5000 && r.score[0] === g.score[0] && r.score[1] === g.score[1]);
}

/* bare: no panel or title (inside the one lobby's chat card, under its Past games tab) */
export function PastGames({ view, bare }: { view: GroupView; bare?: boolean }) {
  const [past, setPast] = useState<GroupPastGame[] | null>(null);
  const [mine, setMine] = useState<ReplayMeta[]>([]);
  const top = useRef<HTMLElement>(null);
  const paged = usePaged(past, PER.rows, { param: 'xpage', anchor: top });
  const key = `${view.past?.n ?? 0}:${view.past?.last ?? 0}`;
  useEffect(() => {
    if (!view.past?.n) return setPast([]);
    let dead = false;
    api<{ past: GroupPastGame[] }>(`/groups/${view.code}/past?gid=${encodeURIComponent(peekGuestId())}`)
      .then((r) => !dead && setPast(r.past))
      .catch(() => !dead && setPast([]));
    listReplays().then((l) => !dead && setMine(l)).catch(() => {});
    return () => {
      dead = true;
    };
  }, [view.code, key]);
  if (!past) return bare ? <div className="skel" style={{ height: 120 }} /> : null;
  if (!past.length) return bare ? <p className="muted small">No past games yet.</p> : null;
  return (
    <section className={bare ? 'gx-past bare' : 'panel gx-past'} aria-label="Past games" ref={top}>
      {!bare && (
        <div className="gx-head">
          <h3>Past games</h3>
          <span className="gx-count">{past.length}</span>
        </div>
      )}
      <ol className="gx-past-list">
        {paged.shown.map((g) => {
          const local = localReplay(mine, g);
          const red = g.players.filter((p) => p.team === 1), blue = g.players.filter((p) => p.team === 2);
          return (
            <li key={`${g.at}:${g.mapId}`} className="gx-past-row" data-testid="past-game">
              <span className="gx-past-map">
                <b>{g.map}</b>
                <span className="gx-past-sub">{QUEUE_LABEL[g.mode as Queue] ?? g.mode} · {g.kind === 'public' ? 'Public game' : 'Custom game'} · {ago(g.at)}</span>
              </span>
              <span className={`gx-score w${g.winner}`} aria-label={`Red ${g.score[0]}, Blue ${g.score[1]}`}>
                <span className="r">{g.score[0]}</span>
                <span className="dash">–</span>
                <span className="b">{g.score[1]}</span>
              </span>
              <span className="gx-past-who">
                <span className="r">{red.map((p) => p.name).join(', ') || '–'}</span>
                <span className="b">{blue.map((p) => p.name).join(', ') || '–'}</span>
              </span>
              <span className="gx-past-go">
                {local ? (
                  <Link to={`/replays/${local.id}`} className="btn sm" title="Recorded in this browser"><IconPlay size={13} />Replay</Link>
                ) : g.replay ? (
                  <Link to={`/r/${g.replay}`} className="btn sm" title="A shared replay"><IconPlay size={13} />Replay</Link>
                ) : null}
                {g.game ? <Link to={`/m/${g.game}`} className="btn sm ghost"><IconEye size={14} />Match</Link> : null}
              </span>
            </li>
          );
        })}
      </ol>
      <Pager info={paged.info} onPage={paged.setPage} label="Past game pages" className="tight" testId="group-past-pager" />
    </section>
  );
}

/* ---------- saved setups ---------- */

const setupLink = (id: string) => `${location.origin}/setup/${id}`;

function CopyButton({ text, label = 'Copy link' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn sm ghost" onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>
      <IconCopy size={14} />
      {done ? 'Copied' : label}
    </button>
  );
}

export function SavedSetups({ view, runs, act }: { view: GroupView; runs: boolean; act: Act }) {
  const me = useMe();
  const [name, setName] = useState('');
  const [saved, setSaved] = useState('');
  const [err, setErr] = useState('');
  const [mine, setMine] = useState<GroupConfig[] | null>(null);
  useEffect(() => {
    if (me && runs) api<{ configs: GroupConfig[] }>('/groups/configs').then((r) => setMine(r.configs)).catch(() => setMine([]));
  }, [me?.id, runs, saved]);
  const save = async () => {
    setErr('');
    try {
      const r = await groupAction<{ id: string }>('config', { op: 'save', name: name.trim() });
      setSaved(r.id);
      setName('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const list = view.configs ?? [];
  const others = (mine ?? []).filter((c) => !list.some((x) => x.id === c.id));
  return (
    <section className="gx-setups" aria-label="Saved setups">
      <div className="gx-head">
        <h3>Saved setups</h3>
      </div>
      <form
        className="gx-save"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void save();
        }}
      >
        <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="Name this setup" aria-label="Setup name" data-testid="setup-name" />
        <button className="btn sm" disabled={!name.trim()}>Save</button>
      </form>
      {err && <p className="err small">{err}</p>}
      {saved && (
        <div className="gx-saved" data-testid="setup-link">
          <input readOnly value={setupLink(saved)} onFocus={(e) => e.target.select()} aria-label="Setup link" />
          <CopyButton text={setupLink(saved)} />
        </div>
      )}
      {list.length > 0 && (
        <ul className="gx-setup-list">
          {list.map((c) => (
            <li key={c.id}>
              <b>{c.name}</b>
              <span className="gx-fill" />
              {runs && <button type="button" className="btn sm" onClick={() => void act('config', { op: 'load', id: c.id })}>Load</button>}
              <CopyButton text={setupLink(c.id)} />
            </li>
          ))}
        </ul>
      )}
      {runs && others.length > 0 && (
        <label className="gx-mine">
          Yours
          <select value="" onChange={(e) => e.target.value && void act('config', { op: 'load', id: e.target.value })}>
            <option value="">Load one of yours</option>
            {others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      )}
    </section>
  );
}

/* ---------- gravity games ---------- */

/* the group's settings for a roster entry: what the custom game would play now */
function entrySettings(p: GroupPrivate): MapQueueSettings {
  return { timeLimitMin: p.timeLimitMin, capLimit: p.capLimit, mercy: p.mercy, teamSize: p.teamSize, gravityStyle: p.gravityStyle, ...(p.rules ? { rules: p.rules } : {}) };
}

export function GravityGames({ view, runs, act }: { view: GroupView; runs: boolean; act: Act }) {
  const [maps, setMaps] = useState<MapEntry[] | null>(null);
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    api<{ maps: MapEntry[] }>('/maps').then((r) => setMaps(r.maps)).catch(() => setMaps([]));
  }, []);
  const grav = useMemo(() => {
    const list = (maps ?? []).filter((m) => queueOf(m) === 'gravity');
    /* built-in first, then the best rated */
    return list.sort((a, b) => Number(b.builtin) - Number(a.builtin) || (b.quality ?? 0) - (a.quality ?? 0) || a.name.localeCompare(b.name));
  }, [maps]);
  const paged = usePaged(grav, PER.cards, { param: 'gvpage', anchor: top });
  if (!maps) return <section className="panel gx-grav"><div className="skel" style={{ height: 160 }} /></section>;
  if (!grav.length) return null;
  const queued = view.priv.queue?.maps.length ?? 0;
  return (
    <section className="panel gx-grav" aria-label="Gravity games" ref={top}>
      <div className="gx-head">
        <h3>Gravity games</h3>
        <span className="gx-count">{grav.length}</span>
      </div>
      <div className="gx-grav-grid">
        {paged.shown.map((m) => {
          const now = view.priv.mapId === m.id;
          return (
            <div key={m.id} className={`gx-grav-card${now ? ' on' : ''}`} data-testid="grav-card">
              <span className="gx-grav-pic"><MapPreview def={m} maxW={150} maxH={84} /></span>
              <span className="gx-grav-name">
                <b>{m.name}</b>
                <span>{m.builtin ? 'TagBalls' : m.author ? `by ${m.author}` : ''}</span>
              </span>
              {runs && (
                <span className="gx-grav-acts">
                  <button type="button" className="btn sm" disabled={now} onClick={() => void act('settings', { mode: 'private', priv: { mapId: m.id, list: null } })}>
                    <IconPlay size={13} />{now ? 'Picked' : 'Play'}
                  </button>
                  <button type="button" className="btn sm ghost" title="Add to the map queue with the settings above" disabled={queued >= MAP_QUEUE_MAX} onClick={() => void act('queue', { op: 'add', map: m.id, settings: entrySettings(view.priv) })}>
                    <IconPlus size={13} />Queue
                  </button>
                </span>
              )}
            </div>
          );
        })}
      </div>
      <Pager info={paged.info} onPage={paged.setPage} label="Gravity map pages" className="tight" testId="group-grav-pager" />
    </section>
  );
}

export { MinPingSelect } from './minPing';
