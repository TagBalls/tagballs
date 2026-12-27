import { SpotSlot } from '../ui/spotSlot';
import { fmtCount } from '../../shared/compactCount';
import { BACKUP_NOTE, FULL_NOTE, RUNS_SHORT, type RoomRuns } from '../../shared/roomRuns';
import { ServerRows } from '../ui/serverRows';
import { RegionChip, useNearRegion } from '../ui/serverNear';
import { RegionNote } from '../ui/regionNote';
import { hostLine } from '../../shared/hostsView';
import { useHostsWake } from '../lib/joiner';
import { DEDICATED_CITY } from '../../shared/status';
import { pulseAt, pulseNow, usePulse, usePulseNeed } from '../lib/pulse';
import { TAG_WORDS, tagOf, useHereGame, useShownGames, type GameTag } from '../lib/shownGames';
import { useEffect, useMemo, useState } from 'react';
import { BUILTIN_BY_ID, lineLabel, lineOf, type Queue } from '../../shared/maps';
import { MODE_LABEL } from '../../shared/map';
import { miniOf } from '../../shared/minis';
import { flagKind } from '../../shared/captureLive';
import { navigate, onNavigate } from '../lib/router';
import { awayLine as awayLineNow, setAwayLine } from '../lib/awayLine';
import { REGION_LABEL } from '../lib/settings';
import { isTouch } from '../lib/device';
import { useGroup } from '../lib/group';
import { MapPreview } from '../ui/MapPreview';
import { IconEye, IconUsers } from '../ui/icons';
import { Link, RowLink } from '../ui/bits';
import { KeyModes } from '../ui/keyModes';
import { PlayerAvatar } from '../ui/avatar';
import { useFriends } from '../lib/social';
import type { OnlineData } from '../../shared/social';
import { playOrAsk } from '../ui/firstPlay';
import { lastLine, playLine } from '../lib/playLine';
import { type GroupListing } from '../../shared/groups';
import { GroupRow } from '../ui/groupList';
import { startGroup } from './Group';
import { PagedList } from '../ui/pager';
import { PER } from '../../shared/paging';
import { keptPings } from '../lib/regionPing';
import { SPECTATORS_FULL_MSG } from '../../shared/spectators';
import { useMe } from '../lib/me';
import { GlobalChat } from '../ui/chat';
import { useWhoCard } from '../ui/gamesWho';
import { GAMES_CHAT_LIVE } from '../../shared/gamesChatLive';
import { useSettings } from '../lib/settings';

import { CopyLinkButton } from '../ui/playLinkLine';
import { playLinkFor } from '../lib/playLink';
import type { GameClient } from '../game/client';
import { JoinCode, LobbyCount, gamePathOf } from '../ui/lobbyBits';
import { createPrivateGame } from '../lib/api';
import { Spin } from '../ui/loadWait';
import { PlayCards } from '../ui/playCards';
import { botsOnly } from '../lib/playCounts';
import { LeaguesBlock } from '../ui/leaguesBlock';
import { PLAYER_LEAGUES_ON } from '../../shared/playerLeaguesLive';
import './games.css';
import { t as tc } from '../../i18n/t/home';
/* an empty Games list: things to do alone */
const EMPTY_GAMES = ['daily', 'minis', 'botlab', 'editor', 'sandbox'];

export interface Row {
  id: string;
  /* Dedicated or Cloud (shared/roomRuns.ts) */
  runsOn?: RoomRuns;
  name: string;
  custom: boolean;
  code: string | null;
  region: string;
  map: string;
  mapId: string;
  mode: string;
  phase: string;
  humans: number;
  bots: number;
  teamSize: number;
  score: [number, number];
  locked?: boolean;
  /* its Quick Play line, and when its phase ends (epoch ms; host.ts summarize) */
  queue?: string;
  ends?: number;
  /* a public room's home mode (shared/maps MIX_LINES) and the mode it plays now (another on a one-game detour) */
  homeMode?: string;
  modeNow?: string;
  plus?: boolean;
  /* who's in it: players, then spectators (team 0) */
  people?: { name: string; team: number; user?: string; plus?: boolean }[];
  /* every spectator place taken (shared/spectators.ts): Spectate is off */
  specFull?: boolean;
}

/* a row's mode: a mini-game room by the game's name, a gravity room as Gravity games, a flag map as Capture the flag (its
   kind is its own tag) */
const modeOf = (r: Row) => miniOf(BUILTIN_BY_ID[r.mapId])?.name ?? (r.queue === 'gravity' ? 'Gravity games' : r.mode === 'ctf' || r.mode === 'nf' ? lineLabel('ctf') : MODE_LABEL[r.mode as keyof typeof MODE_LABEL] ?? lineLabel('ctf'));
/* a room's state in a few words: "Live · 3:12 left", "Starting in 5 s", "Next game in 20 s", "Lobby" */
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function stateWords(r: { phase: string; ends?: number }, now: number) {
  const left = r.ends ? Math.max(0, Math.round((r.ends - now) / 1000)) : null;
  if (r.phase === 'playing') return left !== null ? `Live · ${clock(left)} left` : 'Live';
  if (r.phase === 'overtime') return 'Overtime';
  if (r.phase === 'ended') return left !== null ? `Next game in ${left} s` : 'Next game soon';
  if (r.phase === 'countdown') return left !== null ? `Starting in ${left} s` : 'Starting';
  return 'Lobby';
}
/* the mode filter (this page's own; it never changes what Play now plays): any, the three key games, the mini-games */
const MODES: { id: string; label: string }[] = [
  { id: 'any', label: 'All games' },
  { id: 'ctf', label: lineLabel('ctf') },
  { id: 'gravity', label: 'Gravity games' },
  { id: 'egg', label: 'Eggball' },
  { id: 'mini', label: 'Mini-games' },
];
const KEY_LINES = new Set(['ctf', 'gravity', 'egg']);
const modeGroup = (r: Row) => {
  const l = lineOf(r.homeMode ?? r.queue ?? '');
  return KEY_LINES.has(l) || l === 'egg6' ? (l === 'egg6' ? 'egg' : l) : 'mini';
};
const MODE_KEY = 'tb:gamesMode';
const readMode = () => {
  try {
    const m = localStorage.getItem(MODE_KEY);
    return MODES.some((x) => x.id === m) ? m! : 'any';
  } catch {
    return 'any';
  }
};

/* the tabs of the controls line (another can join: its id, its label and its count) */
type Tab = 'games' | 'groups';
const readTab = (): Tab => {
  const t = new URLSearchParams(location.search).get('tab');
  return t === 'groups' ? 'groups' : 'games';
};

/* the Play place (its title row and panel are Play's layout, pages/PlayShell.tsx, which App.tsx puts around it) */
export default function Games() {
  const me = useMe();
  /* taken out of a public game for being away, or it closed with nobody playing: the room's line until the next page
     change (lib/awayLine.ts) */
  const awayLine = awayLineNow();
  useEffect(() => onNavigate(() => setAwayLine(null)), []);
  /* (the part is in the address, so Back, a shared link and the Play menu's Groups open it) */
  const [picked, setTabState] = useState<Tab>(readTab);
  useEffect(() => onNavigate(() => setTabState(readTab())), []);
  const staffOk = undefined;
  const expOk = undefined;
  const tab: Tab = picked;
  const [rows, setRows] = useState<Row[] | null>(null);
  const [mode, setModeState] = useState(readMode);
  const setMode = (m: string) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* kept for this visit */
    }
  };
  const [region, setRegion] = useState<string>('');
  const pings = useMemo(keptPings, []);
  const { hosts, wake } = useHostsWake();
  const [now, setNow] = useState(Date.now());
  const ticking = !!rows?.some((r) => r.ends);
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const t = setInterval(() => !document.hidden && setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking]);
  const [touch] = useState(isTouch);
  const group = useGroup();
  const settingsNow = useSettings();
  /* (the global chat panel only while it's on here, shared/gamesChatLive.ts) */
  const chat = GAMES_CHAT_LIVE && settingsNow.globalChat;
  /* the live games and the open groups: on the combined poll (lib/pulse.ts), every 5 s while the page is in use */
  usePulseNeed({ lists: ['rooms', 'groups'], every: 5000 });
  /* (games with someone in them; the one you just left gone at once, lib/shownGames.ts) */
  const liveRooms = useShownGames<Row>();
  const groups = usePulse<GroupListing[]>('groups') ?? null;
  /* arriving here (from a game, say): a fresh list now, not the last one this tab had */
  useEffect(() => {
    if (Date.now() - pulseAt('rooms') > 2000) pulseNow(false);
  }, []);
  /* the game this browser is in now (playing or spectating, kept behind this page): tagged, first, Back to game; a
     game the list doesn't have (a private or unlisted one) gets its own row from what the page knows */
  const here = useHereGame();
  const hereRow = useMemo(() => (here ? rowOfHere(here.game) : null), [here?.room.id, liveRooms]);
  useEffect(() => {
    if (!liveRooms) return;
    setRows(hereRow && !liveRooms.some((r) => r.id === hereRow.id) ? [hereRow, ...liveRooms] : liveRooms);
  }, [liveRooms, hereRow]);
  /* your region (the Worker's, /api/near), for All regions' order */
  const near = useNearRegion();
  const inMode = (r: Row) => mode === 'any' || (!r.custom && modeGroup(r) === mode);
  const shown = useMemo(
    () =>
      (rows ?? [])
        /* (the game you're in first, whatever the filters say; All regions: every region, your region's first) */
        .filter((r) => r.id === here?.room.id || !region || r.region === region)
        .sort((a, b) => Number(b.id === here?.room.id) - Number(a.id === here?.room.id) || Number(inMode(b)) - Number(inMode(a)) || (region ? 0 : Number(b.region === near) - Number(a.region === near)) || b.humans - a.humans),
    [rows, mode, region, near, here?.room.id],
  );
  const firstOther = mode === 'any' ? undefined : shown.find((r) => !inMode(r) && r.id !== here?.room.id)?.id;
  const modeCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of rows ?? []) if (!r.custom) out[modeGroup(r)] = (out[modeGroup(r)] ?? 0) + r.humans;
    return out;
  }, [rows]);
  const regionCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of rows ?? []) if (!r.custom) out[r.region] = (out[r.region] ?? 0) + r.humans;
    return out;
  }, [rows]);
  const narrowed = !!region || mode !== 'any';
  const mineListed = !!group.code && (groups ?? []).some((g) => g.code === group.code);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const start = async () => {
    if (group.code) return navigate(`/group/${group.code}`);
    setBusy(true);
    setErr('');
    try {
      await startGroup();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  /* the key games' playing-now counts, by line (as Home's), and the week's most played card (the top bar's own poll) */
  const lineCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of rows ?? []) {
      const m = lineOf(r.homeMode ?? r.queue ?? '');
      if (!r.custom && m) out[m] = (out[m] ?? 0) + r.humans;
    }
    return out;
  }, [rows]);
  const popular = usePulse<OnlineData>('online')?.popular ?? null;

  return (
    <div className="pl-place" data-testid="games-place">
      {awayLine && <div className="banner small" role="status" data-testid="away-line">{awayLine}</div>}
      {tab === 'games' && (
        <>
          { }
          <PlayCards rooms={rows} />
          <div className={`pl-extras${PLAYER_LEAGUES_ON ? '' : ' one'}`}>
            {PLAYER_LEAGUES_ON && <LeaguesBlock />}
            <CustomGames rooms={liveRooms} touch={touch} />
          </div>
          <KeyModes counts={lineCounts} prefix="games" compact popular={popular} noBonus />
        </>
      )}
      { }
      {group.view?.game && (
        <div className="panel games-row games-mine" data-testid="games-mygroup">
          <div className="games-main">
            <b>Your group's game</b>
            <span className="muted small">{group.view.game.map || (group.view.game.kind === 'public' ? 'Public game' : 'Custom game')}</span>
          </div>
          <div className="games-actions">
            {group.view.game.watch && <button className="btn sm ghost" onClick={() => navigate(group.view!.game!.watch)}>Spectate</button>}
            <button className="btn sm" onClick={() => navigate(group.view!.game!.join)}>Join</button>
          </div>
        </div>
      )}
      {/* the controls line: the tabs, and the active tab's filters, above what they filter */}
      {/* the column's head row: what it shows, then its filters (the old tabs are the panel's places) */}
      <div className="games-bar" data-testid="games-bar">
        <h2 className="pl-h">{tab === 'groups' ? tc('home.play.groups') : tc('home.play.now')}</h2>
        {tab === 'games' ? (
          <div className="games-filters">
            {/* the region: All regions or one (the joiner's All regions default goes here, lib/joiner.ts) */}
            <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Region" data-testid="games-region">
              <option value="">All regions</option>
              {Object.keys(REGION_LABEL).map((r) => <option key={r} value={r}>{REGION_LABEL[r]}{regionCounts[r] ? ` (${fmtCount(regionCounts[r])})` : ''}</option>)}
            </select>
            <select value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Game" data-testid="games-modes">
              {MODES.map((m) => <option key={m.id} value={m.id}>{m.label}{m.id !== 'any' && modeCounts[m.id] ? ` (${fmtCount(modeCounts[m.id])})` : ''}</option>)}
            </select>
            {/* (a play link for this region and game: Quick Play there, lib/playLink.ts) */}
            <CopyLinkButton link={() => playLinkFor({ region, mode })} label="Copy link" testid="games-copy-link" />
          </div>
        ) : false ? null : (
          <button type="button" className="btn sm ghost" data-testid="friends-start" disabled={busy} onClick={() => void start()}>
            <IconUsers size={15} />
            {group.code ? 'Your group' : 'Create group'}
          </button>
        )}
      </div>
      {err && <div className="form-err">{err}</div>}
      {/* your friends in a game, first: Join or Spectate where the game allows (the server says which) */}
      {tab === 'games' && <FriendsPlaying />}
      {/* the picked region without our own servers (ui/regionNote.tsx) */}
      {tab === 'games' && <RegionNote region={region} testid="games-region-note" />}
      {false ? (
        null
      ) : false ? (
        null
      ) : tab === 'games' ? (
        rows === null ? (
          <div className="games-list" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="panel games-row pl-skel" aria-hidden />)}</div>
        ) : shown.length === 0 ? (
          <div className="panel games-empty" data-testid="games-empty">
            <b>{rows.length ? 'No games here.' : 'No games right now.'}</b>
            {narrowed ? (
              <span><button className="btn" onClick={() => { setRegion(''); setMode('any'); }}>Show all games</button></span>
            ) : (
              !touch && <span><button className="btn" onClick={() => playOrAsk(() => playLine(lastLine()), me)}>Start one</button></span>
            )}
            {/* nobody playing: something to do alone meanwhile (ui/spotSlot.tsx) */}
            {!rows.length && <SpotSlot where="empty" prefer={EMPTY_GAMES} />}
          </div>
        ) : (
          <div className="games-list">
            <PagedList items={shown} per={PER.rows} reset={`${mode}|${region}`} keyOf={(r) => r.id} label="Game pages" className="tight" testId="games-pager" render={(r) => (
              <>
                {r.id === firstOther && <p className="games-other muted small" data-testid="games-other">Other games</p>}
                <GameRow r={r} now={now} touch={touch} match={inMode(r)} ping={pings?.[r.region]} tag={tagOf(r.id, here?.room.id ?? null)} back={r.id === here?.room.id ? here.href : undefined} />
              </>
            )} />
          </div>
        )
      ) : groups === null ? (
        <p className="muted">Loading groups…</p>
      ) : (
        <div className="games-list">
          {group.code && !mineListed && (
            /* your own group, here for you even when it isn't listed for others (a private group with no password is hidden) */
            <Link to={`/group/${group.code}`} className="panel games-row games-mine groups-mine-card" data-testid="groups-mine">
              <div className="games-main">
                <b>Your group</b>
                <span className="muted small">{group.view?.open ? 'Public' : 'Private: only people with the link or code see it.'}</span>
              </div>
            </Link>
          )}
          {groups.length === 0 ? (
            <div className="panel games-empty" data-testid="groups-empty">
              <b>No open groups right now.</b>
              <span className="muted">Start one and it shows up here.</span>
            </div>
          ) : (
            <PagedList items={groups} per={PER.rows} param="gpage" keyOf={(g) => g.code} label="Group pages" className="tight" testId="groups-pager" render={(g) => <GroupRow g={g} mine={group.code === g.code} />} />
          )}
        </div>
      )}
      {/* where games run, under the list (not a filter): every region and its servers (ui/serverRows.tsx), and Joiner
          settings (ui/serverNear.tsx RegionChip) */}
      {tab === 'games' && (
        <section className="games-servers" data-testid="games-servers">
          <div className="games-servers-head">
            <h2>Servers</h2>
            {!touch && <RegionChip testid="games-region-chip" />}
          </div>
          <ServerRows hosts={hosts} rooms={liveRooms ?? undefined} wake={wake} testid="games-boxes" />
          {hosts.some((h) => h.up && hostLine(h) === 'at capacity') && <p className="games-full muted small" data-testid="games-full">{FULL_NOTE}</p>}
        </section>
      )}
      {chat && <aside className="games-side"><GlobalChat /></aside>}
    </div>
  );
}

/* your friends in a game: Join or Spectate where the game allows (the server says which); nothing when none are */
function FriendsPlaying() {
  const data = useFriends(60_000);
  const on = (data?.friends ?? []).filter((f) => f.presence.state === 'game' && (f.presence.join || f.presence.watch));
  if (!on.length) return null;
  return (
    <section className="pl-friends" data-testid="games-friends" aria-label={tc('home.play.friends')}>
      {on.slice(0, 4).map((f) => {
        const p = f.presence.state === 'game' ? f.presence : null;
        const name = f.displayName || f.name;
        return (
          <div key={f.name} className="panel pl-friend" data-testid="games-friend">
            <PlayerAvatar name={name} av={f.av} flair={f.flair} size={34} />
            <span className="pl-friend-who">
              <Link to={`/u/${encodeURIComponent(f.name)}`} className="pl-friend-name">{name}</Link>
              <span className="muted small">{p?.map}</span>
            </span>
            {p?.watch && <Link to={p.watch} className="btn sm ghost">{tc('home.play.spectate')}</Link>}
            {p?.join && <Link to={p.join} className="btn sm">{tc('home.play.join')}</Link>}
          </div>
        );
      })}
    </section>
  );
}

/* The custom games line (ui/lobbyBits.tsx, as the Groups lobby's): the listed custom games with someone in them and
   the players in them (the same list as below, lib/shownGames.ts: an unlisted game is never counted or shown), Create
   game (a custom game with your last setup, its lobby next, as a map's Play with friends makes one: lib/api.ts
   createPrivateGame; not on phones, where games are watched) and Join with a code. Play now stays the page's one primary. */
function CustomGames({ rooms, touch }: { rooms: Row[] | null | undefined; touch: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const custom = (rooms ?? []).filter((r) => r.custom);
  const create = async () => {
    setBusy(true);
    setErr('');
    try {
      navigate(`/g/${await createPrivateGame({})}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <section className="panel games-custom" data-testid="games-custom" aria-label="Custom games">
      <div className="games-custom-what">
        <b>Custom games</b>
        <LobbyCount n={rooms ? custom.length : null} players={custom.reduce((n, r) => n + r.humans, 0)} one="open" many="open" none="No custom games open right now" testid="games-custom-count" />
      </div>
      <div className="games-custom-acts">
        {!touch && <button type="button" className="btn sm" data-testid="games-create" disabled={busy} onClick={() => void create()}>{busy ? <><Spin />Making your game</> : 'Create game'}</button>}
        <JoinCode label="Game code or link" toPath={gamePathOf} bad="That isn't a game code." testid="games-code" />
      </div>
      {err && <div className="form-err" role="alert">{err}</div>}
    </section>
  );
}

/* One live game: its map, mode and kind, its state and where it runs, the score, the people against the seats, and its
   actions (Spectate, Join; on touch the row spectates). The row itself joins. */
/* the game this browser is in, as a row, when the list doesn't have it (a private or unlisted game): what the page knows */
function rowOfHere(g: GameClient): Row | null {
  const room = g.room;
  if (!room) return null;
  const all = [...g.players.values()];
  const people = all.filter((p) => !p.bot && !p.spare);
  return {
    id: room.id, runsOn: room.runsOn, name: room.name, custom: room.private, code: room.code, region: room.region ?? '', map: room.mapName, mapId: room.mapId, mode: room.mode,
    phase: g.state.phase, humans: people.filter((p) => p.team !== 0).length, bots: all.filter((p) => p.bot).length, teamSize: room.settings.teamSize,
    score: [g.state.score?.[0] ?? 0, g.state.score?.[1] ?? 0], people: people.map((p) => ({ name: p.name, team: p.team })),
  };
}

/* tag: "You're here" (the game you're in: Back to game, back: its address) or "You left" (lib/shownGames.ts), in words */
export function GameRow({ r, now, touch, match = true, ping, tag = null, back }: { r: Row; now: number; touch: boolean; match?: boolean; ping?: number; tag?: GameTag | null; back?: string }) {
  const def = BUILTIN_BY_ID[r.mapId];
  const kind = !r.custom && r.queue !== 'gravity' && (r.mode === 'ctf' || r.mode === 'nf') ? flagKind(r.mode) : null;
  const joinUrl = r.custom && r.code ? `/g/${r.code}` : `/play?room=${r.id}`;
  const watchUrl = r.custom && r.code ? `/g/${r.code}?watch=1` : `/watch?room=${r.id}`;
  const goUrl = back ?? (touch ? watchUrl : joinUrl);
  const go = () => navigate(goUrl);
  const seats = r.teamSize * 2;
  const open = Math.max(0, seats - r.humans);
  const live = r.phase === 'playing' || r.phase === 'overtime';
  const where = REGION_LABEL[r.region] ?? r.region;
  /* who is in it, on hover or focus (a tap on the count on touch): ui/gamesWho.tsx */
  const who = useWhoCard(r.id);
  return (
    <div
      {...who.rowProps}
      className="panel games-row games-card has-row-link"
      data-mode-match={match ? '1' : '0'}
      data-region={r.region}
      data-testid="games-row"
      data-room={r.id}
      data-tag={tag ?? undefined}
      role="button"
      tabIndex={0}
      aria-label={`${back ? 'Back to game:' : touch ? 'Spectate' : 'Join'} ${r.custom ? r.name : modeOf(r)} on ${r.map}`}
      onClick={(e) => {
        /* (Spectate and Join are their own buttons) */
        if ((e.target as HTMLElement).closest('a, button')) return;
        go();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        go();
      }}
    >
      { }
      <RowLink to={goUrl} />
      <div className="games-art">{def ? <MapPreview def={def} maxW={128} maxH={64} /> : null}</div>
      <div className="games-main">
        <div className="games-title">
          {r.locked && <span className="games-lock" title="Password">🔒</span>}
          <b>{r.custom ? r.name : r.homeMode ? lineLabel(r.homeMode as Queue) ?? modeOf(r) : modeOf(r)}</b>
          <span className="games-map">{r.map}</span>
          {kind && <span className="games-tag" data-testid="games-kind">{kind}</span>}
          {r.custom && <span className="games-tag gold">Private</span>}
          {/* (nobody on a team, bots playing: listed because someone watches, never counted as playing: lib/playCounts.ts) */}
          {botsOnly(r) && <span className="games-tag" data-testid="games-bots">Bots only</span>}
          {tag && <span className={`games-tag you ${tag}`} data-testid="games-you">{TAG_WORDS[tag]}</span>}
        </div>
        <span className="games-sub small">
          <span className={`games-state${live ? ' live' : ''}`} data-testid="games-state">{stateWords(r, now)}</span>
          {/* (a one-game detour from the home mode: what it plays now) */}
          {r.homeMode && r.modeNow && r.modeNow !== r.homeMode && <span className="games-now" data-testid="games-now"> · now: {modeOf(r)}</span>}
          <span className="games-where" data-testid="games-where"> · {where}{r.runsOn === 'dedicated' && DEDICATED_CITY[r.region] ? ` · ${DEDICATED_CITY[r.region]}` : ''}</span>
          {r.runsOn && <span className={`games-runs ${r.runsOn}`} data-testid="games-runs" title={r.runsOn === 'cloud' ? BACKUP_NOTE : 'Dedicated Server: one of ours'}>{RUNS_SHORT[r.runsOn]}</span>}
          {ping !== undefined && <span className="muted"> · {ping} ms</span>}
        </span>
      </div>
      <div className="games-score">
        <span className="red">{r.score[0]}</span> <span className="muted">–</span> <span className="blue">{r.score[1]}</span>
      </div>
      <div className="games-people games-seats" title={`${r.humans} of ${seats} seats taken${r.bots ? `, ${r.bots} bots` : ''}`}>
        <button type="button" className="gw-count" data-testid="games-who-count" aria-label={`Who’s in it: ${r.humans} of ${seats}`} aria-expanded={who.open} onClick={who.toggle}>
          <span><b>{r.humans}</b>/{seats}</span>
          <span className="games-open small">{open ? `${open} open` : 'Full'}</span>
        </button>
      </div>
      {who.card}
      <div className="games-actions">
        {back ? (
          <Link to={goUrl} className="btn sm primary games-join" data-testid="games-back">Back to game</Link>
        ) : (
          <>
            {/* (the tooltip on a wrapper: a disabled button gets no hover in every browser) */}
            {!touch && (
              <span title={r.specFull ? SPECTATORS_FULL_MSG : undefined}>
                {r.specFull ? <button className="btn sm ghost" data-testid="games-spectate" disabled><IconEye size={14} />Spectate</button> : <Link to={watchUrl} className="btn sm ghost" data-testid="games-spectate"><IconEye size={14} />Spectate</Link>}
              </span>
            )}
            <Link to={goUrl} className="btn sm games-join" data-testid="games-join">{touch ? 'Spectate' : 'Join'}</Link>
          </>
        )}
      </div>
    </div>
  );
}
