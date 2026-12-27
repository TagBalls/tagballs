import { navigate } from './router';
import { getSettings, setSettings } from './settings';
import { keptHref } from './gameKeep';
import { frameGameNow } from './playWindow';
import { lineLabel, lineOf, type Queue } from '../../shared/maps/queues';
import { inCasual, setLookStopped, startLook, waitState } from './waitLine';
import { JOINER2_ON } from '../../shared/joinerLive';
import { isJoinerRoom } from '../../shared/joinerRules';
import { keepLooking } from './waitPlan';
import { askLookPanel } from './cornerPanel';
import { prefetchRoomRs } from './physicsReady';

/* the line the Play button plays: the last one you picked, else Capture the flag */
export function lastLine(): string {
  const m = lineOf(getSettings().playMode);
  return m && m !== 'any' ? m : 'ctf';
}
/* (the names players know: the cards' Gravity games, Mini-games for the mini-games line) */
const NAMES: Record<string, string> = { gravity: 'Gravity games', mini: 'Mini-games' };
const lineName = (line: string) => NAMES[lineOf(line)] ?? lineLabel(lineOf(line) as Queue);
export const lastLineLabel = () => lineName(lastLine());

/* the public line of the game you're in now (from the address it joined, else its map), or null (none, or a private game) */
export function currentLine(): string | null {
  const g = frameGameNow();
  if (!g || g.closed || !g.room || g.room.private) return null;
  const href = keptHref() || location.pathname + location.search;
  const asked = new URLSearchParams(href.split('?')[1] ?? '').get('mode');
  if (asked) return lineOf(asked);
  const def = g.map?.def;
  if (!def) return null;
  /* (as shared/maps homeModeOf, without loading every map: Boostball's arena is its own line) */
  return def.gravity ? 'gravity' : def.mode === 'mini' && (def as { mini?: string }).mini === 'boostball' ? 'boost' : lineOf(def.mode);
}

/* the lines the Casual joiner plays (JOINER2_LIVE): Capture's (classic and neutral flag) */
const CASUAL = new Set(['ctf', 'nf', 'any']);
/* Casual: in the pool (unless in it already), the joiner's panel open here; on the Play page its Casual card is the
   panel (ui/playCards.tsx), so the corner's stays shut */
export const onPlayPage = (path = location.pathname, search = location.search) => path === '/games' && !/[?&]tab=(groups|staff)\b/.test(search);
function startCasual() {
  const w = waitState();
  if (!inCasual() && !w.ready) void startLook('any', { j2: true });
  if (!onPlayPage()) askLookPanel(location.pathname);
}

/* a game page's address for a line (the mini-games line can name a mini-game) */
const linePath = (line: string, map?: string) => `/play?mode=${encodeURIComponent(line)}${map ? `&map=${encodeURIComponent(map)}` : ''}`;

/* Play a line: remembered for the Play button; the game you're in already: nothing (or back to it); else there */
export function playLine(line: string, map?: string) {
  const l = lineOf(line);
  /* (the Rust room's module on its way now, if no hover or focus asked for it: lib/physicsReady.ts) */
  prefetchRoomRs();
  /* (a Play pressed is the player's own start: a stopped look may start again, lib/waitLine.ts lookStopped) */
  setLookStopped(false);
  if (l !== 'mini' || !map) setSettings({ playMode: l });
  /* the Casual joiner (JOINER2_LIVE): Capture's Play puts you in the pool and opens its panel; you stay where you are
     (in a joiner game already: back to it) */
  if (JOINER2_ON && !map && CASUAL.has(l)) {
    const jg = frameGameNow();
    if (jg && !jg.closed && jg.room && isJoinerRoom(jg.room.id)) {
      const back = keptHref();
      if (back && back.split('?')[0] !== location.pathname) navigate(back);
      return;
    }
    return startCasual();
  }
  /* waiting in a game the joiner put you in, and Capture picked again: back to that game, the joiner's panel open */
  const g = frameGameNow();
  const w = waitState();
  if (!map && keepLooking(l, { looking: w.want && w.look, inGame: !!g && !g.closed && !!g.room, mode: w.mode })) {
    const back = keptHref();
    const to = back && back.split('?')[0] !== location.pathname ? back : null;
    if (to) navigate(to);
    askLookPanel(to ? to.split('?')[0] : location.pathname);
    return;
  }
  const here = currentLine();
  if (here === l && !map) {
    const back = keptHref();
    if (back && back.split('?')[0] !== location.pathname) navigate(back);
    return;
  }
  navigate(linePath(l, map));
}
