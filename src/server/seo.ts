/* Search and link previews. The site is one page app, so every address serves the same index.html; for the pages
   people share and search finds, the Worker writes that page's own title, description, canonical address and
   og/twitter tags into the HTML first (servePage), and serves /sitemap.xml. Map and player details come from home
   base in one small call (seoLookup), cached, and any failure just serves the defaults. Plain string edits, no
   HTMLRewriter, so the same code runs in tests under Node. */
import { profileHidden } from './privacy';
import type { Db, UserRow } from './db';
import type { MapDef } from '../shared/map';
import { visibilityOf } from './mapVisibility';
import { BUILTIN_BY_ID, LISTED_MAPS, builtinAdded } from '../shared/maps';
import { levelForXp } from '../shared/protocol';

import { DEFAULT_DESCRIPTION, PUBLIC_PAGES, isGameLink, isGroupLink, isSeoPage as isSeoPageCore, SITE_NAME, SITE_URL, gameMeta, groupMeta, mapMeta, replayMeta, safeDecode, staticMeta, userMeta, type GameLinkInfo, type GroupLinkInfo, type MapInfo, type PageMeta, type ReplayLinkInfo, type UserInfo } from '../shared/seo';

import { getShare, sharingOn } from './replayShares';

import { CLANS_ON } from '../shared/clansLive';
import { clanSeo } from './clans';
import { isAppItemPath, isAppPath } from './appRoutes';
import { looksLikeFile } from './assetMiss';

const SITEMAP_PAGES: { path: string; lastmod?: number }[] = [
  ...PUBLIC_PAGES.map((path) => ({ path })),
  /* a series with a part (one with only a plan stays off the sitemap until its first part is up) */
  ...[],
  { path: '/wiki' },
];

/* ---------- home base side (World) ---------- */

type SeoAnswer =
  | { kind: 'map'; map: MapInfo | null; hidden?: boolean }
  | { kind: 'user'; user: UserInfo | null }
  | { kind: 'replay'; replay: ReplayLinkInfo | null }
  | { kind: 'group'; group: GroupLinkInfo | null }
  | { kind: 'game'; game: GameLinkInfo | null }
  | { kind: 'clan'; clan: { name: string; tag: string } | null }
  | { kind: 'sitemap'; pages: { path: string; lastmod?: number }[] };

/* GET /__internal/seo?map=<id> | ?user=<name> | ?sitemap=1. Public facts only: a player's name, and their degree
   unless they hide it; banned accounts answer as missing. */
/* ?group=<code>: a group link's public facts (groups.ts linkInfo, the same as its chat card) */
/* ?game=<code>: a custom game its host listed (World's live games; null for any other code: "Private game") */
export function seoLookup(db: Db, hidden: Set<string>, resolveMap: (id: string) => MapDef | null, url: URL, groupInfo?: (code: string) => GroupLinkInfo | null, gameInfo?: (code: string) => GameLinkInfo | null): SeoAnswer {
  /* ?clan=<address>: a live clan by its address or an old name it holds (clans.ts clanSeo); null while Clans are off */
  const clanAt = url.searchParams.get('clan');
  if (clanAt !== null) return { kind: 'clan', clan: CLANS_ON ? clanSeo(db.sql, clanAt) : null };
  const groupCode = url.searchParams.get('group');
  if (groupCode !== null) return { kind: 'group', group: groupInfo?.(groupCode) ?? null };
  const gameCode = url.searchParams.get('game');
  if (gameCode !== null) return { kind: 'game', game: gameInfo?.(gameCode) ?? null };
  const mapId = url.searchParams.get('map');
  if (mapId !== null) {
    const def = resolveMap(mapId);
    /* a private map answers as missing; an unlisted one keeps its link preview but isn't indexed (mapVisibility.ts) */
    const vis = visibilityOf(db.sql, mapId);
    if (!def || vis === 'private') return { kind: 'map', map: null };
    return { kind: 'map', map: infoOf(def, mapId, db.mapStat(mapId)?.plays ?? 0), hidden: hidden.has(mapId) || vis === 'unlisted' };
  }
  /* a shared replay (replayShares.ts): the names in it and who shared it */
  const replayId = url.searchParams.get('replay');
  if (replayId !== null) {
    const r = sharingOn(db) ? getShare(db.sql, replayId) : null;
    if (!r) return { kind: 'replay', replay: null };
    const players = r.players.filter((p) => p.team === 1 || p.team === 2).sort((a, b) => Number(a.bot) - Number(b.bot)).map((p) => p.name);
    return { kind: 'replay', replay: { id: r.id, mapName: r.mapName, mode: r.mode, gravity: r.gravity, date: r.date, ticks: r.ticks, score: r.score, players, by: r.by ? r.by.displayName || r.by.name : null } };
  }
  const name = url.searchParams.get('user');
  if (name !== null) {
    const u = db.userByName(name) as UserRow | undefined;
    /* (privacy.ts: an account under 13 or waiting to be deleted has no public page) */
    if (!u || (u.banned_until ?? 0) > Date.now() || profileHidden(u)) return { kind: 'user', user: null };
    let st: { showDegree?: unknown } = {};
    try {
      st = JSON.parse(u.settings || '{}');
    } catch {}
    return { kind: 'user', user: { name: u.name, shown: u.display_name || u.name, degree: st.showDegree === false ? null : levelForXp(u.xp) } };
  }
  const pages: { path: string; lastmod?: number }[] = [...SITEMAP_PAGES];
  for (const m of LISTED_MAPS) if (!hidden.has(m.id)) pages.push({ path: `/map/${encodeURIComponent(m.id)}`, lastmod: builtinAdded(m.id) });
  for (const r of db.sql.all<{ id: string; updated: number }>("SELECT id, updated FROM maps WHERE visibility = 'public' ORDER BY updated DESC LIMIT 20000"))
    pages.push({ path: `/map/${encodeURIComponent(r.id)}`, lastmod: r.updated });
  return { kind: 'sitemap', pages };
}

/* the pages the Worker writes a head for: shared/seoCore.ts's, and group and game invite links (their head only the
   Worker writes) */
/* clan pages while Clans are on: their head says noindex, and a clan that isn't there is a real 404 */
const isClanPath = (path: string) => path === '/clans' || /^\/clan\/[^/]+$/.test(path);
export const isSeoPage = (path: string) => isSeoPageCore(path) || isGroupLink(path) || isGameLink(path) || (CLANS_ON && isClanPath(path));

const isUnknownPage = (path: string) => !looksLikeFile(path) && !isAppPath(path);
/* A page that names one thing by its id (a team, a map list, a clip, a match) and has no head of its own above: the
   Worker can't tell a real one from a made-up one without a lookup, so every one gets a neutral title and noindex,
   kept 200. Group and game links stay as they are: a player opening one gets the page untouched (servePage). */
const isItemPage = (path: string) => isAppItemPath(path) && !isSeoPage(path) && !looksLikeFile(path) && !path.startsWith('/group/') && !path.startsWith('/g/');
/* the pages the Worker's last branch (worker.ts, after every route) writes a head for */
export const isFallbackPage = (path: string) => isUnknownPage(path) || isItemPage(path);
const notFoundMeta = (path: string): PageMeta => ({ title: `Page not found · ${SITE_NAME}`, description: DEFAULT_DESCRIPTION, path, noindex: true });

const infoOf = (def: MapDef, id: string, plays: number): MapInfo => ({ id, name: def.name, author: def.author, mode: def.mode, gravity: !!def.gravity, description: def.description, plays });

/* ---------- HTML ---------- */

/* sets a tag's attribute value, or adds the tag before </head> if the page doesn't have it */
function setTag(html: string, find: RegExp, tag: string) {
  return find.test(html) ? html.replace(find, () => tag) : html.replace('</head>', () => `    ${tag}\n  </head>`);
}

/* Writes a page's words into index.html. Only the head changes. */
function applyMeta(html: string, m: PageMeta, extraHead = ''): string {
  const url = `${SITE_URL}${m.path}`;
  const title = undefined, desc = undefined;
  let out = html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${title}</title>`);
  const named = (n: string) => new RegExp(`<meta\\s+name="${n}"[^>]*>`);
  const prop = (p: string) => new RegExp(`<meta\\s+property="${p}"[^>]*>`);
  out = setTag(out, named('description'), `<meta name="description" content="${undefined}" />`);
  out = setTag(out, /<link\s+rel="canonical"[^>]*>/, `<link rel="canonical" href="${undefined}" />`);
  out = setTag(out, prop('og:type'), `<meta property="og:type" content="${m.type ?? 'website'}" />`);
  out = setTag(out, prop('og:url'), `<meta property="og:url" content="${undefined}" />`);
  out = setTag(out, prop('og:title'), `<meta property="og:title" content="${title}" />`);
  out = setTag(out, prop('og:description'), `<meta property="og:description" content="${undefined}" />`);
  const image = undefined;
  out = setTag(out, prop('og:image'), `<meta property="og:image" content="${undefined}" />`);
  out = setTag(out, named('twitter:title'), `<meta name="twitter:title" content="${title}" />`);
  out = setTag(out, named('twitter:description'), `<meta name="twitter:description" content="${undefined}" />`);
  out = setTag(out, named('twitter:image'), `<meta name="twitter:image" content="${undefined}" />`);
  if (m.noindex) out = setTag(out, named('robots'), '<meta name="robots" content="noindex" />');
  /* structured data describes the game and the site, so it stays on the home page only (a page adds its own: its
     breadcrumbs, a devblog post its article) */
  if (m.path !== '/') out = out.replace(/\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
  if (extraHead) out = out.replace('</head>', () => `    ${extraHead}\n  </head>`);
  return out;
}

/* JSON-LD for a page, safe inside <script> */
const ldScript = (data: object) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

const PUBLIC_SET = new Set<string>(PUBLIC_PAGES);
const ownName = (title: string) => title.replace(/ · TagBalls$/, '');
const sectionCrumb = (path: string) => ({ name: ownName(staticMeta(path).title), path });
function breadcrumbs(m: PageMeta, map?: MapInfo | null): { name: string; path: string }[] | null {
  const p = m.path;
  if (m.noindex || p === '/') return null;
  const home = { name: 'Home', path: '/' };
  const sid = undefined;
  
  if (/^\/map\/[^/]+$/.test(p)) return [home, sectionCrumb('/maps'), { name: map?.name ?? ownName(m.title), path: p }];
  if (PUBLIC_SET.has(p) || p === '/wiki' || p === '/devblog') return [home, { name: ownName(m.title), path: p }];
  return null;
}
function breadcrumbLd(m: PageMeta, map?: MapInfo | null): string {
  const crumbs = breadcrumbs(m, map);
  if (!crumbs) return '';
  return ldScript({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${SITE_URL}${c.path}` })),
  });
}

function sitemapXml(pages: { path: string; lastmod?: number }[]): string {
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  const rows = pages.map((p) => `  <url><loc>${undefined}</loc>${p.lastmod ? `<lastmod>${day(p.lastmod)}</lastmod>` : ''}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join('\n')}\n</urlset>\n`;
}

/* ---------- Worker side ---------- */

interface SeoDeps {
  assets: (req: Request) => Promise<Response>;
  /* asks home base: path and query of /__internal/seo */
  world: (query: string) => Promise<Response>;
  /* skip lookups (maintenance) */
  offline?: boolean;
}

/* Lookups are cached for 10 minutes: in this isolate, and in Cloudflare's cache for this data center. A group's (its
   member count changes) for a minute. */
const TTL = 600_000;
const ttlOf = (query: string) => (query.startsWith('group=') || query.startsWith('game=') || query.startsWith('clan=') ? 60_000 : TTL);
const memo = new Map<string, { at: number; v: SeoAnswer }>();
const edgeCache = () => (globalThis as { caches?: { default?: Cache } }).caches?.default;

async function lookup(deps: SeoDeps, query: string): Promise<SeoAnswer | null> {
  if (deps.offline) return null;
  const hit = memo.get(query);
  if (hit && Date.now() - hit.at < ttlOf(query)) return hit.v;
  const key = `${SITE_URL}/__seo/${query}`;
  const cache = edgeCache();
  try {
    const cached = await cache?.match(key);
    if (cached) {
      const v = (await cached.json()) as SeoAnswer;
      remember(query, v);
      return v;
    }
  } catch {}
  /* home base answers in well under a second; past that, serve the defaults */
  const res = await Promise.race([deps.world(query).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
  if (!res?.ok) return null;
  const text = await res.text().catch(() => '');
  let v: SeoAnswer;
  try {
    v = JSON.parse(text) as SeoAnswer;
  } catch {
    return null;
  }
  remember(query, v);
  try {
    await cache?.put(key, new Response(text, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttlOf(query) / 1000}` } }));
  } catch {}
  return v;
}

function remember(query: string, v: SeoAnswer) {
  if (memo.size > 500) memo.clear();
  memo.set(query, { at: Date.now(), v });
}

interface PageInfo {
  meta: PageMeta;
  map?: MapInfo | null;
  missing?: boolean;
}

async function pageInfo(path: string, deps: SeoDeps): Promise<PageInfo> {
  if (isUnknownPage(path)) return { meta: notFoundMeta(path), missing: true };
  const base = staticMeta(path);
  if (path.startsWith('/map/')) {
    const id = safeDecode(path.slice(5));
    const a = await lookup(deps, `map=${encodeURIComponent(id)}`);
    /* home base didn't answer: built-in maps still have their words, without plays */
    if (a?.kind !== 'map') {
      const info = BUILTIN_BY_ID[id] ? infoOf(BUILTIN_BY_ID[id], id, 0) : null;
      return info ? { meta: mapMeta(info), map: info } : { meta: base };
    }
    if (!a.map) return { meta: { ...base, title: 'Map not found · TagBalls', noindex: true }, missing: true };
    return { meta: { ...mapMeta(a.map), noindex: a.hidden }, map: a.map };
  }
  if (path.startsWith('/u/')) {
    const name = safeDecode(path.slice(3));
    const a = await lookup(deps, `user=${encodeURIComponent(name)}`);
    if (a?.kind !== 'user') return { meta: base };
    if (!a.user) return { meta: { ...base, title: 'Player not found · TagBalls', description: DEFAULT_DESCRIPTION, noindex: true }, missing: true };
    return { meta: userMeta(a.user) };
  }
  if (path.startsWith('/group/')) {
    const a = await lookup(deps, `group=${encodeURIComponent(path.slice(7))}`);
    if (a?.kind !== 'group' || !a.group) return { meta: { ...base, title: 'Group · TagBalls', noindex: true } };
    return { meta: groupMeta(a.group) };
  }
  if (CLANS_ON && isClanPath(path)) {
    if (path === '/clans') return { meta: { ...base, title: `Clans · ${SITE_NAME}`, noindex: true } };
    const a = await lookup(deps, `clan=${encodeURIComponent(path.slice(6))}`);
    if (a?.kind !== 'clan') return { meta: { ...base, noindex: true } };
    if (!a.clan) return { meta: { ...base, title: `Clan not found · ${SITE_NAME}`, noindex: true }, missing: true };
    return { meta: { ...base, title: `${a.clan.name} [${a.clan.tag}] · ${SITE_NAME}`, noindex: true } };
  }
  if (isGameLink(path)) {
    const code = path.slice(3);
    const a = await lookup(deps, `game=${encodeURIComponent(code)}`);
    /* (home base didn't answer: the private game's words, which say nothing about it) */
    return { meta: gameMeta(code, a?.kind === 'game' ? a.game : null) };
  }
  if (path.startsWith('/r/')) {
    const a = await lookup(deps, `replay=${encodeURIComponent(safeDecode(path.slice(3)))}`);
    if (a?.kind !== 'replay') return { meta: base };
    if (!a.replay) return { meta: { ...base, title: 'Replay not found · TagBalls' }, missing: true };
    return { meta: replayMeta(a.replay) };
  }
  if (/^\/(wiki|devblog)\/./.test(path) && base.noindex) return { meta: { ...base, title: base.title.startsWith('Wiki') ? 'Wiki page not found · TagBalls' : 'Post not found · TagBalls' }, missing: true };
  if (isItemPage(path)) return { meta: { ...base, noindex: true } };
  return { meta: base };
}

/* Link preview fetchers and search crawlers. Group and game links are looked up for these only: a player opening the
   link gets the page as it is, with no call to home base (the game sets its own title). */
const PREVIEW_BOT = /bot|crawl|spider|slurp|facebookexternalhit|facebookcatalog|embedly|iframely|preview|whatsapp|telegram|discord|slack|skype|vkshare|pinterest|linkedin|mastodon|bluesky|redditbot|quora link/i;
const isPreviewBot = (ua: string | null) => !!ua && PREVIEW_BOT.test(ua);

const CANONICAL_HOST = /^(www\.)?tagballs\.com$/;

const HOME_BACKDROP_PRELOAD = '';

/* index.html with this page's head and words. Anything that isn't a plain 200 HTML page passes through untouched. */
export async function servePage(req: Request, deps: SeoDeps): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const moved = null;
  
  /* a player opening a group or game link: the page as it is (isPreviewBot) */
  if ((isGroupLink(path) || isGameLink(path)) && !isPreviewBot(req.headers.get('user-agent'))) return deps.assets(req);
  /* always the whole page (a 304 for an older copy would skip the new head) */
  const plain = new Headers(req.headers);
  plain.delete('if-none-match');
  plain.delete('if-modified-since');
  const res = await deps.assets(new Request(req, { headers: plain }));
  try {
    const page = res.status === 200 && (res.headers.get('content-type') ?? '').includes('text/html');
    /* (HEAD: an address the app has no page for is a 404 there too, for link checkers) */
    if (req.method === 'HEAD' && page && isUnknownPage(path)) {
      const h = new Headers(res.headers);
      h.delete('content-length');
      h.delete('etag');
      return new Response(null, { status: 404, headers: h });
    }
    if (req.method !== 'GET' || !page) return res;
    const [html, info] = await Promise.all([res.clone().text(), pageInfo(path, deps).catch((): PageInfo => ({ meta: staticMeta(path) }))]);
    const { meta } = info;
    /* the home page's hero picture loads with the page instead of after the script (it's the largest thing on screen) */
    const extra = path === '/' ? HOME_BACKDROP_PRELOAD : [info.missing ? '' : breadcrumbLd(meta, info.map)].filter(Boolean).join('\n    ');
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    headers.delete('etag');
    if (!CANONICAL_HOST.test(url.hostname)) headers.set('x-robots-tag', 'noindex');
    /* (a group or game link's preview has no words of its own to show) */
    const body = undefined;
    const out = applyMeta(html, meta, extra);
    return new Response(out, { status: info.missing ? 404 : 200, headers });
  } catch {
    return res;
  }
}

/* /sitemap.xml: cached an hour; without home base it still lists the pages and built-in maps */
let sitemapMemo: { at: number; xml: string } | null = null;
export async function serveSitemap(deps: SeoDeps): Promise<Response> {
  const headers = { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' };
  if (sitemapMemo && Date.now() - sitemapMemo.at < 3_600_000) return new Response(sitemapMemo.xml, { headers });
  const a = await lookup(deps, 'sitemap=1').catch(() => null);
  const pages = a?.kind === 'sitemap'
    ? a.pages
    : [...SITEMAP_PAGES, ...LISTED_MAPS.map((m) => ({ path: `/map/${encodeURIComponent(m.id)}`, lastmod: builtinAdded(m.id) }))];
  /* this build's pages first (an answer cached before a deploy may lack new ones), then home base's maps, once each */
  const seen = new Set<string>();
  const xml = sitemapXml([...SITEMAP_PAGES, ...pages].filter((p) => !seen.has(p.path) && !!seen.add(p.path)));
  if (a) sitemapMemo = { at: Date.now(), xml };
  return new Response(xml, { headers });
}
