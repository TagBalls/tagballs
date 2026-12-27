/* One map: a big picture, what's on it, how it plays (plays, win split, length, caps), the best players on it, and
   your own record. Reached from the Maps page. */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { HashText, MapTagChips, shownTags } from '../ui/mapTags';
import { mapTags, tagLabel } from '../../shared/mapTags';
import type { MapDef } from '../../shared/map';
import { modeNameOf } from '../../shared/minis';
import { CAPTURE_LABEL, CAPTURE_LIVE, flagKind } from '../../shared/captureLive';
import { api, createPrivateGame } from '../lib/api';
import { markCourseTrip } from '../lib/courseTrip';
import { creditLine, makerLine, mapInfo, withLine } from '../lib/mapInfo';
import { useMe } from '../lib/me';
import { goBack, navigate, previousPath } from '../lib/router';
import { plainClick } from '../lib/navClick';
import { Flair, Link } from '../ui/bits';
import { Coin } from '../ui/storebits';
import { Pager, usePaged } from '../ui/pager';
import { PER } from '../../shared/paging';
import { IconBrush, IconExpand, IconPlay, IconPlus, IconTrash } from '../ui/icons';
import { templateLink } from '../editor/templateFor';
import { t as ts } from '../../i18n/t/site';
import { MapPreview } from '../ui/MapPreview';
/* the whole map, big (ui/mapViewer.tsx): its code loads when it first opens */
const MapViewer = lazy(() => import('../ui/mapViewer'));
import { AddToList, FavButton } from '../ui/mapLists';
import { castVote, VoteButtons } from '../ui/RateMap';
import type { MapRating } from '../lib/api';
import { DownloadTbmapButton, SaveOfflineButton } from '../ui/offline';
import { SuggestButton } from '../ui/groupSuggest';

import { BUILTIN_BY_ID } from '../../shared/maps';
import { ReportMapButton } from '../ui/ReportMap';
import { mapLoaded } from '../lib/seo';
import { MapVersions, QualityBadge } from '../ui/MapVersions';
import { MapWeightBadge } from '../ui/mapWeight';
import { ClassicGameBadge } from '../ui/ClassicGameBadge';
import { MapPowerupsLine } from '../ui/mapPowerupsLine';
import { MapRulesLine } from '../ui/gameRules';
import { MapVisibilityControl, VisibilityBadge } from '../ui/visibility';
import type { MapVisibility } from '../../shared/mapVisibility';
import { Clean } from '../lib/cleanText';
import '../ui/stats.css';
import './mapPage.css';
import { RunRecords } from '../ui/runRecords';
import { RotationTag, VersionPicker } from '../ui/mapPin';
import { fmtClear, type MapClear, type MapPinInfo, type PinVersion } from '../../shared/mapPin';
import { MAP_PIN_ON } from '../../shared/mapPinLive';
import { NominateBox } from '../ui/mapNominate';
import { alertUi, confirmUi, promptUi } from '../ui/confirmUi';
import { MapBadges, MapStatsPanel } from '../ui/mapStatsPanel';
import type { MapListStats, Places } from '../../shared/mapStats';

interface Stats extends MapListStats {
  plays: number;
  lastPlayed: number | null;
  games: number;
  avgSeconds: number;
  redWins: number;
  blueWins: number;
  ties: number;
  avgCaps: number;
  leaders: { name: string; displayName: string | null; flair: string | null; games: number; wins: number; caps: number; returns: number }[];
  mine: { games: number; wins: number; caps: number; returns: number } | null;
  test: MapTest | null;
  /* published maps: whether it can be in the hot maps trials, and why not */
  eligible?: { ok: boolean; why?: string };
  favs: number;
  lists: number;
  comments: number;
  /* the Maps page's numbers (server/mapPlaces.ts, shared/mapStats.ts): plays this week and the week before, players,
     heat, Popular's and Top rated's rules met, its place in each list and the badges it earned; updated (published) */
  week?: number;
  updated?: number;
  places?: Places;
}

/* a map in the hot maps trials (server: maptests.ts) */
interface MapTest {
  status: 'waiting' | 'testing' | 'hot' | 'retired' | 'off' | 'added';
  veto?: boolean;
  plays: number;
  skips: number;
  likes: number;
  dislikes: number;
  /* ratings from players who played a whole game of it, and the score they make (0 to 1) */
  counted?: { n: number; likes: number; meh: number; dislikes: number; score: number };
}
/* a map that credits someone else: the royalty split (server: mapCredit.ts) */
interface Credit { name: string; url?: string; keep: number; claimed: string | null; held: number }

/* a per-browser open/closed choice (wrapped: storage can be off) */
const kept = (k: string) => {
  try {
    return localStorage.getItem(k) === '1';
  } catch {
    return false;
  }
};
const keep = (k: string, v: boolean) => {
  try {
    localStorage.setItem(k, v ? '1' : '0');
  } catch {
    /* not kept */
  }
};

const ago = (t: number) => {
  const s = Math.max(1, Math.round((Date.now() - t) / 1000));
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};

export default function MapPage({ id }: { id: string }) {
  const me = useMe();
  const [def, setDef] = useState<MapDef | null | undefined>(undefined);
  const [added, setAdded] = useState<number | null>(null);
  const [fav, setFav] = useState({ favs: 0, myFav: false });
  /* More (the rest of the actions) and Map details: open or closed as this browser left them */
  const [more, setMoreRaw] = useState(() => kept('tb.map.more'));
  const setMore = (v: boolean) => (setMoreRaw(v), keep('tb.map.more', v));
  const [manage, setManageRaw] = useState(() => kept('tb.map.manage'));
  const setManage = (v: boolean) => (setManageRaw(v), keep('tb.map.manage', v));
  const [details, setDetailsRaw] = useState(() => kept('tb.map.details'));
  const setDetails = (v: boolean) => (setDetailsRaw(v), keep('tb.map.details', v));
  const [rating, setRating] = useState<MapRating | null>(null);
  const [paid, setPaid] = useState<{ n: number; at: number } | null>(null);
  useEffect(() => {
    if (!paid) return;
    const t = setTimeout(() => setPaid(null), 1900);
    return () => clearTimeout(t);
  }, [paid]);
  const [featured, setFeatured] = useState(false);
  const [stats, setStats] = useState<Stats | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [vis, setVis] = useState<{ v: MapVisibility; own: boolean } | null>(null);
  const [isPrivate, setIsPrivate] = useState(false);
  /* its editors (mapShares.ts), named in the byline: "With Ann and Bo" */
  const [withNames, setWith] = useState<string[]>([]);
  const [credit, setCredit] = useState<Credit | null>(null);
  const [earned, setEarned] = useState<{ coins: number; plays: number } | null>(null);
  /* rotation versions (server/mapPins.ts): the pin, the versions, the one shown and the pinned map (for the diff) */
  const [pin, setPin] = useState<{ pin: MapPinInfo; versions: PinVersion[]; shown: number; rotDef: MapDef } | null>(null);
  const [takenDown, setTakenDown] = useState(false);
  /* a built-in map an admin archived (it still opens, and says so) or deleted (no page): server/builtinRemoved.ts */
  const [removed, setRemoved] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [gone, setGone] = useState<{ by: string; at: number } | null>(null);
  /* the clear the shown version was published with (server/mapClears.ts) */
  const [cleared, setCleared] = useState<MapClear | null>(null);
  /* a course whose maker has not cleared it (server/clearFirst.ts pageClear) */
  const [uncleared, setUncleared] = useState(false);
  /* (and Play alone can clear it: its maker gets Clear it) */
  const [clearRun, setClearRun] = useState(false);
  useEffect(() => {
    setIsPrivate(false);
    setPin(null);
    api<{ map: MapDef; created?: number | null; up?: number; down?: number; meh?: number; score?: number; myVote?: -1 | 0 | 1 | 2; plays?: number; favs?: number; myFav?: boolean; featured?: boolean; visibility?: MapVisibility; own?: boolean; with?: string[]; credit?: Credit; earned?: { coins: number; plays: number }; pin?: MapPinInfo; versions?: PinVersion[]; shown?: number; takenDown?: boolean; cleared?: MapClear; uncleared?: boolean; clearRun?: boolean; archived?: boolean; deleted?: { by: string; at: number } }>(`/maps/${encodeURIComponent(id)}${MAP_PIN_ON ? '?v=rotation' : ''}`)
      .then((r) => {
        setDef(r.map);
        setRemoved(!!r.archived);
        setDeleted(false);
        setGone(r.deleted ?? null);
        setPin(MAP_PIN_ON && r.pin && r.versions && r.shown !== undefined ? { pin: r.pin, versions: r.versions, shown: r.shown, rotDef: r.map } : null);
        setTakenDown(!!r.takenDown);
        setCleared(r.cleared ?? null);
        setUncleared(!!r.uncleared);
        setClearRun(!!r.clearRun);
        setCredit(r.credit ?? null);
        setEarned(r.earned ?? null);
        setWith(Array.isArray(r.with) ? r.with : []);
        setVis(r.visibility ? { v: r.visibility, own: !!r.own } : null);
        mapLoaded(r.map);
        setAdded(r.created ?? null);
        setFav({ favs: r.favs ?? 0, myFav: !!r.myFav });
        setRating({ up: r.up ?? 0, down: r.down ?? 0, meh: r.meh ?? 0, score: r.score ?? 0, myVote: r.myVote ?? 0, plays: r.plays ?? 0, featured: !!r.featured, favs: r.favs ?? 0, myFav: !!r.myFav });
        setFeatured(!!r.featured);
      })
      .catch((e) => {
        setIsPrivate((e as Error).message === 'This map is private.');
        setDeleted((e as Error).message === 'This map was deleted.');
        setDef(null);
      });
    api<Stats>(`/maps/${encodeURIComponent(id)}/stats`).then(setStats).catch(() => {});
  }, [id, me?.id]);
  const info = useMemo(() => (def ? mapInfo(def) : null), [def]);
  /* the map viewer, open while the address says ?view=1 (a link to it opens it); zooming adds nothing to history */
  const viewParam = () => new URLSearchParams(location.search).get('view') === '1';
  const [viewing, setViewingRaw] = useState(viewParam);
  useEffect(() => setViewingRaw(viewParam()), [id]);
  const setViewing = (on: boolean) => {
    setViewingRaw(on);
    const u = new URL(location.href);
    if (on) u.searchParams.set('view', '1');
    else u.searchParams.delete('view');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  };
  const heroArt = useRef<HTMLDivElement>(null);

  if (def === undefined) return <div className="page"><p className="muted">Loading map…</p></div>;
  if (deleted) return null;
  if (!def || !info) {
    return (
      <div className="page narrow">
        <div className="panel games-empty">
          {isPrivate ? <><b>This map is private.</b><span className="muted small">Only its maker can open it.</span></> : <b>No such map.</b>}
          <Link to="/maps" className="btn sm">All maps</Link>
        </div>
      </div>
    );
  }
  /* another saved version: previewed here, and what Play and Remix use */
  const pickVersion = async (v: number) => {
    if (!pin || v === pin.shown) return;
    try {
      const r = await api<{ map: MapDef; cleared?: MapClear }>(`/maps/${encodeURIComponent(id)}?v=${v}`);
      setDef(r.map);
      setCleared(r.cleared ?? null);
      setPin({ ...pin, shown: v });
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const decided = stats ? stats.redWins + stats.blueWins + stats.ties : 0;
  const pct = (n: number) => (decided ? Math.round((n / decided) * 100) : 0);
  /* Delete (server/mapDelete.ts): its maker or staff; kept, so an admin can put it back */
  const canDelete = def.id.startsWith('u-') && !gone && (!!vis?.own);
  const manager = !!me && (!!vis?.own || me.name === def.author);
  const remove = async () => {
    if (!(await confirmUi(`Delete ${def.name}? It leaves every map list and its page stops opening. Its plays, ratings and records are kept.`, { ok: 'Delete', danger: true }))) return;
    setBusy(true);
    try {
      await api(`/maps/${encodeURIComponent(def.id)}/delete`, { method: 'POST' });
      navigate('/maps');
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  const restore = async () => {
    setBusy(true);
    try {
      await api(`/maps/${encodeURIComponent(def.id)}/restore`, { method: 'POST' });
      setGone(null);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const play = async () => {
    setBusy(true);
    try {
      const code = await createPrivateGame({ mapId: def.id, ...(pin ? { version: pin.shown } : {}) });
      /* (a course map's run comes back here, lib/courseTrip.ts) */
      markCourseTrip(code);
      navigate(`/g/${code}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="page map-page">
      {/* back where you came from (your favorites, a list, a profile), else the Maps page */}
      {(() => {
        const prev = previousPath();
        const ok = prev && !prev.startsWith('/map/') && !prev.startsWith('/play') && !prev.startsWith('/g/');
        return (
          <a href={ok ? prev! : '/maps'} className="back-link" onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); if (ok) goBack('/maps'); else navigate('/maps'); }}>
            ← {ok ? 'Back' : 'Maps'}
          </a>
        );
      })()}
      <section className="panel map-hero">
        <div className="map-hero-art" ref={heroArt}>
          <button type="button" className="map-hero-open" aria-label="View the whole map" data-testid="map-view-open" onClick={() => setViewing(true)}>
            <MapPreview def={def} maxW={560} maxH={300} />
            <span className="map-hero-expand" aria-hidden><IconExpand size={16} /></span>
          </button>
        </div>
        {viewing && (
          <Suspense fallback={null}>
            <MapViewer def={def} name={def.name} thumb={heroArt.current?.querySelector('canvas') ?? null} onClose={() => setViewing(false)} />
          </Suspense>
        )}
        <div className="map-hero-text">
          { }
          <div className="mq-head">
            <span className="eyebrow">{CAPTURE_LIVE && flagKind(def.mode) && !def.gravity ? `${CAPTURE_LABEL} · ${flagKind(def.mode)}` : modeNameOf(def)}</span>
            {pin && pin.shown === pin.pin.version ? <RotationTag /> : <VisibilityBadge v={vis?.v} />}
            {/* the badges it earned (Top rated, Hot, Popular, New), each saying why on hover */}
            {stats && <MapBadges m={{ ...stats, ...(rating ?? {}), created: added ?? undefined, builtin: !def.id.startsWith('u-') }} />}
          </div>
          <h1><HashText def={def} text={def.name} /></h1>
          {(() => {
            const by = makerLine(def);
            /* a course's clear, inline (server/clearFirst.ts): "Cleared in 0:42" by its maker, "Cleared by Ann in 0:42" by a
               co-editor, else "Not cleared by its maker yet" (its maker gets Clear it) */
            return (
              <span className="muted">
                {[by ? `by ${by}` : def.id.startsWith('u-') ? '' : 'by TagBalls', withLine(withNames)].filter(Boolean).join(' ')}
                {cleared && <span data-testid="map-cleared"> · {cleared.by === by ? ts('site.mapPage.clearedIn', { t: fmtClear(cleared.ticks) }) : ts('site.mapPage.clearedBy', { name: cleared.by, t: fmtClear(cleared.ticks) })}</span>}
                {!cleared && uncleared && (
                  <span data-testid="map-uncleared">
                    {' · '}{ts('site.mapPage.notCleared')}
                    {vis?.own && clearRun && <> · <Link to={`/course/clear?map=${encodeURIComponent(def.id)}`} data-testid="map-clear-it">{ts('site.mapPage.clearIt')}</Link></>}
                  </span>
                )}
              </span>
            );
          })()}
          {/* (#words in the name and description are tags too: links, ui/mapTags.tsx HashText) */}
          {def.description && <p><HashText def={def} text={def.description} /></p>}
          {/* tags (shared/mapTags.ts): each opens the Maps page with that tag; not the mode's own, the eyebrow says it */}
          <MapTagChips def={def} tags={mapTags(def).filter((t) => t !== (def.mode ?? 'ctf'))} />
          <div className="map-actions">
            { }
            {(!removed) && <button className="btn primary" disabled={busy} onClick={play}><IconPlay size={15} />Play</button>}
            <Link to={`/editor?from=${encodeURIComponent(def.id)}${pin && !pin.versions.find((v) => v.id === pin.shown)?.latest ? `&version=${pin.shown}` : ''}`} className="btn"><IconBrush size={15} />Remix</Link>
            {/* a new map from this mode's template, not a copy (editor/templateFor.ts; Remix copies) */}
            <Link to={templateLink(def)} className="btn" data-testid="map-make-like" data-tip={ts('site.mapPage.makeLikeTip')}><IconPlus size={15} />{ts('site.mapPage.makeLike')}</Link>
            <FavButton mapId={def.id} favs={fav.favs} myFav={fav.myFav} onChange={setFav} onError={setErr} />
            <button type="button" className={`btn ghost map-more-btn${more ? ' on' : ''}`} aria-expanded={more} onClick={() => setMore(!more)} data-testid="map-more">More</button>
            {rating && !removed && <VoteButtons rating={rating} signedIn={!!me} own={!!vis?.own} onVote={(v) => void castVote(def.id, rating, v, setRating, setErr, (n) => setPaid({ n, at: Date.now() }))} />}
            {paid && <span key={paid.at} className="vote-thanks" data-testid="vote-coins">+{paid.n} TagCoins</span>}
          </div>
          {/* the rest of the map's actions, one click deeper */}
          {more && (
            <div className="map-actions map-more" data-testid="map-more-actions">
              {!removed && <AddToList mapId={def.id} small={false} />}
              {!removed && <SuggestButton mapId={def.id} small={false} onError={setErr} />}
              {/* keep it on this device for offline play (built-in maps always are), or as a file (ui/offline.tsx) */}
              {def.id.startsWith('u-') && <SaveOfflineButton def={def} mine={!!vis?.own} />}
              <DownloadTbmapButton def={def} label="Download map file" />
              <ReportMapButton mapId={def.id} mapName={def.name} badge />
              
              {canDelete && <button className="btn map-del" disabled={busy} onClick={() => void remove()} data-testid="map-delete"><IconTrash size={15} />Delete</button>}
            </div>
          )}
          {gone && (
            <p className="map-pu-line small" data-testid="map-deleted-note">
              {gone.by} deleted this map {new Date(gone.at).toLocaleDateString()}. Only admins can open it.{' '}
              <button className="link" disabled={busy} onClick={() => void restore()} data-testid="map-restore">Put it back</button>
            </p>
          )}
          {err && <p className="err small">{err}</p>}
          {pin && (
            <VersionPicker
              id={def.id}
              pin={pin.pin}
              versions={pin.versions}
              shown={pin.shown}
              def={def}
              rotDef={pin.rotDef}
              maker={!!me && me.name === def.author}
              staff={false}
              onPick={(v) => void pickVersion(v)}
              onPromoted={(p) => setPin({ ...pin, pin: p, rotDef: def, versions: pin.versions.map((x) => ({ ...x, pinned: x.id === p.version })) })}
            />
          )}
          {takenDown && <p className="map-pu-line small" data-testid="taken-down">Staff archived this map. Only its maker and admins can open it.</p>}
          {/* an archived built-in says so to everyone (staff find its switch under Manage) */}
          {!!BUILTIN_BY_ID[def.id] && !manager && null}
          {/* a trial's progress, for everyone (its maker finds it under Manage) */}
          {!manager && stats && def.id.startsWith('u-') && (!vis || vis.v === 'public' || stats.test) && (
            <MapTesting id={def.id} test={stats.test} eligible={stats.eligible} mine={false} onChange={(test) => setStats({ ...stats, test })} />
          )}
        </div>
      </section>

      { }
      {earned && (
        <p className="map-earned small muted" data-testid="map-earned">
          Earned from this map: <Coin size={12} /> <b>{earned.coins.toLocaleString()}</b> TagCoins · {earned.plays.toLocaleString()} {earned.plays === 1 ? 'play' : 'plays'} by others · <Link to="/learn">How</Link>
        </p>
      )}
      { }
      {manager && (
        <details className="panel map-details map-manage" open={manage} onToggle={(e) => (e.currentTarget.open !== manage ? setManage(e.currentTarget.open) : undefined)} data-testid="map-manage">
          <summary>Manage</summary>
          <div className="map-details-body">
            {!!BUILTIN_BY_ID[def.id] && null}
            {vis && (vis.own || !!me?.admin) && !(takenDown && !me?.admin) && (
              <MapVisibilityControl
                id={def.id}
                locked={MAP_PIN_ON && !me?.admin && vis.v !== 'private' ? { opts: ['private'], why: 'Shared maps can’t go private.' } : undefined}
                value={vis.v}
                onChange={(v) => {
                  setVis({ ...vis, v });
                  /* leaving public ends a Quick Play test */
                  api<Stats>(`/maps/${encodeURIComponent(id)}/stats`).then(setStats).catch(() => {});
                }}
              />
            )}
            {stats && def.id.startsWith('u-') && (!vis || vis.v === 'public' || stats.test) && (
              <MapTesting id={def.id} test={stats.test} eligible={stats.eligible} mine={!!me && (me.name === def.author)} onChange={(test) => setStats({ ...stats, test })} />
            )}
            {/* Nominate for rotation (ui/mapNominate.tsx: its maker and editors, behind GROUP_NOM_ON) */}
            {def.id.startsWith('u-') && <NominateBox id={def.id} />}
            
          </div>
        </details>
      )}

      { }
      <details className="panel map-details" open={details} onToggle={(e) => (e.currentTarget.open !== details ? setDetails(e.currentTarget.open) : undefined)} data-testid="map-details">
        <summary>Map details</summary>
        <div className="map-details-body">
          <p className="muted">
            {[creditLine(def), withLine(withNames), info.size, `${info.w}×${info.h}`].filter(Boolean).join(' · ')}
            {added ? ` · Added ${new Date(added).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}
          </p>
          <div className="mq-head">
            <QualityBadge def={def} />
            <MapWeightBadge def={def} />
            <ClassicGameBadge def={def} word="Classic" />
            {/* the maker's Classic setting (MapDef.classic): kept to what the classic game has */}
            {def.classic && <span className="pill gray" data-testid="classic-setting" title="Classic: its maker keeps it to what the classic game has">Classic</span>}
          </div>
          {credit && <CreditNote id={def.id} credit={credit} staff={false} onChange={setCredit} />}
          {/* what's in it, less what a tag already says ("Portals" twice) */}
          {(() => {
            const said = new Set(shownTags(def).shown.map((t) => tagLabel(t).toLowerCase()));
            const fs = info.features.filter((f) => !said.has(f.toLowerCase()));
            return fs.length > 0 && (
              <div className="lobby-map-tags">
                {fs.map((f) => <span key={f}>{f}</span>)}
              </div>
            );
          })()}
          <MapPowerupsLine def={def} />
          {/* what the map plays differently (ui/gameRules.tsx) */}
          <MapRulesLine def={def} />
          {/* Unclaimed powerups change (MapDef.puReroll): off unless the map turns it on */}
          {def.puReroll === true && <p className="map-pu-line small" data-testid="pu-reroll-on">Unclaimed powerups change: an orb nobody takes turns into another powerup after the respawn time.</p>}
        </div>
      </details>

      {stats && (
        <>
          {/* every number it has (ui/mapStatsPanel.tsx): plays, this week, players, favorites, how liked; dates and the
              rest as a line; where it stands in Popular, Hot and Top rated */}
          <MapStatsPanel s={{ ...stats, ...(rating ? { up: rating.up, down: rating.down, meh: rating.meh } : {}), favs: fav.favs, created: added ?? undefined, builtin: !def.id.startsWith('u-') }} />

          {decided > 0 && (
            <section className="panel map-split">
              <div className="map-split-head">
                <b className="red">Red {pct(stats.redWins)}%</b>
                {stats.ties > 0 && <span className="muted small">{pct(stats.ties)}% ties</span>}
                <b className="blue">Blue {pct(stats.blueWins)}%</b>
              </div>
              <div className="map-split-bar" role="img" aria-label={`Red wins ${pct(stats.redWins)}%, blue wins ${pct(stats.blueWins)}%`}>
                <i className="r" style={{ width: `${pct(stats.redWins)}%` }} />
                <i className="t" style={{ width: `${pct(stats.ties)}%` }} />
                <i className="b" style={{ width: `${pct(stats.blueWins)}%` }} />
              </div>
              <span className="muted small">{decided} saved {decided === 1 ? 'game' : 'games'}</span>
            </section>
          )}

          {/* the best players here, and your own record: each only when there is one */}
          {(stats.leaders.length > 0 || !!(me && stats.mine)) && (
          <div className={`map-two${stats.leaders.length > 0 && me && stats.mine ? '' : ' one'}`}>
            {stats.leaders.length > 0 && (
            <section className="panel map-leaders">
              <h2>Best on this map <Link to={`/stats/map/${encodeURIComponent(def.id)}`} className="map-all-stats">All stats</Link></h2>
                <table className="stats">
                  <thead><tr><th>Player</th><th>Caps</th><th>Wins</th><th>Returns</th><th>Games</th></tr></thead>
                  <tbody>
                    {stats.leaders.map((l) => (
                      <tr key={l.name}>
                        <td><Link to={`/u/${encodeURIComponent(l.name)}`} className="end-who"><Flair id={l.flair} size={14} /> {l.displayName || l.name}</Link></td>
                        <td>{l.caps}</td><td>{l.wins}</td><td>{l.returns}</td><td>{l.games}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
            </section>
            )}
            {me && stats.mine && (
            <section className="panel map-mine">
              <h2>You here</h2>
                <div className="map-mine-grid">
                  <div><b>{stats.mine.games}</b><span>Games</span></div>
                  <div><b>{Math.round((stats.mine.wins / stats.mine.games) * 100)}%</b><span>Wins</span></div>
                  <div><b>{stats.mine.caps}</b><span>Caps</span></div>
                  <div><b>{stats.mine.returns}</b><span>Returns</span></div>
                </div>
            </section>
            )}
          </div>
          )}
        </>
      )}
      {/* gravity maps: run records and ghosts (ui/runRecords.tsx) */}
      <RunRecords def={def} />
      <MapVersions def={def} onRestored={(map) => setDef(map)} hideEmpty />
      <MapComments id={def.id} />
    </div>
  );
}

interface MapComment { id: number; body: string; at: number; user: { name: string; displayName: string | null; flair: string | null }; mine: boolean }

/* What people say about the map. Signed in: write one; yours (and, for the maker, any on their map) can be removed. */
function MapComments({ id }: { id: string }) {
  const me = useMe();
  const [list, setList] = useState<MapComment[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    api<{ comments: MapComment[] }>(`/maps/${encodeURIComponent(id)}/comments`).then((r) => live && setList(r.comments)).catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, [id, me?.id]);
  const post = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setErr('');
    try {
      setList((await api<{ comments: MapComment[] }>(`/maps/${encodeURIComponent(id)}/comments`, { method: 'POST', body: { body: text } })).comments);
      setText('');
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const remove = async (cid: number) => {
    try {
      setList((await api<{ comments: MapComment[] }>(`/maps/${encodeURIComponent(id)}/comments/${cid}`, { method: 'DELETE' })).comments);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  /* someone else's comment: a copy goes to the moderators' queue (comments.ts reportComment) */
  const [reported, setReported] = useState<Set<number>>(new Set());
  const report = async (cid: number) => {
    if (!(await confirmUi('Report this comment to the TagBalls team?', { ok: 'Report' }))) return;
    try {
      await api(`/maps/${encodeURIComponent(id)}/comments/${cid}/report`, { method: 'POST', body: {} });
      setReported((s) => new Set(s).add(cid));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const top = useRef<HTMLUListElement>(null);
  const paged = usePaged(list, PER.rows, { param: 'cpage', reset: id, anchor: top });
  /* a visitor and no comments: nothing to show */
  if (!me && (!list || !list.length)) return null;
  return (
    <section className="panel map-comments">
      <h2>Comments{list && list.length > 0 && <span className="muted"> {list.length}</span>}</h2>
      {me ? (
        <form className="map-comment-form" onSubmit={(e) => { e.preventDefault(); void post(); }}>
          <textarea value={text} maxLength={500} rows={2} placeholder="What did you think?" aria-label="Your comment" onChange={(e) => setText(e.target.value)} />
          <button className="btn sm primary" disabled={busy || !text.trim()}>Post</button>
        </form>
      ) : (
        <p className="muted small"><Link to="/account">Sign in</Link> to comment.</p>
      )}
      {err && <p className="err small">{err}</p>}
      {!list ? (
        <div className="skel" style={{ height: 60 }} />
      ) : list.length === 0 ? (
        <p className="muted small">No comments yet.</p>
      ) : (
        <>
        <ul className="map-comment-list" ref={top}>
          {paged.shown.map((c) => (
            <li key={c.id}>
              <div className="map-comment-head">
                <Flair id={c.user.flair} size={14} />
                <Link to={`/u/${encodeURIComponent(c.user.name)}`} className="map-comment-who">{c.user.displayName || c.user.name}</Link>
                <span className="muted small">{ago(c.at)}</span>
                {me && c.user.name !== me.name && <button className="btn sm ghost map-comment-x map-comment-report" data-testid="map-comment-report" disabled={reported.has(c.id)} onClick={() => void report(c.id)}>{reported.has(c.id) ? 'Reported' : 'Report'}</button>}
                {c.mine && <button className="btn sm ghost map-comment-x" onClick={() => void remove(c.id)}>Remove</button>}
              </div>
              <p><Clean text={c.body} /></p>
            </li>
          ))}
        </ul>
        <Pager info={paged.info} onPage={paged.setPage} label="Comment pages" className="tight" />
        </>
      )}
    </section>
  );
}

/* Hot maps (server/maptests.ts): anyone sees how its trial is going; the maker leaves or rejoins. */
function MapTesting({ id, test, eligible, mine, onChange }: { id: string; test: MapTest | null; eligible?: Stats['eligible']; mine: boolean; onChange: (t: MapTest | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const on = !test?.veto && (test?.status === 'waiting' || test?.status === 'testing' || test?.status === 'hot');
  if (!mine && !on && test?.status !== 'added') return null;
  const set = async (want: boolean) => {
    setBusy(true);
    setErr('');
    try {
      onChange((await api<{ test: MapTest | null }>(`/maps/${encodeURIComponent(id)}/test`, { method: 'POST', body: { on: want } })).test);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const label = !test ? 'Hot maps' : test.veto ? 'Out of public games' : ({ waiting: 'Waiting for a trial', testing: 'On trial in public games', hot: 'Hot map: in the rotation', retired: 'Trial ended', off: 'Not in trials', added: 'In the public rotation' } as const)[test.status];
  const c = test?.counted;
  return (
    <div className={`map-test panel${on ? ' on' : ''}`}>
      <div className="map-test-head">
        <b>{label}</b>
        {mine && test?.status !== 'added' && !test?.veto && (
          <button className={`btn sm${on ? ' ghost' : ' primary'}`} disabled={busy || (!on && !!eligible && !eligible.ok)} onClick={() => set(!on)}>{on ? 'Leave trials' : 'Join trials'}</button>
        )}
      </div>
      {test && c && (test.status === 'testing' || test.status === 'hot') ? (
        <span className="muted small">
          {c.n ? `Score ${Math.round(c.score * 100)} from ${c.n} ${c.n === 1 ? 'rating' : 'ratings'} by players who played it in full` : 'No ratings from full games yet'}
          {test.status === 'testing' ? ` · ${test.plays} ${test.plays === 1 ? 'game' : 'games'} · ${test.skips} skipped` : ''}
        </span>
      ) : test?.status === 'waiting' ? (
        <span className="muted small">Public games try new maps in turn, oldest first.</span>
      ) : test?.veto ? (
        <span className="muted small">An admin took it out of trials and the rotation.</span>
      ) : !test || test.status === 'off' || test.status === 'retired' ? (
        eligible && !eligible.ok ? <span className="muted small">{eligible.why}</span> : <span className="muted small">Public games try it now and then. Players who play it in full vote it into the rotation.</span>
      ) : null}
      {err && <span className="err small">{err}</span>}
    </div>
  );
}

/* A map that credits someone else (server/mapCredit.ts): the original author's share of royalties, held until they
   claim it. */
/* Map editors link the credit to the account of an original author who proved who they are (staff log). */
function CreditNote({ id, credit, staff, onChange }: { id: string; credit: Credit; staff: boolean; onChange: (c: Credit) => void }) {
  const share = 100 - credit.keep;
  const link = async () => {
    const name = await promptUi(`Link ${credit.name}'s credit to which player? Leave empty to clear.`, credit.claimed ?? '');
    if (name === null) return;
    try {
      onChange((await api<{ credit: Credit }>(`/admin/map-credit/${encodeURIComponent(id)}`, { method: 'POST', body: { user: name.trim() || null } })).credit);
    } catch (e) {
      void alertUi((e as Error).message);
    }
  };
  return (
    <p className="map-credit small">
      Original author: {credit.url ? <a href={credit.url} target="_blank" rel="noopener noreferrer">{credit.name}</a> : <b>{credit.name}</b>}
      {credit.claimed
        ? <> · gets {share}% of its royalties as <Link to={`/u/${encodeURIComponent(credit.claimed)}`}>{credit.claimed}</Link></>
        : <> · {share}% of its royalties are held until they claim them <span className="muted" title="Verify the ClassicGame name in Settings, or ask support to link your account.">(how)</span></>}
      {staff && <button className="btn ghost sm map-credit-link" onClick={() => void link()}>Link account</button>}
    </p>
  );
}
