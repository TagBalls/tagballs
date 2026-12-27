/* Recently played (shared/progressLive.ts, server/recentPlays.ts): the maps of your last games on the Maps page's
   Recent tab. Each row: the map's picture, its name (to its page), the mode, when, how it went and the XP, plus the
   game's replay when this browser kept one (game/replay.ts, matched by map and end time) and its match page when it
   was saved as a game. Ten a page. */
import { useEffect, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { MODE_LABEL, type MapMode } from '../../shared/map';
import { BUILTIN_BY_ID } from '../../shared/maps';
import { MINI_BY_ID } from '../../shared/minis';
import { buildCourse, isCourseId } from '../../shared/course';
import { ordinal } from '../../shared/modeXp';
import type { RecentPlay } from '../../shared/recentPlays';
import { api } from '../lib/api';
import { listReplays, type ReplayMeta } from '../game/replay';
import { MapPreview } from './MapPreview';
import { PagedList } from './pager';
import { PER } from '../../shared/paging';
import { Link, fmtDuration } from './bits';
import { ago } from '../lib/chatTime';
import { IconMap, IconPlay } from './icons';
import './recentPlays.css';

/* map pictures: built-in and course maps here, published ones from the server once (kept for the visit) */
const defs = new Map<string, Promise<MapDef | null>>();
function loadDef(id: string): Promise<MapDef | null> {
  if (!id) return Promise.resolve(null);
  const have = BUILTIN_BY_ID[id] ?? (isCourseId(id) ? buildCourse(id, 0) : null);
  if (have) return Promise.resolve(have);
  let p = defs.get(id);
  if (!p) {
    p = api<{ map: MapDef }>(`/maps/${encodeURIComponent(id)}`).then((r) => r.map ?? null, () => null);
    defs.set(id, p);
  }
  return p;
}
function Art({ id }: { id: string }) {
  const [def, setDef] = useState<MapDef | null | undefined>(() => BUILTIN_BY_ID[id]);
  useEffect(() => {
    let dead = false;
    void loadDef(id).then((d) => !dead && setDef(d));
    return () => {
      dead = true;
    };
  }, [id]);
  return <span className="recent-art">{def ? <MapPreview def={def} maxW={132} maxH={74} /> : <IconMap size={22} />}</span>;
}

function modeName(mode: string) {
  if (mode === 'endless') return 'Endless';
  const [k, id] = mode.split(':');
  if (k === 'mini' && id) return MINI_BY_ID[id]?.name ?? 'Mini-game';
  if (k === 'party' && id) return `Party · ${MINI_BY_ID[id]?.name ?? 'round'}`;
  return MODE_LABEL[mode as MapMode] ?? mode;
}
/* how it went: Win, Loss, Draw, 2nd, 7 maps */
function resultOf(r: string): { text: string; cls: string } {
  if (r === 'w') return { text: 'Win', cls: 'win' };
  if (r === 'l') return { text: 'Loss', cls: 'loss' };
  if (r === 'd') return { text: 'Draw', cls: 'draw' };
  if (r.startsWith('p')) {
    const n = Number(r.slice(1));
    return { text: ordinal(n), cls: n === 1 ? 'win' : 'draw' };
  }
  if (r.startsWith('e')) {
    const n = Number(r.slice(1));
    return { text: `${n} ${n === 1 ? 'map' : 'maps'}`, cls: 'draw' };
  }
  return { text: '', cls: '' };
}
import { replayFor } from '../lib/replayMatch';

export function RecentPlays() {
  const [plays, setPlays] = useState<RecentPlay[] | null>(null);
  const [err, setErr] = useState('');
  const [replays, setReplays] = useState<ReplayMeta[]>([]);
  useEffect(() => {
    api<{ plays: RecentPlay[] }>('/recent').then((r) => setPlays(r.plays), (e) => {
      setErr((e as Error).message);
      setPlays([]);
    });
    listReplays().then(setReplays, () => {});
  }, []);
  if (plays === null) return <div className="skel" style={{ height: 320 }} />;
  if (!plays.length) {
    return (
      <div className="panel empty" data-testid="recent-empty">
        <span className="empty-ico"><IconMap size={26} /></span>
        <h3>No games yet</h3>
        <p>{err || 'The maps you play show up here.'}</p>
      </div>
    );
  }
  return (
    <section className="panel recent-plays" data-testid="recent-plays">
      <div className="recent-head">
        <h2>Recently played</h2>
        <span className="muted small">Your last {plays.length} {plays.length === 1 ? 'game' : 'games'}</span>
      </div>
      <ol className="recent-list">
        <PagedList
          items={plays}
          per={PER.rows}
          param="rpage"
          label="Recent games pages"
          keyOf={(p) => p.id}
          render={(p) => {
            const res = resultOf(p.result);
            const replay = replayFor(p, replays);
            const page = p.mapId && (BUILTIN_BY_ID[p.mapId] || p.mapId.startsWith('u-'));
            return (
              <li className="recent-row">
                <Art id={p.mapId} />
                <div className="recent-what">
                  {page ? <Link to={`/map/${encodeURIComponent(p.mapId)}`} className="recent-name">{p.mapName}</Link> : <span className="recent-name">{p.mapName}</span>}
                  <span className="muted small">{modeName(p.mode)} · {fmtDuration(p.ticks)} · {ago(p.at) === 'now' ? 'just now' : `${ago(p.at)} ago`}</span>
                </div>
                {res.text ? <span className={`recent-res ${res.cls}`}>{res.text}</span> : <span />}
                <span className="recent-xp">+{p.xp} XP</span>
                <span className="recent-links">
                  {replay && <Link to={`/replays/${replay}`} className="btn sm" data-testid="recent-replay"><IconPlay size={14} />Replay</Link>}
                  {p.game && <Link className="btn sm ghost" to={`/m/${p.game}`}>Match</Link>}
                  
                </span>
              </li>
            );
          }}
        />
      </ol>
    </section>
  );
}
