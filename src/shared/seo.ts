import { DEFAULT_DESCRIPTION, OG_IMAGE, coreMeta, modeArt, page, type PageMeta } from './seoCore';
import { TAGLINE_TOP } from './tagline';

export * from './seoCore';

export function staticMeta(path: string): PageMeta {
  if (path === '/wiki' || path === '/wiki/') return { title: page('Wiki'), description: 'How everything in TagBalls works: modes, powerups, XP, ranked, maps, map scripts, bots and more.', path: '/wiki' };
  if (path.startsWith('/wiki/')) {
    const s = path.slice(6);
    const w = undefined;
    return ({ title: page('Wiki'), description: DEFAULT_DESCRIPTION, path, noindex: true });
  }
  if (path === '/devblog' || path === '/devblog/') return { title: page('Dev Blog'), description: 'How TagBalls got here, for other developers: what changed, the numbers, what didn’t work and what you can reuse.', path: '/devblog' };
  const sid = undefined;
  
  if (path.startsWith('/devblog/')) {
    const s = path.slice(9).replace(/\/$/, '');
    const d = undefined;
    
    return ({ title: page('Dev Blog'), description: DEFAULT_DESCRIPTION, path, noindex: true });
  }
  /* Hangouts (shared/hangoutsLive.ts): here, not in the page's first file, which it would grow; the Worker writes it into
     the page, and the Hangouts page sets its own title. Off the sitemap and search while the switch is off; on: its own
     description, no noindex, and the path in PUBLIC_PAGES */
  if (path === '/hangouts') return { title: page('Hangouts'), description: DEFAULT_DESCRIPTION, path, noindex: true };
  return coreMeta(path);
}

export interface GroupLinkInfo {
  code: string;
  name: string;
  /* what it plays: "Quick Play, Capture the flag", "Custom game on Harbor" */
  plays: string;
  size: number;
  max: number;
  locked?: boolean;
  /* a game on now */
  live?: boolean;
  /* the mode it plays, when one (its picture: modeArt) */
  mode?: string;
}
export const isGroupLink = (path: string) => /^\/group\/[a-z0-9]{6}$/.test(path);
export function groupMeta(g: GroupLinkInfo): PageMeta {
  const bits = [g.plays, `${g.size} of ${g.max} in it`, g.live ? 'in a game now' : '', g.locked ? 'password' : ''].filter(Boolean);
  return { title: page(g.name), description: `${bits.join(' · ')}. Join the group on TagBalls, the ${TAGLINE_TOP.toLowerCase()}, free to play.`, path: `/group/${g.code}`, noindex: true, image: modeArt(g.mode) };
}

/* A custom game's invite link (/g/<code>): a game its host listed on the Games list shows its name, map, mode and how
   many play (server/worker.ts liveRooms: only listed games keep their code there); any other code is "Private game"
   with no names. Never indexed; only the Worker writes it (server/seo.ts). */
export interface GameLinkInfo {
  code: string;
  name: string;
  map: string;
  mode: string;
  playing: number;
}
export const isGameLink = (path: string) => /^\/g\/[A-Za-z0-9]{4,12}$/.test(path);
const GAME_MODE: Record<string, string> = { ctf: 'Capture the flag', nf: 'Neutral flag', egg: 'Eggball' };
export function gameMeta(code: string, g: GameLinkInfo | null): PageMeta {
  if (!g) return { title: page('Private game'), description: `A private game on TagBalls, the ${TAGLINE_TOP.toLowerCase()}, free to play. Open the link to join.`, path: `/g/${code}`, noindex: true, image: OG_IMAGE };
  const mode = GAME_MODE[g.mode] ?? 'Custom game';
  return {
    title: page(g.name || 'Custom game'),
    description: `${mode} on ${g.map} · ${g.playing} playing. Join the game on TagBalls, the ${TAGLINE_TOP.toLowerCase()}, free to play.`,
    path: `/g/${g.code}`,
    noindex: true,
    image: modeArt(g.mode),
  };
}
