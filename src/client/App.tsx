import { GameReturnBanner } from './ui/gameReturnBanner';
import { startGameReturn } from './lib/gameReturn';
import { openGameTab } from './lib/gameTabFind';
import { answerLeave, onNavigate, pendingLeaveAsk, useLocation, usePendingLeave } from './lib/router';
import { lineOf, lineLabel, type Queue } from '../shared/maps/queues';
import { TAGLINE_TOP } from '../shared/tagline';
import { AccountAsk } from './ui/accountAsk';

import { adventureOn } from '../shared/adventureLive';
import { PrestigeMark } from './ui/prestige';
import { NavOnline } from './ui/online';
import { useOnline } from './lib/net';

import { NavOffline, OfflineNote, worksOffline } from './ui/offlineNav';
/* your locker from the last visit, offline (ui/offline.tsx: loaded when it shows) */
/* the waits (ui/loadWait.tsx): the game pages' code loading, and the in-shell pages' ring */
import { LoadWait } from './ui/loadWait';
import { DISCORD_URL, prefetchApi } from './lib/api';
import { PER } from '../shared/paging';
import { isRatedQueue } from '../shared/ranks';
import { currentMe, refreshMe, signOut, useBanned, useMe } from './lib/me';
import { mayShowWhere, takeLeaveTo } from './lib/leaveTo';
import { navigate } from './lib/router';
import { plainClick } from './lib/navClick';
import { DRAFT_LINKS_ON } from '../shared/draftLinksLive';
import { Flair, Link, Logo } from './ui/bits';
import { IconGear, IconHome, IconMap, IconBrush, IconPlay, IconUser, IconShield, IconOut } from './ui/icons';

import { claimTutorialReward } from './lib/tutorial';
import { useEditorFocus } from './lib/editorFocus';
/* Cups, Download and Wait stay in the first file: the nav, Home and main.tsx use bits of them */
import { isGamePath, useSocial } from './lib/social';

import { lazyPart, readyPart } from './ui/lazyPart';
import { markPageReady } from './lib/pageReady';
import { FEEDBACK_LIVE } from '../shared/feedbackLive';
import { STATUS_LIVE } from '../shared/statusLive';
import { FORUMS_LIVE } from '../shared/forumsLive';
import { IconUsers, IconList } from './ui/icons';
import { FirstPlayAsk } from './ui/firstPlay';
import { Bell } from './ui/Bell';
import { PlusMark } from './ui/storebits';
import { Fragment, Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import type { PlayPlace } from './pages/PlayShell';
import type { SocialPlace } from './pages/Social';
import { onPageEpoch, pageEpoch } from './lib/pageCache';
import { getSettings, setSettings, useSettings } from './lib/settings';
import { musicNow, setMenuMusicEnabled, setMusicEnabled, setMusicMode, setMusicMemory, setMusicPicks, setMusicVolume, setSiteMusicVolume } from './game/music';
import { LazyNowPlaying } from './ui/musicLazy';
import { gameMusicPlays, menuMusicPlays } from './lib/musicWhere';
import { NavMusic, NavMute } from './ui/muteButton';
import { BuildStamp } from './ui/UpdateNotice';
import { NavGroup } from './ui/groupChip';
import { NavWait, WaitDock } from './ui/waitDock';
import { useWaitLine } from './lib/waitLine';
import { rankedOn } from './lib/rankedOn';
import { lookButtonShown } from './lib/lookButton';
import { JOINER_ON } from '../shared/joinerLive';
import { JOINER_PATH, joinerKeyOf, joinerPageOn } from '../shared/joinerPageLive';
import { isTouch } from './lib/device';
import { PlayFrame, SiteChatBubble } from './ui/playFrame';
import { useFrameGame, useGameLive } from './lib/playWindow';
import { SEAT_HOLD } from '../shared/seatHoldLive';
import { useChatUnread } from './lib/chatUnread';
import { LiveBanners } from './ui/liveBanner';
import { FADE_BACKSTOP_MS, fadeOutCopy, reducedMotion } from './lib/viewFade';
import { abandonOnline, clearKept, heldOnline, doneLeaving, gameAway, isLeaving, keptDrops, keptHref, onGameAway, setGameAway, useGameKeep } from './lib/gameKeep';
import { mayShowKept } from './lib/keptShow';
import { isPlaceClient, parkPlace, rankedPlayOn, resumeParked } from './lib/placePark';
import { hangHere } from './lib/hangBack';
import { PlaceParkBar } from './ui/placeParkBar';

import { holdFreshNavWhile } from './lib/router';
import './lib/replayDrop';
import { NavMore } from './ui/navMore';
import { evenUnderline } from './ui/navUnderline';
import { NavPlay } from './ui/navPlay';
import { NavDrop } from './ui/navDrop';
import { LeftToast } from './ui/leftToast';
import { NextTitle } from './ui/nextGame';
import { NavVoice } from './ui/voiceNav';
import { ConfirmHost } from './ui/confirmUi';

import { usePageMeta, usePageMissing } from './lib/seo';
import { lazyPage, prefetchIdle, prefetchRoute, routeData, routePrefetch } from './lib/lazyPage';
import { prefetchRoomRs } from './lib/physicsReady';
import { BetaTag } from './ui/betaTag';
import { EARLY_SOCKET_LIVE, ROOM_WORKER_EARLY_LIVE } from '../shared/loadingLive';
import { isDevGame } from './dev/devGame';
import { leftGameAt, noteLeftGame } from './game/joinUrl';
import { t } from '../i18n/t/common';
import { PLAYER_LEAGUES_ON } from '../shared/playerLeaguesLive';
import { COMMUNITIES_ON } from '../shared/communitiesLive';
import { CLANS_ON } from '../shared/clansLive';
import { PAIR_STATS_LIVE } from '../shared/pairStatsLive';
import { safeDecode } from '../shared/seoCore';
import { LangPick } from './ui/langPick';
import { linkReady, linkState, loadLinkLine, subscribeLink } from './lib/playLinkGate';

const Home = lazyPage(() => import('./pages/Home'));
/* player leagues, behind PLAYER_LEAGUES_ON (shared/playerLeaguesLive.ts): /leagues and its pages (pages/Leagues.tsx) */
const Leagues = lazyPage(() => import('./pages/Leagues'));
/* the footer's Feedback button opens the form (ui/feedback.tsx), loaded with it */
const FeedbackButton = lazyPart(() => import('./ui/feedback').then((m) => m.FeedbackButton));
/* the page has drawn (lib/pageReady.ts): rendered after the page inside its Suspense, so it runs once the page has */
function PageReadyMark() {
  useEffect(markPageReady, []);
  return null;
}
/* a game that runs its room in this tab: the room's worker starts as the address changes to it, alongside the page's
   own code, not once that code has run (game/roomWorker.ts, shared/loadingLive.ts ROOM_WORKER_EARLY_LIVE) */
const warmRoom = () => {
  const p = location.pathname;
  if (ROOM_WORKER_EARLY_LIVE && (p === '/sandbox' || p === '/tutorial' || isDevGame(p))) void import('./game/roomWorker').then((m) => m.warmRoomWorker());
  /* (and the Rust room's module the game plays on, its bytes into the cache: game/roomRsPrefetch.ts) */
  if (p === '/sandbox' || p === '/tutorial' || isDevGame(p)) void import('./game/roomRsPrefetch').then((m) => m.prefetchRoomRs(p === '/sandbox' ? 'sandbox' : p === '/tutorial' ? 'tutorial' : 'plain'));
};
warmRoom();
onNavigate(warmRoom);
/* a play link (lib/playLinkGate.ts; lib/playLink.ts is fetched only when the address carries one): its address made
   canonical and its test settings set before a page's code runs (lazyPage waits for it) and before the early socket
   below reads the address; its line drawn from the same file */
const PlayLinkLine = readyPart(loadLinkLine);
if (linkReady()) void PlayLinkLine.preload();
function PlayLinkMount() {
  return useSyncExternalStore(subscribeLink, linkState).open ? <PlayLinkLine /> : null;
}
/* a fresh load of an online game's address: its socket opens now, while the game's code downloads (game/earlySocket.ts,
   shared/loadingLive.ts EARLY_SOCKET_LIVE). The page's first address only: later moves may show a kept game. */
function earlySocket() {
  const p = location.pathname;
  const q = new URLSearchParams(location.search);
  const g = p.match(/^\/g\/([\w]+)$/);
  const pwOf = (code: string) => {
    try {
      return sessionStorage.getItem(`pw:${code}`) ?? '';
    } catch {
      return '';
    }
  };
  const o = p === '/play' ? { roomId: q.get('room') ?? undefined } : p === '/watch' ? { spectate: true, roomId: q.get('room') ?? undefined } : g ? { code: g[1], spectate: q.get('watch') === '1', pw: pwOf(g[1]) } : null;
  if (o)
    void import('./game/earlySocket').then((m) => {
      if (location.pathname !== p) return;
      m.openEarlySocket(o);
      /* (left before the game took it) */
      const off = onNavigate(() => {
        if (location.pathname === p) return;
        off();
        m.dropEarlySocket();
      });
    });
}
if (EARLY_SOCKET_LIVE) {
  const l = linkReady();
  if (l) void l.then(earlySocket);
  else earlySocket();
}
const Play = lazyPage(() => import('./pages/Play'));
const Hosted = lazyPage(() => import('./pages/Hosted'));
const Maps = lazyPage(() => import('./pages/Maps'));
const MapPage = lazyPage(() => import('./pages/MapPage'));
/* stats pages (server/matchStats.ts): a saved game, a map's stats */
const Match = lazyPage(() => import('./pages/Match'));
const MapStats = lazyPage(() => import('./pages/MapStats'));
/* run records (pages/Records.tsx): a map's board, and the daily course */
const Records = lazyPage(() => import('./pages/Records'));
const Daily = lazyPage(() => import('./pages/Records').then((m) => ({ default: m.Daily })));
const RecordsHub = lazyPage(() => import('./pages/Records').then((m) => ({ default: m.RecordsHub })));
/* the devblog: how the game got built, a post at a time (pages/Devblog.tsx) */
/* the forums (pages/Forum.tsx; their own Worker, server/forum.ts), signed in only; off with shared/forumsLive.ts */
const Forum = lazyPage(() => import('./pages/Forum'));
const About = lazyPage(() => import('./pages/About'));
/* is the game up (pages/Status.tsx, server/status.ts); its own host instead once STATUS_SITE_LIVE (shared/statusLive.ts) */
const Status = lazyPage(() => import('./pages/Status'));
/* /privacy and /terms (drafts for the lawyer: pages/Legal.tsx) */
const Privacy = lazyPage(() => import('./pages/Legal').then((m) => ({ default: m.Privacy })));
const Terms = lazyPage(() => import('./pages/Legal').then((m) => ({ default: m.Terms })));

const Editor = lazyPage(() => import('./pages/Editor'));
const Leaders = lazyPage(() => import('./pages/Leaders'));
/* the ranked page: you, your last games, the board and how it works (pages/Ranked.tsx), a place in Play's layout */
const Ranked = lazyPage(() => import('./pages/Ranked'));
const Profile = lazyPage(() => import('./pages/Profile'));
/* two players' record together and against (pages/Compare.tsx, shared/pairStatsLive.ts) */
const Compare = lazyPage(() => import('./pages/Compare'));
/* a profile's whole wishlist (ui/wishes.tsx) */
const Settings = lazyPage(() => import('./pages/Settings'));
const Account = lazyPage(() => import('./pages/Account'));
const Learn = lazyPage(() => import('./pages/Learn'));
const How = lazyPage(() => import('./pages/How'));
const Games = lazyPage(() => import('./pages/Games'));
/* Play's layout around its places (Play, Courses, Mini-games, Daily maps, Cups, Ranked, Leagues): one title row and panel, each
   place its own address and file (pages/PlayShell.tsx) */
const PlayShell = lazyPage(() => import('./pages/PlayShell'));
const PLAY_PATHS = new Set(['/games', '/groups', '/courses', '/adventures', '/minis', '/daily', '/cups', '/ranked']);
/* (both files asked for at once, so the place doesn't wait for the layout's file; inPlayWith: a place that takes props) */
function inPlayWith(place: PlayPlace, Body: { preload: () => void }, body: React.ReactNode) {
  PlayShell.preload();
  Body.preload();
  return <PlayShell place={place}>{body}</PlayShell>;
}
const inPlay = (place: PlayPlace, Body: { preload: () => void } & ComponentType, key?: string) => inPlayWith(place, Body, <Body key={key} />);
const Minis = lazyPage(() => import('./pages/Minis'));
const Tutorial = lazyPage(() => import('./pages/Tutorial'));
const Sandbox = lazyPage(() => import('./pages/Sandbox'));
/* the course picker and a course played alone (pages/Courses.tsx, pages/CoursePlay.tsx) */
const Courses = lazyPage(() => import('./pages/Courses'));
const CoursePlay = lazyPage(() => import('./pages/CoursePlay'));
/* Adventures, behind ADVENTURE_LIVE (shared/adventureLive.ts): the list, one adventure, a course of one */
const Adventures = lazyPage(() => import('./pages/Adventures'));
const Adventure = lazyPage(() => import('./pages/Adventure'));
const AdventurePlay = lazyPage(() => import('./pages/AdventurePlay'));
const AdventureEdit = lazyPage(() => import('./pages/AdventureEdit'));
/* the label tuning page (/dev/labels): development only, so production builds leave it out */
/* (with the parts its first view shows: pages/Store.tsx storeReady); the looks' drawing code starts loading with the
   page's own file, not after it (it waited for Store's file: 0.5 s more on Fast 4G before any picture) */
const Friends = lazyPage(() => import('./pages/Friends'));
const Group = lazyPage(() => import('./pages/Group'));
/* the Groups lobby (Home's Groups, the Play menu's Groups): nothing is made by opening it */
const Groups = lazyPage(() => import('./pages/Groups'));
/* a saved group setup's link (server/groups.ts GroupConfig) */
const SetupLink = lazyPage(() => import('./pages/Setup'));
const Team = lazyPage(() => import('./pages/Team'));
const Teams = lazyPage(() => import('./pages/Teams'));
/* communities: routed only while COMMUNITIES_ON is on */
const Communities = lazyPage(() => import('./pages/Communities'));
const Community = lazyPage(() => import('./pages/Community'));
/* clans: routed only while CLANS_ON is on; /clan/<name> (shared/clans.ts clanHref) */
const Clans = lazyPage(() => import('./pages/Clans'));
const Clan = lazyPage(() => import('./pages/Clan'));
const Players = lazyPage(() => import('./pages/Players'));
/* Social: the layout around Friends, Players, Groups, Messages, Teams, Communities and the Forums (pages/Social.tsx) */
const Social = lazyPage(() => import('./pages/Social'));
/* (both files asked for at once, as inPlay) */
function inSocial(place: SocialPlace, Body: { preload: () => void }, body: React.ReactNode) {
  Social.preload();
  Body.preload();
  return <Social place={place}>{body}</Social>;
}
const DesktopSignin = lazyPage(() => import('./pages/DesktopSignin'));
const Messages = lazyPage(() => import('./pages/Messages'));
const Replays = lazyPage(() => import('./pages/Replays'));
const ReplayView = lazyPage(() => import('./pages/ReplayView'));
/* a replay file from this computer (pages/ReplayOpen.tsx; a drop or paste on any page: lib/replayDrop.ts) */
const ReplayOpen = lazyPage(() => import('./pages/ReplayOpen'));
const CloudReplay = lazyPage(() => import('./pages/CloudReplay'));
/* a saved clip, or one from the home page (pages/ClipView.tsx) */
/* what you sent from the Feedback form and its status (pages/MyFeedback.tsx) */
const MyFeedback = lazyPage(() => import('./pages/MyFeedback'));
const Lists = lazyPage(() => import('./pages/Lists'));
const ListPage = lazyPage(() => import('./pages/Lists').then((m) => ({ default: m.ListPage })));
const BotGame = lazyPage(() => import('./pages/BotGame'));
/* the dev server's test game in this tab (dev/LocalGame.tsx): not in production builds */
/* the Locker with a fixed player, for browser tests (dev/LockerFixture.tsx): not in production builds */
/* the joiner page's states with fixed data, for its frames (dev/JoinerFixture.tsx): not in production builds */
/* the joiner page (pages/Joiner.tsx, shared/joinerPageLive.ts): Casual and Ranked from Play, the join and nothing else */
const Joiner = lazyPage(() => import('./pages/Joiner'));
let joinerKeyLast = '';
const joinerKey = () => (joinerKeyLast = joinerKeyOf(location.pathname, location.search, joinerKeyLast));
/* the paths each nav link goes to, for prefetch on hover */
routePrefetch('/', Home);
routePrefetch('/play', Play);
routePrefetch('/watch', Play);
routePrefetch(/^\/g\//, Play);
/* (and the Rust room's module, for prediction from the first map: lib/physicsReady.ts prefetchRoomRs) */
routePrefetch((p) => p === '/play' || p === '/games' || /^\/g\//.test(p), { preload: prefetchRoomRs });
routePrefetch((p) => p === '/maps' || p === '/maps/mine', Maps);
routePrefetch(/^\/map\//, MapPage);
routePrefetch(/^\/records\//, Records);
routePrefetch('/daily', Daily);
routePrefetch('/feedback', MyFeedback);
if (FORUMS_LIVE) routePrefetch((p) => p === '/forum' || p.startsWith('/forum/'), Forum);
/* (a post's body is its own file: hovering a post's link fetches it too) */
routePrefetch('/about', About);
routePrefetch('/editor', Editor);
routePrefetch('/leaders', Leaders);
routePrefetch('/ranked', Ranked);
routePrefetch(JOINER_PATH, Joiner);
routePrefetch('/settings', Settings);
routePrefetch('/account', Account);
routePrefetch('/learn', Learn);
routePrefetch('/how', How);
routePrefetch('/games', Games);
routePrefetch((p) => PLAY_PATHS.has(p) || (PLAYER_LEAGUES_ON && (p === '/leagues' || p.startsWith('/leagues/'))), PlayShell);
if (PLAYER_LEAGUES_ON) routePrefetch((p) => p === '/leagues' || p.startsWith('/leagues/'), Leagues);
routePrefetch('/groups', Groups);
routePrefetch('/minis', Minis);
routePrefetch('/tutorial', Tutorial);
routePrefetch('/sandbox', Sandbox);
routePrefetch('/courses', Courses);
routePrefetch(/^\/course\//, CoursePlay);
routePrefetch((p) => p === '/social' || p === '/friends' || p === '/players' || p === '/teams' || p === '/messages' || p.startsWith('/messages/') || (COMMUNITIES_ON && p === '/communities'), Social);
routePrefetch('/friends', Friends);
routePrefetch('/teams', Teams);
routePrefetch(/^\/team\//, Team);
routePrefetch('/players', Players);
routePrefetch((p) => p === '/messages' || p.startsWith('/messages/'), Messages);
routePrefetch('/replays', Replays);
routePrefetch(/^\/replays\/(?!open$)./, ReplayView);
routePrefetch('/lists', Lists);
routePrefetch(/^\/lists\//, ListPage);
routePrefetch(/^\/u\//, Profile);
/* the data a few pages show first, asked on hover too (lib/lazyPage.ts routeData): each path must be the one the page
   itself asks for on a plain visit, or it's only a wasted request */
routeData('/maps', () => prefetchApi(`/maps?limit=${PER.cards}&sort=new`));
routeData('/players', () => ['/players/counts', '/users/browse?sort=new&page=1'].forEach(prefetchApi));
routeData('/teams', () => prefetchApi('/teams/board'));
routeData('/leaders', () => {
  prefetchApi('/leaders/awards');
  /* the board picked last time (pages/Leaders.tsx firstPick) */
  let s: { stat?: unknown; period?: unknown; queue?: unknown } = {};
  try {
    s = JSON.parse(localStorage.getItem('tagballs.leaders') ?? '{}') ?? {};
  } catch {}
  const stat = typeof s.stat === 'string' && /^(score|rating|teams|winrate|captures|wins|games|stats|degree)$/.test(s.stat) ? s.stat : 'score';
  const period = typeof s.period === 'string' && /^(day|week|month|all)$/.test(s.period) ? s.period : 'week';
  if (stat === 'teams') prefetchApi('/teams/board');
  else if (stat !== 'stats') prefetchApi(`/leaders?period=${period}&stat=${stat}${stat === 'rating' ? `&queue=${isRatedQueue(s.queue) ? s.queue : 'ctf'}` : ''}&page=1`);
});
/* the pages players open most, their files fetched (not run) while the browser is idle after load (lib/lazyPage.ts
   prefetchIdle) */
/* the in-tab games' room worker script (game/roomPrefetch.ts) with their pages' code, so their worker starts without a
   download (hover on their links; not the idle prefetch: 600 KB for a game most visits don't open) */
/* (slow-pc, lib/perfProbe.ts) the drawing probe, once per device, idle on a page that isn't a game */
const inGamePage = () => { const p = location.pathname; return p === '/play' || p === '/watch' || p === '/sandbox' || p === '/tutorial' || p === '/bots' || p === '/perf-test' || p.startsWith('/course/') || p.startsWith('/g/') || p.startsWith('/h/') || p.startsWith('/practice') || isDevGame(p); };
if (typeof window !== 'undefined') window.addEventListener('load', () => void import('./lib/perfProbe').then((m) => m.scheduleProbe(inGamePage)), { once: true });
routePrefetch((p) => p === '/sandbox' || p === '/tutorial' || p.startsWith('/course/'), { preload: () => void import('./game/roomPrefetch').then((m) => m.prefetchRoomWorker()) });
if (import.meta.env.PROD) prefetchIdle(['/play', '/sandbox', '/games', '/maps', '/friends', '/teams', '/leaders', '/players', '/u/_', '/messages', '/replays', '/settings'], () => isGamePath());

/* the joiner's circle (ui/lookDock.tsx), always there beside the chat button, looking or not (lib/lookButton.ts); its
   code loads after the page's own */
const LookDock = lazy(() => import('./ui/lookDock').then((m) => ({ default: m.LookDock })));
function LookMount() {
  const w = useWaitLine();
  /* (not on the joiner page: the page is the line there) */
  const path = useLocation();
  const shown = path !== JOINER_PATH && lookButtonShown({ joinerOn: JOINER_ON, touch: isTouch(), active: (w.want && w.look) || !!w.ready?.look || !!w.lookErr });
  /* (the corner dock reserves the circle's place while it shows, ui/cornerDock.css: nothing shifts when a look starts) */
  useEffect(() => {
    document.documentElement.classList.toggle('dock-look', shown);
    return () => document.documentElement.classList.remove('dock-look');
  }, [shown]);
  if (!shown) return null;
  return <Suspense fallback={null}><LookDock /></Suspense>;
}

/* the ranked line's corner (ui/rankedDock.tsx): the chip, the ready card and the result, on every page, games included;
   only while ranked is on (lib/rankedLine.ts), its code after the page's own */
const RankedDock = lazy(() => import('./ui/rankedDock').then((m) => ({ default: m.RankedDock })));
function RankedMount() {
  /* (the line's code, lib/rankedLine.ts, loads here with the corner's, so pages without ranked on them don't carry it) */
  useEffect(() => void import('./lib/rankedLine').then((m) => m.startRanked()).catch(() => {}), []);
  return <Suspense fallback={null}><RankedDock /></Suspense>;
}

/* the waiting room's pop-up and heads-up go on every page, games included (ui/waitDock.tsx), as do the site's own
   confirms (ui/confirmUi.tsx) and the track's name when the music changes (ui/nowPlaying.tsx, loaded with the first
   track; in the shell it never showed in a game, whose page has no shell) */
export default function App() {
  /* a full-screen page (a game, a replay, the tutorial) waits for its code on a blank screen; the others wait inside the shell below */
  /* (the game has a boundary of its own, so another page's code loading never hides it: GameKeep) */
  return <><Suspense fallback={<LoadWait variant="full" step="Loading" />}><GameKeep /></Suspense><Suspense fallback={<LoadWait variant="full" step="Loading" />}><AppPage /></Suspense><WaitDock /><LookMount />{rankedOn() && <RankedMount />}<LiveBanners /><PlayLinkMount /><ConfirmHost /><NextTitle /><LeftToast /><LazyNowPlaying /></>;
}

/* An online game's page and its key: /play, /watch, /h/<code>, /g/<code> */
function gameRoute(path: string, search: string): { key: string; el: React.ReactNode } | null {
  const q = new URLSearchParams(search);
  const nav = <Nav path={path} />;
  if (path === '/play') {
    const roomId = q.get('room') ?? undefined;
    const asked = `${lineOf(q.get('mode') ?? '') ?? ''}:${q.get('mode') === 'mini' ? q.get('map') ?? '' : ''}`;
    return { key: `play:${roomId ?? `public:${asked}`}`, el: <PlayFrame nav={nav}><Play roomId={roomId} /></PlayFrame> };
  }
  if (path === '/watch') {
    const roomId = q.get('room') ?? undefined;
    return { key: `watch:${roomId ?? ''}`, el: <PlayFrame nav={nav}><Play spectate roomId={roomId} /></PlayFrame> };
  }
  const hm = path.match(/^\/h\/(h[a-z0-9]{7})$/);
  if (hm) return { key: `h:${hm[1]}`, el: <PlayFrame nav={nav}><Hosted code={hm[1]} /></PlayFrame> };
  const g = path.match(/^\/g\/([\w]+)$/);
  if (g) {
    const watch = q.get('watch') === '1';
    return { key: `g:${g[1]}${watch ? '-w' : ''}`, el: <PlayFrame nav={nav}><Play code={g[1]} spectate={watch} /></PlayFrame> };
  }
  return null;
}

/* The online game, kept running while you browse the rest of the site (lib/gameKeep.ts): its page stays mounted, hidden
   (display: none, no frames drawn), until a Leave button or another game ends it. The top bar's Play goes back. */
function GameKeep() {
  const href = useSyncExternalStore(onNavigate, () => location.pathname + location.search);
  const cut = href.indexOf('?');
  const path = cut < 0 ? href : href.slice(0, cut);
  const search = cut < 0 ? '' : href.slice(cut);
  const online = useOnline();
  const game = useFrameGame();
  /* a game that's on stays on through a moment offline: its page reconnects by itself (shared/seatHoldLive.ts) */
  const holdOn = SEAT_HOLD.on && !!game && !game.closed && !!game.room;
  const here = online || holdOn ? gameRoute(path, search) : null;
  const [kept, setKept] = useState<{ key: string; el: React.ReactNode } | null>(null);
  const dropsSeen = useRef(keptDrops());
  const gen = useRef(0);
  /* ended from elsewhere (gameKeep endKept: the leader took the group back) */
  const drops = useSyncExternalStore(onGameAway, keptDrops);
  const [kick, setKick] = useState(0);
  const holdUntil = useRef(0);
  /* on a game page: it's the one kept; off it: kept while it's live, unless you just left it */
  useEffect(() => {
    if (here) {
      if (kept?.key !== here.key) setKept(here);
      setGameAway(false, path + search);
      doneLeaving();
      dropsSeen.current = drops;
      return;
    }
    if (!kept) return;
    const hold = Number((globalThis as { __TB_KEEP_DELAY?: number }).__TB_KEEP_DELAY) || 0;
    if (hold > 0) {
      if (!holdUntil.current) holdUntil.current = Date.now() + hold;
      if (Date.now() < holdUntil.current) {
        const t = setTimeout(() => setKick((n) => n + 1), holdUntil.current - Date.now() + 5);
        return () => clearTimeout(t);
      }
      holdUntil.current = 0;
    }
    const live = !!game && !game.closed && !game.error && !!game.room;
    if (!live || isLeaving() || (!online && !holdOn) || drops !== dropsSeen.current) {
      /* left on purpose: the room lets the seat go now (no bot keeps it, no rejoin; protocol 'leave'), and the next Play
         doesn't put you back in it (game/joinUrl.ts noteLeftGame). Usually done already, as the address changed
         (lib/gameKeep.ts abandonOnline). */
      if (live && (isLeaving() || drops !== dropsSeen.current)) abandonOnline();
      dropsSeen.current = drops;
      gen.current++;
      setKept(null);
      clearKept();
      doneLeaving();
    } else setGameAway(true);
  }, [here?.key, path, !!game, online, holdOn, drops, kick]);
  const leftFor = useRef('');
  /* back on a Hangout place kept behind a game (lib/placePark.ts): its client ends quietly, before this page's join */
  if (here) resumeParked(here.key);
  const leftClient = useRef<object | null>(null);
  if (here && kept && kept.key !== here.key && (leftFor.current !== kept.key || (isPlaceClient(game) && leftClient.current !== game)) && game && !game.closed && game.room && !rankedSeatHeld(game.room.id)) {
    leftFor.current = kept.key;
    leftClient.current = game;
    /* (leave-to: where this page is going, for the room's line: a Hangouts door's place, else another game; lib/leaveTo.ts) */
    const to = takeLeaveTo({ toGame: true, may: mayShowWhere(currentMe(), getSettings()) });
    /* (from a Hangout place to another game page: the place is kept, two seats an account, server/seatKinds.ts; World
       drops it if that page is another place or a ranked game. Not for a ranked match under way: ranked is alone. A
       door to another place leaves it now, saying where: World would drop it anyway) */
    if (isPlaceClient(game) && !rankedPlayOn() && !(to && 'place' in to)) parkPlace(game, kept.key, keptHref() || '', hangHere());
    else {
      if (!game.room.private) noteLeftGame(game.room.id);
      game.abandon(to);
    }
  }
  const staleFor = useRef<object | null>(null);
  /* (the kept page's client: the one it holds, lib/gameKeep.ts holdOnline; the frame's game may not be set while the
     page is away) */
  const keptGame = here && kept && kept.key === here.key ? heldOnline() ?? game : null;
  if (keptGame && staleFor.current !== keptGame && !mayShowKept({ room: keptGame.room?.id ?? null, born: keptGame.born, dead: keptGame.dead, left: leftGameAt() })) {
    staleFor.current = keptGame;
    gen.current++;
    if (!keptGame.dead) {
      if (keptGame.room && !keptGame.room.private) noteLeftGame(keptGame.room.id);
      keptGame.abandon();
    }
    const why = 'game keep: a left game came back on its address; a fresh join instead';
    if (import.meta.env.DEV) console.assert(false, why);
    else {}
  }
  /* leaving the game's page (lib/viewFade.ts): the game stays a moment over the page, where it was, and fades out; a
     game left for good is held that long too, then goes */
  const lastEl = useRef<{ key: string; el: React.ReactNode } | null>(null);
  const [fading, setFading] = useState<{ key: string; el: React.ReactNode } | null>(null);
  const showNow = here ?? kept;
  const visible = !!here;
  const wasVisible = useRef(false);
  useLayoutEffect(() => {
    const was = wasVisible.current;
    wasVisible.current = visible;
    if (!was || visible || reducedMotion()) return;
    const last = lastEl.current;
    if (!last) return;
    setFading(last);
    const t = setTimeout(() => setFading(null), FADE_BACKSTOP_MS);
    return () => clearTimeout(t);
  }, [visible]);
  if (showNow) {
    lastEl.current = { key: `${showNow.key}#${gen.current}`, el: here ? here.el : kept!.el };
  }
  /* (kept behind the page: fading first, then hidden; dropped: only the fade, then gone) */
  const show = showNow ? { key: `${showNow.key}#${gen.current}` } : fading;
  if (!show) return null;
  const leaving = !here && !!fading && fading.key === show.key;
  return (
    <div className={`game-keep${here ? '' : leaving ? ' leaving' : ' away'}`} aria-hidden={here ? undefined : true} onAnimationEnd={(e) => leaving && e.target === e.currentTarget && setFading(null)}>
      <Fragment key={show.key}>{here ? here.el : showNow ? kept!.el : fading!.el}</Fragment>
    </div>
  );
}

/* the site's page as it goes: into a game, a still copy of it fades out over the game (lib/viewFade.ts) */
let shellNode: HTMLElement | null = null;
const intoGame = () => /^\/(play|watch|sandbox)$|^\/(g|h)\//.test(location.pathname) || isDevGame(location.pathname);
const shellRef = (n: HTMLDivElement | null) => {
  if (n) shellNode = n;
  else if (shellNode) {
    if (intoGame()) fadeOutCopy(shellNode);
    shellNode = null;
  }
};

/* back to your game when its next game starts (lib/gameReturn.ts): listens only while a kept game is away */
startGameReturn();

/* a page that doesn't exist: noindex (lib/seo.ts usePageMissing) */
function Lost() {
  usePageMissing();
  return (
    <div className="page narrow center-page">
      <div className="panel lost">
        <div className="lost-code">404</div>
        <h1>Off the map</h1>
        <p className="muted">That page doesn’t exist.</p>
        <Link to="/" className="btn primary">Back home</Link>
      </div>
    </div>
  );
}

function AppPage() {
  /* a list page's Refresh button (ui/refresh.tsx) draws the page again (a hook: before any early return) */
  const refreshEpoch = useSyncExternalStore(onPageEpoch, pageEpoch);
  const path = useLocation();
  /* the editor fills the window; its focus mode hides the header too (lib/editorFocus.ts) */
  const focus = useEditorFocus();
  /* tab title, description and canonical address per page (lib/seo.ts) */
  usePageMeta(path);
  /* music follows the settings; off the game pages it's the lobby track (games pick their own) */
  const settings = useSettings();
  /* (one choice over the two switches, Settings > Sound > Music: lib/musicWhere.ts) */
  useEffect(() => setMusicEnabled(gameMusicPlays(settings)), [settings.musicOn]);
  useEffect(() => setMenuMusicEnabled(menuMusicPlays(settings)), [settings.menuMusicOn, settings.musicOn]);
  /* a draft's View and test link, /draft/<id>?k=<token> (shared/draftLinks.ts): the editor opens it read only */
  const draftLink = DRAFT_LINKS_ON ? path.match(/^\/draft\/(d-[a-z0-9]{6,16})$/) : null;
  useEffect(() => {
    if (!draftLink) return;
    const k = new URLSearchParams(location.search).get('k') ?? '';
    navigate(`/editor?draft=${draftLink[1]}&k=${encodeURIComponent(k)}`, true);
  }, [draftLink?.[1]]);
  useEffect(() => setMusicMemory(() => getSettings().musicMem, (m) => setSettings({ musicMem: m })), []);
  useEffect(() => setMusicVolume(settings.musicVolume), [settings.musicVolume]);
  useEffect(() => setSiteMusicVolume(settings.siteMusicVolume ?? settings.musicVolume), [settings.siteMusicVolume, settings.musicVolume]);
  useEffect(() => setMusicPicks(settings.musicGenres, !!settings.musicStreamSafe), [(settings.musicGenres ?? []).join(), settings.musicStreamSafe]);
  /* (the sound settings: game/sound.ts and sfxMore.ts apply them themselves when a page loads them) */
  /* (on a page that isn't the game's, a live game is one kept behind it: no need to wait for GameKeep to say so, which
     would switch to the site's track for a moment) */
  const keptLive = useGameLive();
  useEffect(() => {
    if (!(path === '/play' || path === '/watch' || path.startsWith('/g/') || path.startsWith('/h/') || path === '/tutorial' || path === '/sandbox' || path.startsWith('/course/') || isDevGame(path))) setMusicMode(keptLive ? 'game' : 'lobby');
  }, [path, keptLive]);
  /* a guest who finished the tutorial gets its reward when they sign in */
  const meNow = useMe();
  useEffect(() => {
    /* (on the tutorial page itself the "You're ready" card claims it, so it can say what you got) */
    if (meNow && location.pathname !== '/tutorial') void claimTutorialReward(meNow.id).then((r) => r && refreshMe());
  }, [meNow?.id]);
  /* the server's emergency off switch (MAINTENANCE): the page loads from static files, so ask once and say so */
  const [down, setDown] = useState(false);
  useEffect(() => {
    fetch('/healthz').then((r) => r.status === 503 && setDown(true)).catch(() => {});
  }, []);
  /* offline (lib/net.ts): pages that need the server show a calm note instead (ui/offline.tsx) */
  const online = useOnline();
  /* (a game that's on keeps its page through a moment offline: it reconnects by itself, shared/seatHoldLive.ts) */
  const frameGame = useFrameGame();
  const gameHeld = SEAT_HOLD.on && !!frameGame && !frameGame.closed && !!frameGame.room && !!gameRoute(path, location.search);
  const offline = !online && !gameHeld && !worksOffline(path, meNow?.name);
  /* games that run in this tab, no server needed (they still work while the server is down) */
  if (path === '/tutorial') return <Tutorial />;
  /* a saved match, full screen like a game */
  const rv = path.match(/^\/replays\/(?!open$)([\w-]+)$/);
  if (rv) return <ReplayView key={rv[1]} id={rv[1]} />;
  /* a shared replay, anyone can watch (ui/replayShare.tsx) */
  const cr = path.match(/^\/r\/([\w-]+)$/);
  if (cr && !offline) return <CloudReplay key={cr[1]} id={cr[1]} />;
  /* a kept game's replay (REPLAYS_ALL_LIVE, server/replaysAll.ts) */
  const gr = null;
  
  /* clips: yours (/clips/<id>) and the home page's (/hc/<id>) */
  const hc = path.match(/^\/hc\/([\w-]+)$/);
  /* (c<id>: a champion challenge win, leagueChamps.tsx) */
  const lr = path.match(/^\/league\/replay\/(c?\d+)$/);
  /* a game against bots (Learn, the tutorial's end), and old Practice links */
  if (path === '/bots' || path === '/practice' || path === '/practice/play') return <BotGame key={location.search} />;
  /* free play on any map, offline (pages/Sandbox.tsx) */
  if (path === '/sandbox') return <PlayFrame nav={<Nav path={path} />}><Sandbox /></PlayFrame>;
  /* a course played alone, in this tab (pages/CoursePlay.tsx) */
  if (path.startsWith('/course/')) return <PlayFrame nav={<Nav path={path} />}><CoursePlay key={path} id={decodeURIComponent(path.slice(8))} /></PlayFrame>;
  const adv = adventureOn() ? /^\/adventure\/(a\d{1,15})(\/play|\/edit)?$/.exec(path) : null;
  if (adv?.[2] === '/play') return <PlayFrame nav={<Nav path={path} />}><AdventurePlay key={path + location.search} id={adv[1]} /></PlayFrame>;
  /* (slow-pc) the self-test of this computer's drawing, unlisted, no account */
  if (down) {
    return (
      <div className="page narrow center-page">
        <div className="panel maint">
          <Logo size={26} />
          <h1>Down for maintenance</h1>
          <p className="muted">TagBalls is back soon. The tutorial and the sandbox still work.</p>
          <div className="actions">
            <Link to="/tutorial" className="btn">Tutorial</Link>
            <Link to="/sandbox" className="btn">Sandbox</Link>
          </div>
        </div>
      </div>
    );
  }
  /* joining a game from Play: its own full page, the site's frame left out (pages/Joiner.tsx); off, Play */
  /* (offline: the site's offline note in its frame, below) */
  /* (its key: the joiner address's own search, never the next page's: shared/joinerPageLive.ts joinerKeyOf) */
  if (path === JOINER_PATH && !offline) return joinerPageOn() ? <Joiner key={joinerKey()} /> : <Moved to="/games" />;
  /* the online games (/play, /watch, /h/<code>, /g/<code>, a private game hosted on someone's computer too) draw in
     GameKeep above, so they keep running while you browse */
  if (!offline && gameRoute(path, location.search)) return <LeaveConfirm />;

  let page: React.ReactNode;
  const u = path.match(/^\/u\/(.+)$/);
  if (offline) page = <OfflineNote path={path} />;
  /* your own profile offline: the locker from your last visit, to preview */
  else if (path === '/') page = <Home />;
  else if (path === '/maps') page = <Maps />;
  /* My maps: the Maps page's Mine tab */
  else if (path === '/maps/mine') page = <Maps />;
  else if (path === '/feedback' && FEEDBACK_LIVE) page = <MyFeedback />;
  /* (the forums are a Social place: their sections are the list under Forums in Social's panel, pages/Social.tsx) */
  else if (FORUMS_LIVE && (path === '/forum' || path.startsWith('/forum/'))) page = inSocial('forums', Forum, <Forum key={path} path={path} />);
  else if (path === '/about') page = <About />;
  else if (path === '/status' && STATUS_LIVE) page = <Status />;
  else if (path === '/privacy') page = <Privacy />;
  else if (path === '/terms') page = <Terms />;
  else if (path === '/email') page = null;
  else if (path.startsWith('/map/')) page = <MapPage key={path} id={decodeURIComponent(path.slice(5))} />;
  else if (/^\/m\/\d+$/.test(path)) page = <Match key={path} id={path.slice(3)} />;
  else if (PAIR_STATS_LIVE && /^\/compare\/[^/]+\/[^/]+$/.test(path)) page = <Compare key={path} a={safeDecode(path.split('/')[2])} b={safeDecode(path.split('/')[3])} />;
  else if (path.startsWith('/stats/map/')) page = <MapStats key={path} id={decodeURIComponent(path.slice(11))} />;
  else if (path.startsWith('/records/')) page = <Records key={path + location.search} id={decodeURIComponent(path.slice(9))} />;
  else if (path === '/daily') page = inPlay('daily', Daily);
  else if (path === '/records') page = inPlay('records', RecordsHub);
  else if (path === '/courses') page = inPlay('courses', Courses);
  else if (path === '/adventures' && adventureOn()) page = inPlay('adventures', Adventures);
  else if (adv?.[2] === '/edit') page = <AdventureEdit key={path} id={adv[1]} />;
  else if (adv) page = <Adventure key={path + location.search} id={adv[1]} />;
  /* (Endless off, shared/endlessLive.ts: on to the Mini-games) */
  else if (path === '/lists') page = <Lists />;
  else if (path.startsWith('/lists/')) page = <ListPage key={path} id={decodeURIComponent(path.slice(7))} />;
  /* Play: Play now, the live games and the groups (pages/Games.tsx; ?tab=groups opens Groups) */
  else if (path === '/games') page = inPlay('games', Games);
  else if (path === '/groups') page = inPlay('groups', Groups);
  else if (path === '/play-with-friends') page = <Moved to="/groups" />;
  else if (path === '/minis') page = inPlay('minis', Minis);
  /* (Hangouts: Play's layout loads the page itself, pages/PlayShell.tsx, so this first-load file carries none of it) */
  else if (path === '/hangouts') page = <PlayShell place="hangouts" />;
  /* (the waiting room off, shared/waitRoomLive.ts: on to the Games page, where Find a game is) */
  else if (PLAYER_LEAGUES_ON && (path === '/leagues' || path.startsWith('/leagues/'))) page = inPlayWith('leagues', Leagues, <Leagues path={path} />);
  else if (path === '/editor') page = <Editor />;
  else if (draftLink) page = <div className="page-loading" aria-busy="true" />;
  else if (path === '/leaders') page = <Leaders />;
  else if (path === '/ranked') page = inPlay('ranked', Ranked);
  else if (path === '/settings') page = <Settings />;
  else if (path === '/learn') page = <Learn />;
  else if (path === '/how') page = <How />;
  else if (path === '/desktop-signin') page = <DesktopSignin />;
  else if (path === '/account') page = <Account />;
  else if (path === '/social') page = meNow === undefined ? <div className="page-loading" aria-busy="true" /> : <Moved to={meNow ? '/friends' : '/players'} />;
  else if (path === '/friends') page = inSocial('friends', Friends, <Friends />);
  else if (path === '/teams') page = inSocial('teams', Teams, <Teams />);
  else if (COMMUNITIES_ON && path === '/communities') page = inSocial('communities', Communities, <Communities />);
  else if (COMMUNITIES_ON && /^\/communities\/\d{1,15}$/.test(path)) page = inSocial('communities', Community, <Community key={path} slug={path.slice(13)} />);
  /* a community by name (shared/communityPath.ts) */
  else if (COMMUNITIES_ON && /^\/community\/[^/]+$/.test(path)) page = inSocial('communities', Community, <Community key={path} slug={path.slice(11)} />);
  else if (CLANS_ON && path === '/clans') page = inSocial('clans', Clans, <Clans />);
  else if (CLANS_ON && /^\/clan\/[^/]+$/.test(path)) page = inSocial('clans', Clan, <Clan key={path} slug={path.slice(6)} />);
  else if (path === '/players') page = inSocial('players', Players, <Players />);
  else if (/^\/group\/[a-z0-9]{6}$/.test(path)) page = <Group key={path} code={path.slice(7)} />;
  else if (/^\/setup\/[a-z0-9]{8}$/.test(path)) page = <SetupLink key={path} id={path.slice(7)} />;
  else if (/^\/team\/[A-Za-z0-9]{1,8}$/.test(path)) page = <Team key={path.toLowerCase()} tag={path.slice(6)} />;
  else if (path === '/replays') page = <Replays />;
  else if (path === '/replays/open') page = <ReplayOpen />;
  else if (path === '/messages' || path.startsWith('/messages/')) page = inSocial('messages', Messages, <Messages name={path.length > 10 ? decodeURIComponent(path.slice(10)) : undefined} />);
  else if (u) page = <Profile key={u[1]} name={decodeURIComponent(u[1])} />;
  else page = <Lost />;

  const editor = path === '/editor';
  return (
    <div ref={shellRef} className={`shell${editor ? ' wide editor-shell' : ''}${editor && focus ? ' ed-focus' : ''}`}>
      {/* keyboard: the first Tab lands here, Enter jumps past the top bar to the page (a11y.css skip-link) */}
      <a className="skip-link" href="#main" onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <Backdrop />
      <Nav path={path} />
      {/* your kept game's next game starting while this page shows (lib/gameReturn.ts) */}
      <GameReturnBanner />
      {/* a Hangout place still held behind you (lib/placePark.ts) */}
      <PlaceParkBar />
      <BanNote />
      {/* deletion's undo (ui/accountAsk.tsx, server/privacy.ts) */}
      <AccountAsk />
      { }
      <main className="shell-main" id="main" tabIndex={-1}><Suspense fallback={<div className="page-loading" aria-busy="true" />}><Fragment key={refreshEpoch}>{page}</Fragment><PageReadyMark /></Suspense></main>
      {!editor && <Footer />}
      { }
      <TabBar path={path} />
      {/* the chat bubble on every page (ui/playFrame.tsx; the games have their own) */}
      <SiteChatBubble />
      <LeaveConfirm />
      <FirstPlayAsk />
    </div>
  );
}

/* Stay: not leaving after all, so a later link asks as a link again (lib/gameKeep.ts leavingGame) */
const stay = () => {
  doneLeaving();
  answerLeave(false);
};
/* "Leave this game?": a link away from a game in progress waits for an answer (lib/router.ts setLeaveGuard) */
function LeaveConfirm() {
  const to = usePendingLeave();
  useEffect(() => {
    if (!to) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        stay();
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [to]);
  if (!to) return null;
  /* a ranked game that counts says what leaving costs (shared/rated.ts leaveWarning): Stay or Leave */
  const ask = pendingLeaveAsk();
  if (ask)
    return (
      <div className="leave-scrim" onPointerDown={(e) => e.target === e.currentTarget && stay()}>
        <div className="panel leave-box ranked" role="alertdialog" aria-label={ask.title} data-testid="ranked-leave">
          <h2>{ask.title}</h2>
          <p className="muted">{ask.text}</p>
          <div className="leave-actions">
            <button className="btn primary" autoFocus onClick={() => stay()}>Stay</button>
            <button className="btn" onClick={() => answerLeave(true)}>Leave</button>
          </div>
        </div>
      </div>
    );
  /* (another game picked: say which, "Leave this game and play Eggball?") */
  const next = switchTarget(to);
  const title = next ? `Leave this game and play ${next}?` : 'Leave this game?';
  const tab = !isLeaving();
  return (
    <div className="leave-scrim" onPointerDown={(e) => e.target === e.currentTarget && stay()}>
      <div className="panel leave-box" role="alertdialog" aria-label={title} data-testid="leave-ask">
        <h2>{title}</h2>
        <p className="muted">{tab ? 'Your seat opens up for someone else. Or open it in a new tab and keep playing.' : 'Your seat opens up for someone else.'}</p>
        <div className="leave-actions">
          <button className="btn ghost" onClick={() => stay()}>Stay</button>
          <button className={`btn${tab ? '' : ' primary'}`} autoFocus={!tab} data-testid="leave-ask-leave" onClick={() => answerLeave(true)}>Leave</button>
          {tab && <button className="btn primary" autoFocus data-testid="leave-ask-tab" onClick={() => { if (isGamePath(to.split('?')[0])) openGameTab(to); else window.open(to, '_blank', 'noopener'); stay(); }}>Open in new tab</button>}
        </div>
      </div>
    </div>
  );
}

/* the game a leave is going to, by name, when it's another game page (/play?mode=egg: Eggball), else null */
function switchTarget(to: string): string | null {
  const [p, qs] = to.split('?');
  if (p !== '/play') return null;
  const m = new URLSearchParams(qs ?? '').get('mode');
  if (!m) return null;
  if (m === 'mini') return 'a mini-game';
  if (m === 'gravity') return 'Gravity games';
  return lineLabel(lineOf(m) as Queue) ?? null;
}

/* a banned account's session counts as signed out; say why */
function BanNote() {
  const banned = useBanned();
  return banned ? <div className="ban-note" role="status">This account is banned.</div> : null;
}

function Backdrop() {
  return (
    <div className="backdrop" aria-hidden>
      <span className="orb orb-red" />
      <span className="orb orb-blue" />
      <span className="orb orb-gold" />
      <span className="grid-glow" />
    </div>
  );
}

const NAV = [
  { to: '/maps', label: 'Maps', icon: IconMap, menu: 'maps' },
  { to: '/social', label: 'Social', icon: IconUsers, menu: 'social' },
  { to: '/editor', label: 'Editor', icon: IconBrush, menu: 'editor' },
] as const;
/* Social lights on its places, the forums and Leaders (its panel's links out) */
const SOCIAL_AT = (p: string) => ['/social', '/friends', '/players', '/teams', '/messages', '/communities', '/community', '/forum', '/leaders', ...(CLANS_ON ? ['/clans', '/clan'] : [])].some((to) => p === to || p.startsWith(`${to}/`));

/* what each nav item is for: shown on hover when the bar is down to icons */
const NAV_BETA = new Set(['/editor', '/league', '/cups', '/leagues', '/teams']);
const NAV_TIP: Record<string, string> = {"/friends": "Your friends, who's on and messages", "/games": "Live games to join or watch", "/maps": "Browse, rate and play maps", "/editor": "Make your own map", "/sandbox": "Free play on any map, and every new feature to try", "/league": "Write a bot and enter it in the weekly league", "/leaders": "Leaderboards", "/cups": "The weekly cup: sign up, bracket, winners", "/leagues": "Team seasons: sign up, standings, matches", "/store": "Skins, effects and TagBalls Plus", "/learn": "The rules, the controls and your first game", "/settings": "Controls, sound and display", "/teams": "Your teams, scrims and the top teams", "/players": "Find players and look at their profiles", "/updates": "New features and fixes"};

const active = (path: string, to: string) => (to === '/social' ? SOCIAL_AT(path) : path === to || (to !== '/' && path.startsWith(to)));

function Nav({ path }: { path: string }) {
  const me = useMe();
  const online = useOnline();
  const bar = useRef<HTMLElement>(null);
  /* Fit the bar to the window: try the roomiest layout first and step down (see .nav[data-fit] in styles.css)
     until nothing spills off the right edge. Runs on resize and whenever what's in the bar changes size. */
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    let raf = 0;
    const fit = () => {
      /* the roomiest level that fits; going back up to a roomier level than now needs some room to spare, so the
         bar never flips back and forth at the edge */
      const was = Number(el.dataset.fit ?? 0);
      /* what each level needs is measured with the bar sized to its contents (scrollWidth is never less than the
         bar, so it can't tell how much room is spare, and a level once dropped would never come back) */
      const avail = el.clientWidth;
      const prev = el.style.width;
      el.style.width = 'max-content';
      /* 5: what 4 does, without the Discord button and with an icon-only Play (bell.css) */
      for (let lvl = 0; lvl <= 6; lvl++) {
        el.dataset.fit = String(lvl);
        if (el.offsetWidth <= avail - (lvl < was ? 32 : 0) + 1) break;
      }
      el.style.width = prev;
      /* (the active underline follows what the item draws now: labels hide at narrow widths, ui/navUnderline.ts) */
      evenUnderline(el);
    };
    fit();
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fit);
    });
    void document.fonts?.ready.then(() => evenUnderline(el));
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [me]);
  /* the active item changes with the page */
  useLayoutEffect(() => evenUnderline(bar.current), [path]);
  return (
    <header className="nav" ref={bar}>
      <Link to="/" className="nav-logo"><Logo size={22} /><BetaTag what="TagBalls" /></Link>
      <nav className="nav-links">
        { }
        { }
        <NavPlay path={path} prefetch={() => prefetchRoute('/play')} />
        {/* (each with its dropdown, ui/navDrop.tsx; the label still opens the section's page) */}
        {NAV.map(({ to, label: en, icon: Icon, menu }) => {
          const label = to === '/social' ? t('common.nav.social') : en;
          return (
            <NavDrop key={to} id={menu} path={path} label={label}>
              {(open) => (
                <Link to={to} className={`nav-item${active(path, to) ? ' on' : ''}`} data-tip={`${label}${NAV_BETA.has(to) ? ' (beta)' : ''}: ${to === '/social' ? t('common.nav.socialTip') : NAV_TIP[to] ?? ''}`} aria-label={label} aria-haspopup="menu" aria-expanded={open} data-testid={to === '/social' ? 'nav-social' : `nav-${menu}`}>
                  <Icon size={17} />
                  <span>{label}</span>
                  {to === '/social' && me && <SocialCount />}
                </Link>
              )}
            </NavDrop>
          );
        })}
        <NavMore path={path} fresh={null} />
      </nav>
      <div className="nav-right">
        <NavWait path={path} />
        <NavGroup path={path} />
        <NavVoice />
        {online && <NavOnline />}
        <NavOffline />
        <NavMute />
        <span className="nav-music-wrap"><NavMusic /></span>
        {me === undefined ? (
          <span className="nav-me-skel" />
        ) : me ? (
          <>
<Bell />
<MeMenu me={me} />
          </>
        ) : (
          <Link to="/account" className="btn sm ghost nav-signin">Sign in</Link>
        )}
      </div>
    </header>
  );
}

/* friend requests and unread messages on Social (the account poll's own numbers, lib/social.ts: no request of its own) */
function SocialCount() {
  const { poll } = useSocial();
  const n = (poll?.requests ?? 0) + (poll?.unread ?? 0);
  return n > 0 ? <span className="count-badge nav-social-n" data-testid="nav-social-count" aria-label={`${n} new`}>{n > 99 ? '99+' : n}</span> : null;
}

/* The rested bonus is waiting (server/records.ts RESTED): from me.restedFrom on, rechecked when that time comes. */
function useRested(from?: number) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!from || from <= Date.now()) return;
    const id = setTimeout(() => tick((n) => n + 1), from - Date.now() + 500);
    return () => clearTimeout(id);
  }, [from]);
  return !!from && Date.now() >= from;
}

function MeMenu({ me }: { me: NonNullable<ReturnType<typeof useMe>> }) {
  const [open, setOpen] = useState(false);
  const rested = useRested(me.restedFrom);
  const box = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      caret.current?.focus();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    /* the first item takes focus, so the arrows work at once */
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('.nav-menu [role="menuitem"]')?.focus());
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  /* (its pages are links: Cmd or middle click opens one in a new tab; any click closes the menu) */
  const shut = () => setOpen(false);
  /* the dot: whispers, messages and those in the game you're in (lib/chatUnread.ts), wherever you are */
  const cu = useChatUnread();
  const whispers = cu.dm + cu.gameWhispers;
  const badge = (n: number) => (n > 0 ? <span className="count-badge">{n > 99 ? '99+' : n}</span> : null);
  const keys = (e: React.KeyboardEvent) => {
    const l = [...(box.current?.querySelectorAll<HTMLElement>('.nav-menu [role="menuitem"]') ?? [])];
    const at = l.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : null;
    if (to === null || !l.length) return;
    e.preventDefault();
    l[(to + l.length) % l.length].focus();
  };
  return (
    <div className={`nav-me-box${open ? ' open' : ''}`} ref={box}>
      <Link to={`/u/${encodeURIComponent(me.name)}`} className="nav-me" data-testid="nav-me" aria-label={`Your profile, ${me.displayName || me.name}`} onClick={shut}>
        <span className="nav-avatar">
          {me.flair ? <Flair id={me.flair} size={18} hover=".nav-me" /> : <IconUser size={16} />}
          {/* messages only; the bell covers everything */}
          {whispers > 0 && <span className="nav-dot" data-testid="nav-whispers" aria-label={`${whispers} unread messages`}>{whispers > 9 ? '9+' : whispers}</span>}
          {/* phones: the Rested chip shrinks to a green dot here */}
          {rested && <span className="nav-rested" title="Rested: next game +25% XP, +50% TagCoins" />}
        </span>
        {me.plus && <PlusMark />}
        <span className="nav-me-name">{me.displayName || me.name}</span>
        <span className="lvl-chip">{me.level}°</span>
        <PrestigeMark n={me.prestige} />
        {rested && <span className="rested-chip" title="Next game: +25% XP, +50% TagCoins">Rested</span>}
      </Link>
      <button ref={caret} type="button" className="nav-me-caret" data-testid="nav-me-menu" aria-label="Account menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="nav-menu" role="menu" aria-label="Account" onKeyDown={keys}>
          {rested && <div className="nav-menu-rested"><span className="rested-chip">Rested</span>Next game +25% XP, +50% TagCoins</div>}
          <Link role="menuitem" to="/account" onClick={shut}><IconShield size={16} />Account</Link>
          <Link role="menuitem" to="/settings" onClick={shut}><IconGear size={16} />Settings</Link>
          {FEEDBACK_LIVE && <Link role="menuitem" data-testid="menu-my-feedback" to="/feedback" onClick={shut}><IconList size={16} />Your feedback</Link>}
          <hr />
          <button role="menuitem" className="danger" onClick={async () => { setOpen(false); await signOut(); navigate('/'); }}><IconOut size={16} />Sign out</button>
        </div>
      )}
    </div>
  );
}

function TabBar({ path }: { path: string }) {
  const me = useMe();
  const keep = useGameKeep();
  const meTo = me ? `/u/${encodeURIComponent(me.name)}` : '/account';
  const tabs = [
    { to: '/', label: 'Home', icon: IconHome },
    { to: '/maps', label: 'Maps', icon: IconMap },
    /* (back to a game kept running behind this page, lib/gameKeep.ts) */
    { to: keep.away && keep.href ? keep.href : '/play', label: 'Play', icon: IconPlay, main: true },
    { to: meTo, label: me ? 'Profile' : 'Sign in', icon: IconUser },
  ];
  return (
    <nav className="tabbar">
      {tabs.map(({ to, label, icon: Icon, main }) => (
        <Link key={label} to={to} className={`tab${main ? ' main' : ''}${(to === '/' ? path === '/' : active(path, to)) ? ' on' : ''}`}>
          <span className="tab-ico"><Icon size={main ? 22 : 20} /></span>
          <span className="tab-label">{label}</span>
        </Link>
      ))}
      {/* the top bar's More menu, opening upward (Leaders and the rest are in it) */}
      <NavMore path={path} variant="tab" />
    </nav>
  );
}

function Footer() {
  return (
    <footer className="foot">
      <div className="foot-brand">
        <Logo size={16} />
        <span className="muted">{t('common.footer.freeToPlay', { tagline: TAGLINE_TOP })}</span>
      </div>
      <span className="foot-links">
        { }
        <Link to="/about">{t('common.footer.about')}</Link>
        { }
        {STATUS_LIVE && <Link to="/status">{t('common.footer.status')}</Link>}
        <a href={DISCORD_URL} target="_blank" rel="noreferrer">Discord</a>
        {/* (not until the app has a build: lib/desktopLive.ts) */}
        
        { }
        <FeedbackButton />
        {/* languages: hidden while only English is on offer */}
        <LangPick variant="foot" />
      </span>
      <p className="foot-note">
        TagBalls is an independent game.
        {' '}<Link to="/privacy">{t('common.footer.privacy')}</Link> · <Link to="/terms">{t('common.footer.terms')}</Link>
      </p>
      <BuildStamp />
    </footer>
  );
}

/* a newer build waits for a page change with no music playing and no game kept behind the page (lib/router.ts) */
holdFreshNavWhile(() => musicNow().playing || gameAway());

/* an old link to a page that's off: on to where it went, without a history entry */
function Moved({ to }: { to: string }) {
  useEffect(() => navigate(to, true), [to]);
  return null;
}

/* a ranked seat being held for this room right now (ui/waitDock.tsx keepRankedSeat writes it when you leave one) */
function rankedSeatHeld(room: string) {
  try {
    const v = JSON.parse(localStorage.getItem('tb:rankedSeat') ?? 'null') as { room?: string; until?: number } | null;
    return !!v && v.room === room && (v.until ?? 0) > Date.now();
  } catch {
    return false;
  }
}
