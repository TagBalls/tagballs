import { PLAYER_LEAGUES_ON } from '../../shared/playerLeaguesLive';
import { HANGOUTS_LIVE } from '../../shared/hangoutsLive';
import { CLANS_ON } from '../../shared/clansLive';
import { COMMUNITIES_ON } from '../../shared/communitiesLive';
import { FORUMS_LIVE } from '../../shared/forumsLive';
import { adventureOn } from '../../shared/adventureLive';

export type MenuId = 'play' | 'maps' | 'social' | 'editor';
/* the icon's name (ui/navMenuList.tsx draws it) */
export type MenuIcon = 'play' | 'shield' | 'cup' | 'trophy' | 'hang' | 'spark' | 'grav' | 'egg' | 'flag' | 'map' | 'star' | 'user' | 'clock' | 'brush' | 'cube' | 'bot' | 'users' | 'chat' | 'search' | 'globe' | 'msg' | 'bag' | 'plus' | 'gem' | 'swap' | 'pack';
export interface MenuItem {
  key: string;
  label: string;
  /* its page; an action's href too, for Cmd or middle click */
  to: string;
  icon: MenuIcon;
  /* an action instead of a page on a plain click: Casual and Eggball start a game, Hangout opens one (Hangouts off) */
  act?: 'casual' | 'egg' | 'hangout';
  /* a line above it */
  sep?: true;
}
interface MenuSwitches {
  ranked: boolean;
  leagues: boolean;
  cups: boolean;
  hangouts: boolean;
  clans: boolean;
  communities: boolean;
  forums: boolean;
  adventures: boolean;
  market: boolean;
  /* the Store's weekly shelf tab's name (pages/Store.tsx SHELF_TAB) */
  shelf: string;
}

/* the switches as they are on this page (ranked from lib/rankedOn.ts and the shelf's name are the caller's) */
export const liveSwitches = (ranked: boolean, shelf: string): MenuSwitches => ({
  ranked,
  leagues: PLAYER_LEAGUES_ON,
  cups: false,
  hangouts: HANGOUTS_LIVE,
  clans: CLANS_ON,
  communities: COMMUNITIES_ON,
  forums: FORUMS_LIVE,
  adventures: adventureOn(),
  market: false,
  shelf,
});

const on = <T>(ok: boolean, x: T): T[] => (ok ? [x] : []);

export function buildMenus(s: MenuSwitches): Record<MenuId, MenuItem[]> {
  return {
    play: [
      /* (Casual is Capture's casual game, as Home's Casual was; the Play page has the rest of the ways to play) */
      { key: 'casual', label: 'Casual', to: '/play?mode=ctf', icon: 'play', act: 'casual' },
      ...on(s.ranked, { key: 'ranked', label: 'Ranked', to: '/ranked', icon: 'shield' as const }),
      /* (Leagues replaced Cups: shared/playerLeaguesLive.ts; Cups only while their own switch is on) */
      ...(s.leagues ? [{ key: 'leagues', label: 'Leagues', to: '/leagues', icon: 'cup' as const }] : on(s.cups, { key: 'cups', label: 'Cups', to: '/cups', icon: 'cup' as const })),
      { key: 'leaders', label: 'Leaderboards', to: '/leaders', icon: 'trophy' },
      s.hangouts ? { key: 'hangouts', label: 'Hangouts', to: '/hangouts', icon: 'hang', sep: true } : { key: 'hangout', label: 'Hangout', to: '/games', icon: 'hang', act: 'hangout', sep: true },
      { key: 'minis', label: 'Mini-games', to: '/minis', icon: 'spark' },
      { key: 'gravity', label: 'Gravity games', to: '/courses', icon: 'grav' },
      { key: 'egg', label: 'Eggball', to: '/play?mode=egg', icon: 'egg', act: 'egg' },
      { key: 'learn', label: 'How to play', to: '/learn', icon: 'flag', sep: true },
    ],
    maps: [
      { key: 'featured', label: 'Featured', to: '/maps', icon: 'star' },
      { key: 'browse', label: 'All maps', to: '/maps?tab=browse', icon: 'map' },
      { key: 'week', label: 'In Quick Play', to: '/maps?tab=play', icon: 'play' },
      { key: 'mine', label: 'My maps', to: '/maps/mine', icon: 'user' },
      { key: 'daily', label: 'Daily lap', to: '/daily', icon: 'clock', sep: true },
      ...on(s.adventures, { key: 'adventures', label: 'Adventures', to: '/adventures', icon: 'map' as const }),
    ],
    social: [
      { key: 'friends', label: 'Friends', to: '/friends', icon: 'users' },
      { key: 'messages', label: 'Messages', to: '/messages', icon: 'msg' },
      { key: 'players', label: 'Players', to: '/players', icon: 'search' },
      { key: 'groups', label: 'Groups', to: '/groups', icon: 'users' },
      { key: 'teams', label: 'Teams', to: '/teams', icon: 'shield', sep: true },
      ...on(s.clans, { key: 'clans', label: 'Clans', to: '/clans', icon: 'trophy' as const }),
      ...on(s.communities, { key: 'communities', label: 'Communities', to: '/communities', icon: 'globe' as const }),
      ...on(s.forums, { key: 'forums', label: 'Forums', to: '/forum', icon: 'chat' as const, sep: true as const }),
    ],
    editor: [
      { key: 'editor', label: 'Map editor', to: '/editor', icon: 'brush' },
      { key: 'sandbox', label: 'Sandbox', to: '/sandbox', icon: 'cube' },
    ],
  };
}
