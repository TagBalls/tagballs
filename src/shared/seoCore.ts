import { MODE_LABEL, type MapMode } from './mapModes';

import { TAGLINE_LINE, TAGLINE_TOP } from './tagline';

export const SITE_URL = 'https://tagballs.example';
export const SITE_NAME = 'TagBalls';
/* the link preview picture, its version in the URL (shared/ogImage.ts): a new picture is a new URL, so apps that cached
   the old one fetch it again; the plain /img/plain.svg serves the same file */
export const OG_IMAGE = `${SITE_URL}/img/plain.svg`;

export interface PageMeta {
  title: string;
  description: string;
  /* the canonical path, from the site root */
  path: string;
  /* keep this page out of search results (private pages, missing maps and players) */
  noindex?: boolean;
  /* og:type: 'website' unless said */
  type?: 'website' | 'profile' | 'article';
  /* the link preview's picture (absolute); OG_IMAGE unless said */
  image?: string;
}

export const modeArt = (_mode?: string | null) => OG_IMAGE;

/* (the tagline, shared/tagline.ts; src/client/index.html has the same words by hand) */
export const ALT_NAMES = ['Tag Balls', 'Tagballs'] as const;
export const DEFAULT_TITLE = `TagBalls: ${TAGLINE_TOP.replace(/\b[a-z]/g, (c) => c.toUpperCase())}`;
export const DEFAULT_DESCRIPTION = `${TAGLINE_LINE} Free multiplayer capture the flag in your browser, no download: play with friends, bots or ranked, and build maps.`;

export const page = (name: string) => `${name} · ${SITE_NAME}`;

/* Pages with fixed words. Anything not here gets the defaults. */
const STATIC: Record<string, { title: string; description: string; noindex?: boolean }> = {
  '/': { title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION },
  '/maps': {
    title: page('Capture the flag maps'),
    description: 'Capture the flag, gravity and Eggball maps for TagBalls: the built-in ones and maps players made in the map editor. Pick one and play free.',
  },
  '/learn': {
    title: page('How to play'),
    description: 'Learn TagBalls in a few minutes: roll your ball, tag the flag carrier, grab their flag and bring it home. Play the guided tutorial or a game against bots.',
  },
  '/updates': {
    title: page('What’s new'),
    description: 'Every TagBalls update, newest first: new features, maps, gameplay changes and fixes.',
  },
  '/about': {
    title: page('About'),
    description: 'TagBalls, also written Tag Balls, is a free capture the flag ball game for your browser. Who runs it, how to reach us and credits.',
  },
  '/leaders': {
    title: page('Leaderboards'),
    description: 'The top TagBalls players today, this week, this month and all time, by score, captures, tags, wins and rating.',
  },
  '/ranked': {
    title: page('Ranked capture the flag'),
    description: 'Ranked TagBalls: your tier, rating and record this season, your last games, the season board, and how placement, tiers and seasons work.',
  },
  '/editor': {
    title: page('Free capture the flag map editor'),
    description: 'Build your own capture the flag map in the browser, test it, and publish it for everyone to play on TagBalls.',
  },
  '/from-classicgame': {
    title: 'TagBalls for ClassicGame players: maps, packs, controls',
    description: 'Your ClassicGame maps, texture packs and account work in TagBalls. What carries over, what is different, the keys, and a free game in your browser.',
  },
  '/tutorial': { title: page('Tutorial'), description: 'A short guided game that takes you from your first roll to beating a bot.' },
  '/games': {
    title: page('Play free multiplayer games'),
    description: 'Join a live TagBalls game in one click: capture the flag, gravity games, Eggball and mini-games. Free in your browser, no download, or start a group.',
  },
  '/minis': {
    title: page('Mini-games'),
    description: 'Quick multiplayer mini-games with balls: Paint the floor, Gold rush and many more. Pick one and play a public game free in your browser.',
  },
  '/courses': {
    title: page('Courses'),
    description: 'Gravity courses to play alone: the official ones and the community\'s, with your best time on each and a run of them back to back.',
  },
  '/records': {
    title: page('Course records'),
    description: 'The TagBalls course ranking: points for every record and top 10 time on the gravity courses, and the newest first clears.',
  },
  '/daily': {
    title: page('Daily courses'),
    description: 'New TagBalls courses every day: the gravity course, the race track and the mini-game arena, each with its own board of run times.',
  },
  '/players': { title: page('Players'), description: 'Find TagBalls players by name, or look through the newest players, the highest levels and who played today.' },
  '/teams': { title: page('Teams'), description: 'TagBalls teams: make one with your own tag, play scrims against other teams and climb the team board.' },
  '/status': { title: page('Status'), description: 'Is TagBalls up? The site and game servers by region, each up, slow or down, with 90 days of uptime and past incidents.' },
  '/privacy': { title: page('Privacy'), description: 'What TagBalls keeps about you, why, who sees it, how long it is kept, and your choices, including deleting your account.' },
  '/terms': { title: page('Terms'), description: 'The terms for playing TagBalls: accounts, playing fair, the maps and things you make, purchases and the service.' },
  '/desktop-signin': { title: page('Desktop sign-in'), description: DEFAULT_DESCRIPTION, noindex: true },
  '/download': { title: page('Download'), description: 'TagBalls for Mac, Windows and Linux: its own window, tabs while you play, and updates that install themselves.' },
  '/lists': { title: page('Map lists'), description: DEFAULT_DESCRIPTION, noindex: true },
  '/replays': { title: page('Replays'), description: DEFAULT_DESCRIPTION, noindex: true },
  '/settings': { title: page('Settings'), description: DEFAULT_DESCRIPTION, noindex: true },
  '/account': { title: page('Account'), description: DEFAULT_DESCRIPTION, noindex: true },
  '/friends': { title: page('Friends'), description: DEFAULT_DESCRIPTION, noindex: true },
  '/feedback': { title: page('Your feedback'), description: DEFAULT_DESCRIPTION, noindex: true },
  '/wait': { title: page('Waiting for players'), description: DEFAULT_DESCRIPTION, noindex: true },
  /* (the joiner page, client/pages/Joiner.tsx) */
  '/play/join': { title: page('Finding a game'), description: DEFAULT_DESCRIPTION, noindex: true },
};

/* the public pages with fixed words that search should find: the Worker writes their head (isSeoPage) and the sitemap
   lists them (server/seo.ts). (/download stays out until its builds are up; /tutorial is a game screen.) */
const ALL_PUBLIC = ['/', '/games', '/maps', '/learn', '/editor', '/minis', '/daily', '/leaders', '/ranked', '/players', '/teams', '/about', '/from-classicgame', '/status', '/privacy', '/terms'] as const;
/* (/status is a 302 to the status page's own host once STATUS_SITE_LIVE: shared/statusLive.ts, server/statusMove.ts;
   the switch is a parameter so scripts/seo-test.ts checks the on path) */
export const publicPages = (siteLive: boolean) => ALL_PUBLIC.filter((p) => !(siteLive && p === '/status'));
export const PUBLIC_PAGES = publicPages(false);
const PUBLIC_SET = new Set<string>(PUBLIC_PAGES);

export const isSeoPage = (path: string) =>
  PUBLIC_SET.has(path) || isArticlePath(path) || /^\/map\/[^/]+$/.test(path) || /^\/u\/[^/]+$/.test(path) || /^\/r\/[^/]+$/.test(path);

/* Game screens (a running game, a replay): the page leaves their title alone, since games set their own. */
export const isGamePath = (path: string) =>
  path === '/play' || path === '/watch' || path === '/tutorial' || path === '/sandbox' || /^\/g\/|^\/replays\//.test(path);

/* Private pages that never belong in search results */
/* (the forums: signed in only, so never indexed: client/pages/Forum.tsx, server/forum.ts) */
const isPrivatePath = (path: string) => isGamePath(path) || /^\/(messages|group|forum|admin|clans?)(\/|$)/.test(path);

export const isArticlePath = (path: string) => /^\/(wiki|devblog)(\/|$)/.test(path);

const NAMED: Record<string, string> = {
  '/clans': 'Clans',
  '/communities': 'Communities',
  '/groups': 'Groups',
  '/league': 'Bot League',
  '/league/lab': 'Bot Lab',
  '/learn/bot-league': 'Bot API',
  '/email': 'Email settings',
  '/bots': 'Play with bots',
};

export function coreMeta(path: string): PageMeta {
  const s = STATIC[path];
  if (s) return { ...s, path };
  if (path.startsWith('/map/')) return { title: page('Map'), description: DEFAULT_DESCRIPTION, path };
  if (path.startsWith('/u/')) return { title: page(safeDecode(path.slice(3))), description: DEFAULT_DESCRIPTION, path, type: 'profile' };
  if (path.startsWith('/lists/')) return { title: page('Map list'), description: DEFAULT_DESCRIPTION, path };
  /* (Adventures: not indexed while ADVENTURE_LIVE is off, client/pages/Adventures.tsx) */
  if (/^\/adventures?(\/|$)/.test(path)) return { title: page(path === '/adventures' ? 'Adventures' : 'Adventure'), description: DEFAULT_DESCRIPTION, path, noindex: true };
  if (path.startsWith('/r/')) return { title: page('Replay'), description: DEFAULT_DESCRIPTION, path, noindex: true };
  if (/^\/messages(\/|$)/.test(path)) return { title: page('Messages'), description: DEFAULT_DESCRIPTION, path, noindex: true };
  if (/^\/forum(\/|$)/.test(path)) return { title: page('Forums'), description: DEFAULT_DESCRIPTION, path, noindex: true };
  const named = NAMED[path] ?? (path.startsWith('/community/') ? 'Community' : path.startsWith('/records/') ? 'Records' : '');
  return { title: named ? page(named) : SITE_NAME, description: DEFAULT_DESCRIPTION, path, noindex: isPrivatePath(path) };
}

export function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
/* cuts at a word near n characters, for descriptions */
export function clip(s: string, n = 160) {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), n - 30)).replace(/[\s,.;:]+$/, '')}…`;
}

export interface MapInfo {
  id: string;
  name: string;
  author: string;
  mode: MapMode;
  gravity?: boolean;
  description?: string;
  plays: number;
}

export function modeName(mode: MapMode, gravity?: boolean) {
  /* (a flag map's kind is a tag on the site, shared/captureLive.ts; to search engines both are capture the flag) */
  const m = mode === 'ctf' || mode === 'nf' ? 'Capture the flag' : MODE_LABEL[mode] ?? 'Capture the flag';
  return gravity ? `${m} with gravity` : m;
}

export function mapMeta(m: MapInfo): PageMeta {
  const mode = modeName(m.mode, m.gravity).toLowerCase();
  /* imported maps' descriptions only credit the maker, which the line below does */
  const lead = m.description && !/^original by /i.test(m.description.trim()) ? `${m.description.trim().replace(/[.!]?$/, '.')} ` : '';
  const plays = m.plays > 0 ? ` Played ${plural(m.plays, 'time')}.` : '';
  /* built-in maps are "by TagBalls", which the title already says */
  const by = m.author && m.author !== SITE_NAME ? ` by ${m.author}` : '';
  return {
    title: page(`${m.name}, a ${mode} map${by}`),
    description: clip(`${lead}${m.name} is a ${mode} map${by || ' built into TagBalls'}.${plays} Play it free.`, 200),
    path: `/map/${encodeURIComponent(m.id)}`,
    image: modeArt(m.mode),
  };
}

export interface UserInfo {
  name: string;
  shown: string;
  /* null when they hide their degree */
  degree: number | null;
}

export function userMeta(u: UserInfo): PageMeta {
  const deg = u.degree === null ? '' : ` Degree ${u.degree}°.`;
  return {
    title: page(u.shown),
    description: `${u.shown} on TagBalls, the ${TAGLINE_TOP.toLowerCase()}, free to play. Stats, ranked rating and recent games.${deg}`,
    path: `/u/${encodeURIComponent(u.name)}`,
    type: 'profile',
  };
}

/* a shared replay (/r/<id>): map, score, players and who shared it, for link previews; kept out of search */
export interface ReplayLinkInfo {
  id: string;
  mapName: string;
  mode: MapMode;
  gravity?: boolean;
  date: number;
  ticks: number;
  score: [number, number];
  players: string[];
  by: string | null;
}

export function replayMeta(r: ReplayLinkInfo): PageMeta {
  const secs = Math.round(r.ticks / 60);
  const len = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const day = new Date(r.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const names = r.players.slice(0, 6);
  const more = r.players.length - names.length;
  const who = names.length ? `${names.join(', ')}${more > 0 ? ` and ${more} more` : ''} on ${r.mapName}` : r.mapName;
  return {
    title: page(`${r.mapName} replay, red ${r.score[0]} blue ${r.score[1]}`),
    description: clip(`${who}. ${modeName(r.mode, r.gravity)}, ${day}, ${len} long.${r.by ? ` Shared by ${r.by}.` : ''} Watch it free.`, 200),
    path: `/r/${encodeURIComponent(r.id)}`,
    noindex: true,
  };
}
