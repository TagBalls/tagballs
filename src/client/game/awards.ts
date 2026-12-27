/* End-of-game awards, worked out from the final stats: the best at something gets its title (ties share it). Each
   award needs a real showing (a minimum), so a quiet game hands out few. Names use the genre's slang where it fits. */
import type { PlayerStats } from '../../shared/protocol';
import { capName } from './capNames';

interface Award {
  id: string;
  title: string;
  icon: string;
  /* why, in a few words: "3 caps", "41 s holding" */
  why: string;
  ids: number[];
}

interface P { id: number; team: number; bot?: boolean; stats: PlayerStats }

const secs = (ticks: number) => `${Math.round(ticks / 60)} s`;

/* (a title from the best value: '' hands out nothing) */
const DEFS: { id: string; title: string | ((v: number) => string); icon: string | ((v: number) => string); value: (s: PlayerStats) => number; min: number; why: (v: number) => string }[] = [
  /* the most caps, by name (capNames.ts): Brace for 2 up to Double hat trick for 6; 7 and up leave it to Cap god */
  { id: 'capname', title: capName, icon: (v) => (v % 3 === 0 ? '🎩' : '⚑'), value: (s) => s.captures, min: 2, why: (v) => `${v} caps` },
  { id: 'capgod', title: 'Cap god', icon: '⚑', value: (s) => s.captures, min: 2, why: (v) => `${v} caps` },
  { id: 'offense', title: 'Offense master', icon: '➶', value: (s) => s.off ?? 0, min: 60, why: (v) => `${v} offense` },
  { id: 'defense', title: 'Defense god', icon: '⛨', value: (s) => s.def ?? 0, min: 60, why: (v) => `${v} defense` },
  { id: 'returns', title: 'Return king', icon: '↩', value: (s) => s.returns, min: 3, why: (v) => `${v} returns` },
  { id: 'tags', title: 'Tag machine', icon: '✸', value: (s) => s.tags, min: 5, why: (v) => `${v} tags` },
  { id: 'pups', title: 'Pup god', icon: '✦', value: (s) => s.powerups, min: 2, why: (v) => `${v} powerups` },
  { id: 'hold', title: 'Hold my flag', icon: '⏱', value: (s) => s.holdTicks, min: 30 * 60, why: (v) => `${secs(v)} holding` },
  /* held it the longest and never brought it home */
  { id: 'greedy', title: 'Greedy', icon: '🤑', value: (s) => (s.captures === 0 ? s.holdTicks : 0), min: 20 * 60, why: (v) => `${secs(v)} held, no caps` },
  { id: 'prevent', title: 'The wall', icon: '▮', value: (s) => s.preventTicks, min: 60 * 60, why: (v) => `${secs(v)} prevent` },
  { id: 'bombs', title: 'Demolition', icon: '💣', value: (s) => s.bombs, min: 3, why: (v) => `${v} bombs` },
  { id: 'popped', title: 'Kamikaze', icon: '💥', value: (s) => s.pops, min: 8, why: (v) => `popped ${v} times` },
];

export function gameAwards(players: P[]): Award[] {
  /* bots can win them too (marked BOT on the end screen), so games with few people still hand some out */
  const people = players.filter((p) => p.team !== 0);
  const out: Award[] = [];
  for (const d of DEFS) {
    let best = 0;
    for (const p of people) best = Math.max(best, d.value(p.stats));
    if (best < d.min) continue;
    const ids = people.filter((p) => d.value(p.stats) === best).map((p) => p.id);
    /* a tie between more than two isn't an award */
    if (ids.length > 2) continue;
    /* a cap name already says cap god */
    if (d.id === 'capgod' && out.some((a) => a.id === 'capname' && a.ids.some((i) => ids.includes(i)))) continue;
    const title = typeof d.title === 'string' ? d.title : d.title(best);
    if (!title) continue;
    out.push({ id: d.id, title, icon: typeof d.icon === 'string' ? d.icon : d.icon(best), why: d.why(best), ids });
  }
  return out;
}
