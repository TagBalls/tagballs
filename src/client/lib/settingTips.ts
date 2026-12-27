import { LIGHT_NET_ON } from '../../shared/lightNetLive';

export const NET_TIP: Record<string, string> = {
  auto: 'Classic, or Light if your computer can\u2019t keep up.',
  classicgame: 'Your keys show about half a ping late, in step with the server, so there is almost nothing to correct. Smoothest.',
  classic: 'Your ball moves the moment you press. When the server disagrees it is corrected, so it can snap.',
  off: LIGHT_NET_ON ? 'No physics on your computer. Your ball moves about a ping after your key. Easiest on slow computers.' : 'Everything as the server had it, a ping late.',
};
/* the whole picker's help, one line per choice (Settings and Quick settings: a .has-tip.tip-lines row) */
export const NETCODE_TIP = [`Automatic: ${NET_TIP.auto}`, `Classic: ${NET_TIP.classicgame}`, `Instant: ${NET_TIP.classic}`, `${LIGHT_NET_ON ? 'Light' : 'Off'}: ${NET_TIP.off}`].join('\n');
/* Settings, Network: Connection (lib/netPath.ts) */
export const CONNECTION_TIP = [
  'Automatic: WebSocket, and WebTransport when your connection drops packets.',
  'WebSocket: always.',
  'WebTransport always: every game, if your network lets it through.',
].join('\n');
/* the same row as a choice of two (shared/connChoiceLive.ts): nothing moves by itself */
export const CONNECTION_CHOICE_TIP = ['WebSocket: the default. Works everywhere. A dropped packet holds up the rest.', 'WebTransport: copes better when your connection drops packets. Some networks block it.', 'In a game, switch from the connection details at the top right.'].join('\n');
/* each quality, what it turns off (game/render.ts quality and low, view3d.ts; Auto: pages/Play.tsx steps it down and up) */
export const QUALITY_TIP: Record<string, string> = {
  auto: 'Turns effects down by itself if the game stutters, and back up when it can.',
  high: 'Sharpest picture and every effect.',
  medium: 'Less sharp, no floor light-up or shadows, moving pieces less smooth.',
  low: 'Lowest resolution. No pops, glows, scenery or wall detail. For slow computers.',
};
export const QUALITY_ROW_TIP = (['auto', 'high', 'medium', 'low'] as const).map((q) => `${q[0].toUpperCase() + q.slice(1)}: ${QUALITY_TIP[q]}`).join('\n');
/* (game/frameRate.ts) the Frame rate row's lines */
export const FRAME_RATE_TIP = 'Auto: every refresh, or a steady lower rate when that does not hold.\nScreen: every refresh.\nA number: capped at about that rate.\n30: steadier on a slow computer.';
/* Game event messages (lib/visualToggles.ts eventMsgsOn) */
export const EVENT_MSGS_TIP = 'Messages like who took, returned or captured a flag. Off by default; a custom game’s host can show them unless you picked Off here.';

export const BACKDROP_TIP = 'What is behind the map, on your screen only. Auto uses your texture pack\'s backdrop, or Space if it has none.';
