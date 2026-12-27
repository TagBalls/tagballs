import { JOINER_PATH } from '../shared/joinerPageLive';
import { isStatusPath } from '../shared/statusLive';

/* path === '...' */
const APP_EXACT: ReadonlySet<string> = new Set([
  '/', '/tutorial', '/bots', '/practice', '/practice/play', '/sandbox', '/perf-test', JOINER_PATH, '/play', '/watch',
  '/maps', '/maps/mine', '/feedback', '/forum', '/about', '/from-classicgame', '/status', '/privacy',
  '/terms', '/email', '/daily', '/records', '/courses', '/adventures', '/lists', '/games', '/groups',
  '/play-with-friends', '/minis', '/hangouts', '/wait', '/leagues', '/editor', '/leaders', '/ranked', '/settings',
  '/learn', '/how', '/learn/bot-league', '/league/lab', '/download', '/desktop-signin', '/account',
  '/social',
  '/friends', '/teams', '/communities', '/clans', '/players', '/replays', '/replays/open', '/messages',
]);

/* path.startsWith('...') */
const APP_PREFIXES: readonly string[] = ['/course/', '/devblog/', '/forum/', '/map/', '/stats/map/', '/records/', '/lists/', '/leagues/', '/wiki/', '/league/', '/messages/'];

/* path.match(/.../), /.../.test(path), /.../.exec(path): written exactly as App.tsx writes them */
const APP_PATTERNS: readonly RegExp[] = [
  /^\/h\/(h[a-z0-9]{7})$/,
  /^\/g\/([\w]+)$/,
  /^\/draft\/(d-[a-z0-9]{6,16})$/,
  /^\/replays\/(?!open$)([\w-]+)$/,
  /^\/r\/([\w-]+)$/,
  /^\/game-replay\/([A-Za-z0-9]{12})$/,
  /^\/clips\/([\w-]+)$/,
  /^\/hc\/([\w-]+)$/,
  /^\/league\/replay\/(c?\d+)$/,
  /^\/adventure\/(a\d{1,15})(\/play|\/edit)?$/,
  /^\/u\/(.+)$/,
  /^\/m\/\d+$/,
  /^\/compare\/[^/]+\/[^/]+$/,
  /^\/communities\/\d{1,15}$/,
  /^\/community\/[^/]+$/,
  /^\/clan\/[^/]+$/,
  /^\/group\/[a-z0-9]{6}$/,
  /^\/setup\/[a-z0-9]{8}$/,
  /^\/team\/[A-Za-z0-9]{1,8}$/,
  /^\/wishlist\/[^/]+$/,
  /^\/place\/[^/]+$/,
];

/* an address with a page of its own in the app (else the app shows its not-found page) */
export const isAppPath = (path: string) => APP_EXACT.has(path) || isStatusPath(path) || isAppItemPath(path);

/* an address that names one thing by its id or name (a team, a list, a clip, a match): a prefix or a pattern above,
   never a page of its own (/league/lab is under /league/) */
export const isAppItemPath = (path: string) => !APP_EXACT.has(path) && (APP_PREFIXES.some((p) => path.startsWith(p)) || APP_PATTERNS.some((re) => re.test(path)));
